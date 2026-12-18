import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Deps } from '../app.js';
import {
  associationDocuments, associations, contacts, invoices, staffRoles as staffRolesT, opsActivity, subscriptions, supportTickets, ticketReplies, unitMembers, units, usageSnapshots, users,
} from '../db/schema.js';
import { applySubscription, checkOnboard, describeSubscription, Doc, lifecycleOf, OnboardBody, SubscriptionPatch, type Onboard } from '../lib/accounts.js';
import { staffOf, userIdFrom } from '../lib/auth.js';
import { cancel, confirmationsList, hold, resend } from '../lib/confirm.js';
import { hashPassword } from '../lib/crypto.js';
import { escalateNow, matrixOf, nextStepIn, PRIORITIES, saveMatrix, type Matrix } from '../lib/escalation.js';
import { escalatedNow, saveTat, tatSettings, type TatSettings } from '../lib/tat.js';
import { FACTS } from '../lib/facts.js';
import { badRequest, conflict, notFound, parse } from '../lib/http.js';
import { healthOf, invoiceState, payStateOf, PLAN_RANK } from '../lib/ops.js';
import { OPS_ROLES, OPS_SECTIONS, opsSectionsOf, roleName, scopeOfRequest } from '../lib/opsaccess.js';
import { modulesWith, planConfig, type PlanConfig } from '../lib/plans.js';
import { noticesFor, remindNow } from '../lib/renewals.js';
import { saveUpload } from './uploads.js';
import { isOwnFile } from '../lib/storage.js';

const Id = z.object({ id: z.uuid() });
const DAY = 864e5;
/** calendar days from today to a date, counted on India-time days: 27 Nov → 1 Dec is 4, whatever the hour */
/** support tickets (society ↔ Trinize) read SUP-, apart from residents' ISS- requests (QA S-12); they are looked up by id, so nothing old breaks */
const SUP = (n: number) => 'SUP-' + n;

export const calendarDaysTo = (at: Date, now = Date.now()) => {
  const ist = (t: number) => Math.floor((t + 330 * 60_000) / DAY);
  return ist(at.getTime()) - ist(now);
};
/** the last n calendar months, oldest first */
function months(n: number) {
  const now = new Date();
  return Array.from({ length: n }, (_, i) => {
    const start = new Date(now.getFullYear(), now.getMonth() - (n - 1 - i), 1);
    const end = new Date(start.getFullYear(), start.getMonth() + 1, 1);
    return { key: `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}`, start: start.getTime(), end: end.getTime() };
  });
}

/** Owner Portal — Trinize operators only. They see every association. */
export const opsRoutes = ({ config, db, messenger }: Deps): FastifyPluginAsync => async app => {
  const operator = async (req: FastifyRequest) => staffOf(db, await userIdFrom(req, config.JWT_SECRET), null, ['operator']);
  const log = (who: string, what: string) => db.insert(opsActivity).values({ who, what });

  /**
   * The records every operator screen is built from, read once and in parallel. The portfolio, the
   * summary, the invoice list, the ticket list and the module adoption are all worked out from this
   * in memory — so one page load costs six queries, however many of those views it needs.
   */
  const base = async () => {
    const [subs, inv, usage, tix, onApp, people, homes] = await Promise.all([
      db.select().from(subscriptions).innerJoin(associations, eq(associations.id, subscriptions.associationId)),
      db.select({ i: invoices, name: associations.name }).from(invoices).innerJoin(associations, eq(associations.id, invoices.associationId)).orderBy(asc(invoices.dueAt)),
      db.select().from(usageSnapshots).orderBy(asc(usageSnapshots.month)),
      db.select({ t: supportTickets, association: associations.name }).from(supportTickets).innerJoin(associations, eq(associations.id, supportTickets.associationId)).orderBy(asc(supportTickets.slaDueAt)),
      db.select({ associationId: units.associationId, n: sql<number>`count(*)::int` }).from(units).groupBy(units.associationId),
      db.select({ associationId: units.associationId, n: sql<number>`count(distinct ${unitMembers.userId})::int` }).from(unitMembers).innerJoin(units, eq(units.id, unitMembers.unitId)).groupBy(units.associationId),
      // flats with at least one verified resident on the app
      db.select({ associationId: units.associationId, n: sql<number>`count(distinct ${unitMembers.unitId})::int` }).from(unitMembers).innerJoin(units, eq(units.id, unitMembers.unitId))
        .where(eq(unitMembers.status, 'active')).groupBy(units.associationId),
    ]);
    return { subs, inv, usage, tix, onApp, people, homes };
  };
  type Base = Awaited<ReturnType<typeof base>>;
  /** a team manager's records: only the societies their property managers run (lib/opsaccess.ts); everyone else's untouched */
  const cut = (b: Base, s: Set<string> | null): Base => !s ? b : {
    subs: b.subs.filter(r => s.has(r.associations.id)), inv: b.inv.filter(r => s.has(r.i.associationId)), usage: b.usage.filter(u => s.has(u.associationId)),
    tix: b.tix.filter(r => s.has(r.t.associationId)), onApp: b.onApp.filter(r => s.has(r.associationId)), people: b.people.filter(r => s.has(r.associationId)), homes: b.homes.filter(r => s.has(r.associationId)),
  };
  const baseFor = async (req: FastifyRequest) => cut(await base(), scopeOfRequest(req));
  /** the activity feed and the lists of every society's papers are the whole company's: a team manager gets none of them */
  const mineOnly = <T extends { associationId?: string | null; aid?: string | null }>(req: FastifyRequest, list: T[]) => {
    const s = scopeOfRequest(req);
    return !s ? list : list.filter(x => { const a = x.associationId ?? x.aid; return !!a && s.has(a); });
  };

  /** every association with the numbers the portal ranks them by */
  const portfolioOf = (b: Base) => {
    const now = Date.now();
    const group = <T>(rows: T[], key: (r: T) => string) => { const m = new Map<string, T[]>(); for (const r of rows) { const k = key(r); (m.get(k) ?? m.set(k, []).get(k)!).push(r); } return m; };
    const invBy = group(b.inv, r => r.i.associationId), usageBy = group(b.usage, u => u.associationId), tixBy = group(b.tix, r => r.t.associationId);
    return b.subs.map(({ subscriptions: s, associations: a }) => {
      const mine = (invBy.get(a.id) ?? []).map(r => r.i);
      const series = (usageBy.get(a.id) ?? []).map(u => u.adoption);
      const open = (tixBy.get(a.id) ?? []).map(r => r.t).filter(t => t.status !== 'Resolved');
      const recent = open.filter(t => now - t.createdAt.getTime() < 30 * DAY).length;
      const pay = payStateOf(s.state, mine);
      // adoption today is worked out from the flats actually set up and the residents actually on the app — not a stored figure
      const setUp = b.onApp.find(x => x.associationId === a.id)?.n ?? 0, withResident = b.homes.find(x => x.associationId === a.id)?.n ?? 0;
      const adoption = setUp ? Math.round((withResident / setUp) * 100) : 0;
      const overdue = mine.filter(i => i.paid < i.amount && i.dueAt.getTime() < now);
      return {
        id: a.id, name: a.name, short: a.short, city: a.city, kind: s.kind, plan: s.plan, billing: s.billing, state: s.state, pay,
        // homes with a resident on the app, counted (QA O-02) — the stored figure was a seed number that never moved
        plots: s.plots, owners: withResident, adoption, usage: series.slice(-12), annual: s.annualAmount, mrr: Math.round(s.annualAmount / 12),
        renewsAt: s.renewsAt, daysToRenewal: calendarDaysTo(s.renewsAt, now), openTickets: open.length,
        overdue: { count: overdue.length, amount: overdue.reduce((n, i) => n + (i.amount - i.paid), 0) },
        onApp: { units: b.onApp.find(x => x.associationId === a.id)?.n ?? 0, residents: b.people.find(x => x.associationId === a.id)?.n ?? 0 },
        health: healthOf({ state: s.state, pay, adoption, usage: series, openTickets: open.length, recentTickets: recent }),
        contact: { name: s.adminName, role: s.adminRole, phone: s.adminPhone, email: s.adminEmail }, registration: s.registration, address: s.address, since: s.since,
        ownerId: s.ownerId, lat: a.lat, lng: a.lng,
      };
    });
  };
  type Row = ReturnType<typeof portfolioOf>[number];
  const portfolio = async () => portfolioOf(await base());
  const byRisk = (list: Row[]) => [...list].sort((a, b) => a.health.score - b.health.score); // most at risk first

  const summaryOf = (list: Row[], b: Base) => {
    const inv = b.inv.map(r => r.i);
    const overdue = inv.filter(i => invoiceState(i) === 'Overdue' || (invoiceState(i) === 'Part paid' && i.dueAt.getTime() < Date.now()));
    const paying = list.filter(a => a.state === 'Active');
    return {
      mrr: paying.reduce((n, a) => n + a.mrr, 0),
      arr: paying.reduce((n, a) => n + a.annual, 0),
      associations: list.length,
      atRisk: list.filter(a => a.health.band !== 'Healthy').length,
      renewingIn60: list.filter(a => a.daysToRenewal >= 0 && a.daysToRenewal <= 60).reduce((n, a) => n + a.annual, 0),
      overdueAmount: overdue.reduce((n, i) => n + (i.amount - i.paid), 0),
      overdueCount: overdue.length,
      health: { Healthy: 0, Watch: 0, 'At risk': 0, Critical: 0, ...Object.fromEntries(['Healthy', 'Watch', 'At risk', 'Critical'].map(k => [k, list.filter(a => a.health.band === k).length])) },
      // the last 12 months: what the accounts onboarded by each month are worth per month today
      mrrSeries: months(12).map(m => ({ month: m.key, mrr: list.filter(a => a.state !== 'Suspended' && a.since.getTime() < m.end).reduce((n, a) => n + a.mrr, 0) })),
      // the last 6 months: what was invoiced in each, and how much of that has come in so far
      billed: months(6).map(m => {
        const mine = inv.filter(i => i.issuedAt.getTime() >= m.start && i.issuedAt.getTime() < m.end);
        return { month: m.key, invoiced: mine.reduce((n, i) => n + i.amount, 0), collected: mine.reduce((n, i) => n + i.paid, 0) };
      }),
    };
  };
  const invoicesOf = (b: Base) => b.inv.map(({ i, name }) => ({ ...i, association: name, state: invoiceState(i), balance: i.amount - i.paid, daysToDue: calendarDaysTo(i.dueAt) }));
  const ticketsOf = (b: Base, m?: Matrix) => b.tix.map(({ t, association }) => ({ ...ticketOut(t, m), association }));
  /** share of associations whose plan includes each module */
  const modulesOf = (list: Row[], c: PlanConfig) => {
    const total = list.length || 1;
    return modulesWith(c).map(m => ({ ...m, adoption: Math.round((list.filter(a => PLAN_RANK[a.plan] >= PLAN_RANK[m.from]).length / total) * 100) }));
  };
  const activity = () => db.select({ who: opsActivity.who, what: opsActivity.what, at: opsActivity.createdAt }).from(opsActivity).orderBy(desc(opsActivity.createdAt)).limit(50);

  /** Everything the portal's screens need, in one round trip. */
  app.get('/bootstrap', async req => {
    const op = await operator(req);
    // the newer records are read leniently, so the portal still opens on a database a migration behind
    const team = scopeOfRequest(req);
    const [b, feed, plans, notices, confirmations, matrix, me] = await Promise.all([baseFor(req), team ? [] : activity(), planConfig(db), noticesFor(db).catch(() => []),
      confirmationsList(db).catch(() => []), matrixOf(db), meOf(op, team)]);
    const list = portfolioOf(b);
    return { summary: summaryOf(list, b), associations: byRisk(list), invoices: invoicesOf(b), tickets: ticketsOf(b, matrix), activity: feed, modules: modulesOf(list, plans), plans: plans.plans,
      renewalNotices: mineOnly(req, notices), confirmations: mineOnly(req, confirmations), escalation: matrix, me };
  });

  /** who is signed in, and which parts of the portal their role holds (null: all of it) */
  const meOf = async (op: { userId: string; name: string }, team: Set<string> | null = null) => {
    const sections = (await opsSectionsOf(db, op.userId)) ?? null;
    /** team: how many societies a team manager is limited to; null for the whole portfolio */
    return { id: op.userId, name: op.name, sections, role: roleName(sections), allSections: OPS_SECTIONS, roles: OPS_ROLES, team: team ? team.size : null };
  };
  app.get('/me', async req => meOf(await operator(req), scopeOfRequest(req)));

  /* ---------- command centre ---------- */
  app.get('/summary', async req => {
    await operator(req);
    const b = await baseFor(req);
    return summaryOf(portfolioOf(b), b);
  });

  app.get('/activity', async req => {
    await operator(req);
    return scopeOfRequest(req) ? [] : activity();
  });

  /* ---------- associations ---------- */
  app.get('/associations', async req => {
    await operator(req);
    return byRisk(portfolioOf(await baseFor(req)));
  });

  /**
   * Onboard a society. Everything is checked now, but nothing is created until the society's contact confirms
   * by email (lib/confirm.ts) — the answer is the request, waiting. The console password is kept only as its hash.
   */
  app.post('/associations', async (req, reply) => {
    const op = await operator(req);
    const { adminPassword, ...b } = parse(OnboardBody, req.body);
    // the agreement and papers must be files this server stored, as on the society's own documents
    if (b.documents?.some(d => !isOwnFile(config, d.url))) throw badRequest('not_uploaded', 'Upload the documents first.');
    const held: Onboard = { ...b, ...(adminPassword ? { adminPasswordHash: await hashPassword(adminPassword) } : {}) };
    const { vpm } = await checkOnboard(db, held);
    const rupees = (n: number) => '₹' + n.toLocaleString('en-IN');
    const summary = [
      `${b.name}, ${b.city} · ${b.kind} · ${b.plots} plots or flats`,
      `${b.plan} plan${b.state === 'Trial' ? ' · free trial' : ''} · ${rupees(b.annualAmount)} a year, billed ${b.billing}`,
      `${b.state === 'Trial' ? 'Trial ends' : 'Renews'} on ${new Date(b.renewsAt).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' })}`,
      `Contact: ${b.admin.name} (${b.admin.role})${adminPassword ? ' · with a login to the society console' : ''}`,
      ...(vpm ? [`Property manager: ${vpm.name}`] : []),
      ...(b.documents.length ? [`Documents: ${b.documents.map(d => d.name).join(', ')}`] : []),
    ];
    const waiting = await hold(db, messenger, config, { action: 'onboard', associationId: null, society: b.name, payload: held as unknown as Record<string, unknown>, summary, email: b.admin.email, contactName: b.admin.name, by: op });
    return reply.status(202).send({ awaiting: waiting });
  });

  /** what the onboarding form asks about a society's timings and rules */
  app.get('/facts', async req => { await operator(req); return FACTS.map(({ key, section, label, hint }) => ({ key, section, label, hint })); });

  /** Association 360: the account on one screen */
  app.get('/associations/:id', async req => {
    await operator(req);
    const { id } = parse(Id, req.params);
    const a = (await portfolio()).find(x => x.id === id);
    if (!a) throw notFound('Association');
    const [inv, tix, committee, towers, homes, documents] = await Promise.all([
      db.select().from(invoices).where(eq(invoices.associationId, id)).orderBy(desc(invoices.dueAt)),
      db.select().from(supportTickets).where(eq(supportTickets.associationId, id)).orderBy(desc(supportTickets.createdAt)),
      db.select({ name: contacts.name, role: contacts.role, phone: contacts.phone }).from(contacts).where(and(eq(contacts.associationId, id), eq(contacts.group, 'committee'))).orderBy(asc(contacts.position)),
      db.select({ tower: units.tower, units: sql<number>`count(*)::int` }).from(units).where(eq(units.associationId, id)).groupBy(units.tower).orderBy(units.tower),
      // every flat or plot the society has set up, with who owns it and how many people are registered in it
      db.select({
        code: units.code, tower: units.tower, flatType: units.flatType, area: units.area, occupancy: units.occupancy,
        owner: sql<string | null>`(select u.name from unit_members m join users u on u.id = m.user_id where m.unit_id = units.id and m.role = 'Owner' and m.status = 'active' order by m.created_at limit 1)`,
        residents: sql<number>`(select count(*)::int from unit_members m where m.unit_id = units.id and m.status = 'active')`,
      }).from(units).where(eq(units.associationId, id)).orderBy(units.tower, units.code),
      docsOf(id).catch(() => []),
    ]);
    return {
      ...a,
      towers, committee, homes, documents,
      invoices: inv.map(i => ({ ...i, state: invoiceState(i) })),
      tickets: tix.map(({ number, ...t }) => ({ ...t, ref: SUP(number) })),
      modules: modulesWith(await planConfig(db)).map(m => ({ ...m, included: PLAN_RANK[a.plan] >= PLAN_RANK[m.from] })),
    };
  });

  /** Change a subscription. Renewing, converting a trial and reactivating wait for the society contact's email confirmation (202). */
  app.put('/associations/:id/subscription', async (req, reply) => {
    const op = await operator(req);
    const { id } = parse(Id, req.params);
    const patch = parse(SubscriptionPatch, req.body);
    const { was, moved } = await describeSubscription(db, id, patch);
    const action = lifecycleOf(was, patch);
    if (!action) return applySubscription(db, id, patch, op.name);
    const [a] = await db.select({ name: associations.name }).from(associations).where(eq(associations.id, id));
    const waiting = await hold(db, messenger, config, { action, associationId: id, society: a!.name, payload: patch as Record<string, unknown>, summary: moved.map(m => m[0]!.toUpperCase() + m.slice(1)),
      email: was.adminEmail, contactName: was.adminName, by: op });
    return reply.status(202).send({ awaiting: waiting });
  });

  /* ---------- waiting for the society contact ---------- */
  app.get('/confirmations', async req => { await operator(req); return mineOnly(req, await confirmationsList(db)); });
  app.post('/confirmations/:id/resend', async req => { const op = await operator(req); return resend(db, messenger, config, parse(Id, req.params).id, op.name); });
  app.post('/confirmations/:id/cancel', async req => { const op = await operator(req); return cancel(db, parse(Id, req.params).id, op.name); });

  /* ---------- a society's documents ---------- */
  /** a PDF or a photo of a paper, kept on the server; the portal then files it against the society */
  app.post('/uploads', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req, reply) => {
    await operator(req);
    const file = await req.file();
    if (!file) throw badRequest('no_file', 'Choose a file to upload.');
    return reply.status(201).send({ ...(await saveUpload(config, await file.toBuffer())), name: file.filename });
  });
  const docsOf = (id: string) => db.select().from(associationDocuments).where(eq(associationDocuments.associationId, id)).orderBy(desc(associationDocuments.createdAt));
  app.get('/associations/:id/documents', async req => { await operator(req); return docsOf(parse(Id, req.params).id); });
  app.post('/associations/:id/documents', async (req, reply) => {
    const op = await operator(req);
    const { id } = parse(Id, req.params);
    const d = parse(Doc, req.body);
    if (!isOwnFile(config, d.url)) throw badRequest('not_uploaded', 'Upload the file first.');
    const [a] = await db.select({ name: associations.name }).from(associations).where(eq(associations.id, id));
    if (!a) throw notFound('Association');
    const [row] = await db.insert(associationDocuments).values({ associationId: id, kind: d.kind, name: d.name, url: d.url, bytes: d.bytes, validUntil: d.validUntil ? new Date(d.validUntil) : null, uploadedBy: op.name, uploadedById: op.userId }).returning();
    await log(op.name, `added ${d.kind === 'Other' ? 'a document' : 'the ' + d.kind.toLowerCase()} “${d.name}” · ${a.name}`);
    return reply.status(201).send(row);
  });
  app.delete('/documents/:id', async (req, reply) => {
    const op = await operator(req);
    const [d] = await db.delete(associationDocuments).where(eq(associationDocuments.id, parse(Id, req.params).id)).returning();
    if (!d) throw notFound('That document');
    const [a] = await db.select({ name: associations.name }).from(associations).where(eq(associations.id, d.associationId));
    await log(op.name, `removed the document “${d.name}” · ${a?.name ?? ''}`);
    return reply.status(204).send();
  });

  /** the renewal runway's "notify now": the society's managers in the app, the account owner by email */
  app.post('/associations/:id/renewal-notice', async req => {
    const op = await operator(req);
    const { id } = parse(Id, req.params);
    const r = await remindNow(db, messenger, id, op.name);
    if (!r) throw notFound('Association');
    return r;
  });

  /** the Trinize Assistant's answer, emailed — to the operator themselves unless they name someone */
  app.post('/assistant/email', async req => {
    const op = await operator(req);
    const b = parse(z.object({ to: z.email().optional(), subject: z.string().trim().min(1).max(150), text: z.string().trim().min(1).max(8000) }), req.body);
    const [me] = await db.select({ email: users.email }).from(users).where(eq(users.id, op.userId));
    const to = (b.to ?? me?.email ?? '').toLowerCase();
    if (!to) throw conflict('no_email', 'Your login has no email address. Type the address to send it to.');
    const sent = await messenger.send('email', to, { subject: b.subject, body: b.text + '\n\n— Sent from the Trinize Assistant by ' + op.name });
    await log(op.name, `emailed an assistant answer to ${to} · ${sent.status.toLowerCase()}`);
    return { to, delivered: sent.status === 'Sent' || sent.status === 'Delivered', delivery: sent.status, detail: sent.detail };
  });

  /* ---------- collections ---------- */
  app.get('/invoices', async req => {
    await operator(req);
    return invoicesOf(await baseFor(req));
  });

  app.post('/invoices', async (req, reply) => {
    const op = await operator(req);
    const b = parse(z.object({ associationId: z.uuid(), amount: z.number().int().min(1), dueAt: z.iso.datetime({ offset: true }) }), req.body);
    const [a] = await db.select({ name: associations.name }).from(associations).where(eq(associations.id, b.associationId));
    if (!a) throw notFound('Association');
    const year = new Date().getFullYear();
    const [{ n }] = (await db.select({ n: sql<number>`count(*)::int` }).from(invoices).where(sql`${invoices.number} like ${'TRZ-INV-' + year + '-%'}`)) as [{ n: number }];
    const number = `TRZ-INV-${year}-${String(n + 1).padStart(4, '0')}`;
    const [i] = await db.insert(invoices).values({ associationId: b.associationId, number, amount: b.amount, dueAt: new Date(b.dueAt) }).returning();
    await log(op.name, `issued invoice ${number} · ${a.name}`);
    return reply.status(201).send({ ...i!, state: invoiceState(i!) });
  });

  /** a payment reminder — always recorded; the email goes out when MESSAGING=emailjs (otherwise it is only logged) */
  app.post('/invoices/:id/chase', async req => {
    const op = await operator(req);
    const { id } = parse(Id, req.params);
    const [i] = await db.select().from(invoices).where(eq(invoices.id, id));
    if (!i) throw notFound('Invoice');
    if (i.paid >= i.amount) throw conflict('already_paid', 'This invoice is fully paid.');
    const [u] = await db.update(invoices).set({ lastChasedAt: new Date(), chases: sql`${invoices.chases} + 1` }).where(eq(invoices.id, id)).returning();
    const [sub] = await db.select({ email: subscriptions.adminEmail, name: subscriptions.adminName, phone: subscriptions.adminPhone }).from(subscriptions).where(eq(subscriptions.associationId, i.associationId));
    const [soc] = await db.select({ name: associations.name }).from(associations).where(eq(associations.id, i.associationId));
    const due = i.amount - i.paid, late = Math.max(0, Math.floor((Date.now() - i.dueAt.getTime()) / DAY));
    const body = `Dear ${sub?.name || 'Sir/Madam'}, invoice ${i.number} for ${soc?.name ?? 'your society'} has ₹${due.toLocaleString('en-IN')} outstanding${late ? ` and is ${late} day${late === 1 ? '' : 's'} past its due date` : ''}. Please arrange payment, or reply if it has already been made. — Trinize`;
    const sent = sub?.email ? await messenger.send('email', sub.email, { subject: `Payment reminder: ${i.number}`, body }) : { status: 'Skipped' as const, detail: 'No email address is on file for this society’s contact' };
    await log(op.name, `chased invoice ${i.number} (reminder ${u!.chases}) · email ${sent.status.toLowerCase()}`);
    return { ...u!, state: invoiceState(u!), delivered: sent.status === 'Sent' || sent.status === 'Delivered', delivery: sent.status, deliveryDetail: sent.detail, to: sub?.email ?? null };
  });

  app.post('/invoices/:id/payment', async req => {
    const op = await operator(req);
    const { id } = parse(Id, req.params);
    const { amount } = parse(z.object({ amount: z.number().int().min(1) }), req.body);
    const [i] = await db.select().from(invoices).where(eq(invoices.id, id));
    if (!i) throw notFound('Invoice');
    if (i.paid + amount > i.amount) throw conflict('overpayment', `Only ₹${i.amount - i.paid} is outstanding on this invoice.`);
    const [u] = await db.update(invoices).set({ paid: i.paid + amount }).where(eq(invoices.id, id)).returning();
    await log(op.name, `recorded ₹${amount} against ${i.number}`);
    return { ...u!, state: invoiceState(u!) };
  });

  /* ---------- support tickets ---------- */
  const ticketOut = <T extends { number: number; slaDueAt: Date; status: string; level: number; levelSince: Date; priority: string }>(t: T, m?: Matrix) => {
    const { number, ...rest } = t;
    const left = t.slaDueAt.getTime() - Date.now();
    return { ...rest, ref: SUP(number), slaState: t.status === 'Resolved' ? 'met' : left < 0 ? 'over' : left < 6 * 3600e3 ? 'risk' : 'ok', nextStepIn: m ? nextStepIn(m, t) : null };
  };

  app.get('/tickets', async req => {
    await operator(req);
    return ticketsOf(await baseFor(req));
  });

  app.get('/tickets/:id', async req => {
    await operator(req);
    const { id } = parse(Id, req.params);
    const [t] = await db.select().from(supportTickets).where(eq(supportTickets.id, id));
    if (!t) throw notFound('Ticket');
    const replies = await db.select({ by: ticketReplies.byName, text: ticketReplies.text, at: ticketReplies.createdAt }).from(ticketReplies).where(eq(ticketReplies.ticketId, id)).orderBy(asc(ticketReplies.createdAt));
    return { ...ticketOut(t, await matrixOf(db)), replies };
  });

  /** move a ticket up the escalation matrix by hand */
  app.post('/tickets/:id/escalate', async req => {
    const op = await operator(req);
    const { id } = parse(Id, req.params);
    const { reason } = parse(z.object({ reason: z.string().trim().max(300).default('') }), req.body ?? {});
    const t = await escalateNow(db, messenger, id, op.name, reason);
    if (t === undefined) throw notFound('Ticket');
    if (t === null) throw conflict('cannot_escalate', 'This ticket is resolved or already at L3.');
    return ticketOut(t, await matrixOf(db));
  });

  /* ---------- the escalation matrix ---------- */
  app.get('/escalation', async req => { await operator(req); return matrixOf(db); });
  app.put('/escalation', async req => {
    const op = await operator(req);
    const Hours = z.number().int().min(1).max(720);
    const m = parse(z.object({
      levels: z.array(z.object({ level: z.union([z.literal(1), z.literal(2), z.literal(3)]), name: z.string().trim().min(2).max(60), userIds: z.array(z.uuid()).max(20) })).length(3),
      hours: z.object(Object.fromEntries(PRIORITIES.map(p => [p, z.object({ sla: Hours, toL2: Hours, toL3: Hours })])) as Record<'High' | 'Medium' | 'Low', z.ZodObject<{ sla: typeof Hours; toL2: typeof Hours; toL3: typeof Hours }>>),
    }), req.body) as Matrix;
    if (new Set(m.levels.map(l => l.level)).size !== 3) throw badRequest('levels', 'Give L1, L2 and L3 once each.');
    const ids = [...new Set(m.levels.flatMap(l => l.userIds))];
    if (ids.length) {
      const ok = await db.selectDistinct({ id: staffRolesT.userId }).from(staffRolesT).where(and(inArray(staffRolesT.userId, ids), eq(staffRolesT.role, 'operator')));
      if (ok.length !== ids.length) throw notFound('One of the people named');
    }
    m.levels.sort((a, b) => a.level - b.level);
    await saveMatrix(db, m, op.name);
    await log(op.name, `changed the escalation matrix · ${PRIORITIES.map(p => `${p} ${m.hours[p].sla}h/${m.hours[p].toL2}h/${m.hours[p].toL3}h`).join(', ')}`);
    return m;
  });

  /* ---------- the complaint TAT ladder (residents' complaints: L1 property manager → L2 manager → L3 COO) ---------- */
  app.get('/tat', async req => { await operator(req); return { settings: await tatSettings(db), escalated: mineOnly(req, await escalatedNow(db)) }; });
  app.put('/tat', async req => {
    const op = await operator(req);
    const Hours = z.number().int().min(1).max(168);
    const t = parse(z.object({
      hours: z.object({ l1: Hours, l2: Hours }),
      levels: z.array(z.object({ level: z.union([z.literal(2), z.literal(3)]), name: z.string().trim().min(2).max(60), userIds: z.array(z.uuid()).max(20) })).length(2),
    }), req.body) as TatSettings;
    if (new Set(t.levels.map(l => l.level)).size !== 2) throw badRequest('levels', 'Give Level 2 and Level 3 once each.');
    const ids = [...new Set(t.levels.flatMap(l => l.userIds))];
    if (ids.length) {
      const ok = await db.selectDistinct({ id: staffRolesT.userId }).from(staffRolesT).where(and(inArray(staffRolesT.userId, ids), eq(staffRolesT.role, 'operator')));
      if (ok.length !== ids.length) throw notFound('One of the people named');
    }
    t.levels.sort((a, b) => a.level - b.level);
    await saveTat(db, t, op.name);
    await log(op.name, `changed the complaint TAT · L1 ${t.hours.l1}h, L2 next ${t.hours.l2}h, L3 at ${t.hours.l1 + t.hours.l2}h`);
    return t;
  });

  app.post('/tickets/:id/assign', async req => {
    const op = await operator(req);
    const { id } = parse(Id, req.params);
    const { assignee } = parse(z.object({ assignee: z.string().trim().min(2).max(80) }), req.body);
    const [t] = await db.update(supportTickets).set({ assignee, status: sql`case when ${supportTickets.status} = 'Open' then 'In progress' else ${supportTickets.status} end` }).where(eq(supportTickets.id, id)).returning();
    if (!t) throw notFound('Ticket');
    await log(op.name, `assigned ${SUP(t.number)} to ${assignee}`);
    return ticketOut(t, await matrixOf(db));
  });

  app.post('/tickets/:id/reply', async req => {
    const op = await operator(req);
    const { id } = parse(Id, req.params);
    const b = parse(z.object({ text: z.string().trim().min(1).max(4000), resolve: z.boolean().default(false) }), req.body);
    const [t] = await db.select().from(supportTickets).where(eq(supportTickets.id, id));
    if (!t) throw notFound('Ticket');
    await db.insert(ticketReplies).values({ ticketId: id, byUserId: op.userId, byName: op.name, text: b.text });
    const [u] = b.resolve ? await db.update(supportTickets).set({ status: 'Resolved', resolvedAt: new Date() }).where(eq(supportTickets.id, id)).returning() : [t];
    await log(op.name, `${b.resolve ? 'resolved' : 'replied on'} ${SUP(t.number)}`);
    return ticketOut(u!, await matrixOf(db));
  });

  /* ---------- plans ---------- */
  app.get('/modules', async req => {
    await operator(req);
    return modulesOf(await portfolio(), await planConfig(db));
  });
};
