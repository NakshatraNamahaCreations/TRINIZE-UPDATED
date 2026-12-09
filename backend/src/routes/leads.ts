import { and, asc, desc, eq, sql } from 'drizzle-orm';
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Deps } from '../app.js';
import { leadEvents, leads, opsActivity, staffRoles, users } from '../db/schema.js';
import { staffOf, userIdFrom } from '../lib/auth.js';
import { badRequest, conflict, notFound, parse } from '../lib/http.js';

/*
 * The sales (BD) pipeline: a society moves through the SOP one step at a time —
 *   Approach client → Status → Follow-up → Invoice → Welcome kit → VPM allocation → Onboarding
 * Each step is finished with what it needs (a status, an invoice amount, a property manager); the last one hands
 * over to the onboarding form, which waits for the society's email confirmation and then marks the lead won.
 */

export const STEPS = [
  { key: 'approach', name: 'Approach client', done: 'First contact made' },
  { key: 'status', name: 'Status', done: 'Interest recorded' },
  { key: 'followup', name: 'Follow-up', done: 'Ready to invoice' },
  { key: 'invoice', name: 'Invoice', done: 'Invoice raised' },
  { key: 'welcome', name: 'Welcome kit', done: 'Welcome kit sent' },
  { key: 'vpm', name: 'VPM allocation', done: 'Property manager allocated' },
  { key: 'onboarding', name: 'Onboarding', done: 'Onboarded' },
] as const;
type Step = (typeof STEPS)[number]['key'];
const nameOf = (k: string) => STEPS.find(s => s.key === k)?.name ?? (k === 'won' ? 'Onboarded' : 'Lost');

const Id = z.object({ id: z.uuid() });
const Temp = z.enum(['Hot', 'Warm', 'Cold']);
const Details = z.object({
  society: z.string().trim().min(3).max(80), city: z.string().trim().max(60), kind: z.enum(['Apartment', 'Villa', 'Plotted', 'Mixed']), plots: z.number().int().min(0).max(100000),
  contactName: z.string().trim().max(80), contactRole: z.string().trim().max(40), contactPhone: z.string().trim().max(20), contactEmail: z.union([z.email(), z.literal('')]),
  source: z.string().trim().max(60), plan: z.enum(['Starter', 'Professional', 'Enterprise']), value: z.number().int().min(0).max(100_000_000),
  temperature: Temp, nextFollowUpAt: z.iso.datetime({ offset: true }).nullable(), ownerId: z.uuid().nullable(), notes: z.string().trim().max(2000),
});

export const leadRoutes = ({ config, db }: Deps): FastifyPluginAsync => async app => {
  const operator = async (req: FastifyRequest) => staffOf(db, await userIdFrom(req, config.JWT_SECRET), null, ['operator']);
  const say = (leadId: string, kind: 'note' | 'followup' | 'stage', text: string, by: string) => db.insert(leadEvents).values({ leadId, kind, text, by });

  const list = async (id?: string) => {
    const rows = await db.select({
      l: leads,
      ownerName: sql<string | null>`(select name from users where id = ${leads.ownerId})`,
      vpmName: sql<string | null>`(select name from users where id = ${leads.vpmId})`,
      events: sql<number>`(select count(*)::int from lead_events e where e.lead_id = ${leads.id})`,
      lastAt: sql<Date | null>`(select max(created_at) from lead_events e where e.lead_id = ${leads.id})`,
    }).from(leads).where(id ? eq(leads.id, id) : undefined).orderBy(desc(leads.updatedAt));
    const now = Date.now();
    return rows.map(({ l, ownerName, vpmName, events, lastAt }) => ({
      ...l, ownerName, vpmName, events, lastAt, stageName: nameOf(l.stage), step: STEPS.findIndex(s => s.key === l.stage),
      followUpDue: !!l.nextFollowUpAt && !['won', 'lost'].includes(l.stage) && l.nextFollowUpAt.getTime() <= now,
    }));
  };
  const one = async (id: string) => {
    const [l] = await list(id);
    if (!l) throw notFound('That lead');
    return l;
  };
  const touch = (id: string, set: Partial<typeof leads.$inferInsert>) => db.update(leads).set({ ...set, updatedAt: new Date() }).where(eq(leads.id, id));
  const isOperator = async (uid: string) => !!(await db.select({ id: staffRoles.id }).from(staffRoles).where(and(eq(staffRoles.userId, uid), eq(staffRoles.role, 'operator'))).limit(1))[0];

  app.get('/leads', async req => { await operator(req); return { steps: STEPS, leads: await list() }; });
  app.get('/leads/:id', async req => {
    await operator(req);
    const { id } = parse(Id, req.params);
    const l = await one(id);
    const history = await db.select({ kind: leadEvents.kind, text: leadEvents.text, by: leadEvents.by, at: leadEvents.createdAt }).from(leadEvents).where(eq(leadEvents.leadId, id)).orderBy(asc(leadEvents.createdAt));
    return { ...l, history };
  });

  app.post('/leads', async (req, reply) => {
    const op = await operator(req);
    const b = parse(Details.partial().required({ society: true }), req.body);
    if (b.ownerId && !(await isOperator(b.ownerId))) throw notFound('That team member');
    const [l] = await db.insert(leads).values({
      ...b, nextFollowUpAt: b.nextFollowUpAt ? new Date(b.nextFollowUpAt) : null, ownerId: b.ownerId === undefined ? op.userId : b.ownerId,
    }).returning();
    await say(l!.id, 'stage', 'Lead added', op.name);
    await db.insert(opsActivity).values({ who: op.name, what: `added a sales lead · ${b.society}${b.city ? ', ' + b.city : ''}` });
    return reply.status(201).send(await one(l!.id));
  });

  app.put('/leads/:id', async req => {
    const op = await operator(req);
    const { id } = parse(Id, req.params);
    const b = parse(Details.partial(), req.body);
    if (!Object.keys(b).length) throw conflict('nothing_to_change', 'Nothing was changed.');
    if (b.ownerId && !(await isOperator(b.ownerId))) throw notFound('That team member');
    const was = await one(id);
    await touch(id, { ...b, nextFollowUpAt: b.nextFollowUpAt === undefined ? undefined : b.nextFollowUpAt ? new Date(b.nextFollowUpAt) : null });
    if (b.temperature && b.temperature !== was.temperature) await say(id, 'note', `Status ${was.temperature} → ${b.temperature}`, op.name);
    return one(id);
  });

  /** a follow-up call or meeting, or a plain note — optionally with the next follow-up date */
  app.post('/leads/:id/notes', async req => {
    const op = await operator(req);
    const { id } = parse(Id, req.params);
    const b = parse(z.object({ text: z.string().trim().min(2).max(2000), kind: z.enum(['note', 'followup']).default('note'), nextFollowUpAt: z.iso.datetime({ offset: true }).nullable().optional() }), req.body);
    await one(id);
    await say(id, b.kind, b.text, op.name);
    await touch(id, b.nextFollowUpAt !== undefined ? { nextFollowUpAt: b.nextFollowUpAt ? new Date(b.nextFollowUpAt) : null } : {});
    return one(id);
  });

  /** finish the current step of the SOP and move to the next; each step asks for what it needs */
  app.post('/leads/:id/advance', async req => {
    const op = await operator(req);
    const { id } = parse(Id, req.params);
    const b = parse(z.object({ note: z.string().trim().max(500).default(''), temperature: Temp.optional(), amount: z.number().int().min(1).max(100_000_000).optional(), paid: z.boolean().optional(), vpmId: z.uuid().optional(), nextFollowUpAt: z.iso.datetime({ offset: true }).optional() }), req.body ?? {});
    const l = await one(id);
    const at = STEPS.findIndex(s => s.key === l.stage);
    if (at < 0) throw conflict('closed', l.stage === 'won' ? 'This lead is already onboarded.' : 'This lead is marked lost. Reopen it first.');
    const step = l.stage as Step;
    const set: Partial<typeof leads.$inferInsert> = {};
    let said: string = STEPS[at]!.done;
    if (step === 'status') {
      if (!b.temperature) throw badRequest('need_status', 'Say how the conversation stands: Hot, Warm or Cold.');
      set.temperature = b.temperature;
      said += ` · ${b.temperature}`;
    }
    if (step === 'invoice') {
      const amount = b.amount ?? l.invoiceAmount;
      if (!amount) throw badRequest('need_amount', 'Enter the invoice amount.');
      set.invoiceAmount = amount;
      if (!l.invoiceRef) {
        const year = new Date().getFullYear();
        const [{ n }] = (await db.select({ n: sql<number>`count(*)::int` }).from(leads).where(sql`${leads.invoiceRef} like ${'TRZ-PI-' + year + '-%'}`)) as [{ n: number }];
        set.invoiceRef = `TRZ-PI-${year}-${String(n + 1).padStart(4, '0')}`;
        set.invoicedAt = new Date();
      }
      if (b.paid) set.paidAt = new Date();
      said = `Invoice ${set.invoiceRef ?? l.invoiceRef} raised · ₹${amount.toLocaleString('en-IN')}${b.paid ? ' · paid' : ''}`;
    }
    if (step === 'welcome') set.welcomeKitAt = new Date();
    if (step === 'vpm') {
      if (!b.vpmId) throw badRequest('need_vpm', 'Choose the property manager for this society.');
      const [v] = await db.select({ name: users.name }).from(staffRoles).innerJoin(users, eq(users.id, staffRoles.userId)).where(and(eq(staffRoles.userId, b.vpmId), eq(staffRoles.role, 'vpm'))).limit(1);
      if (!v) throw notFound('That property manager');
      set.vpmId = b.vpmId;
      said += ` · ${v.name}`;
    }
    if (step === 'onboarding') throw conflict('use_onboard', 'Open the onboarding form from this lead. The lead is marked onboarded once the society confirms by email.');
    if (b.nextFollowUpAt) set.nextFollowUpAt = new Date(b.nextFollowUpAt);
    const next = STEPS[at + 1]!.key;
    // claimed on the stage it was read at, so two clicks never skip a step
    const [moved] = await db.update(leads).set({ ...set, stage: next, updatedAt: new Date() }).where(and(eq(leads.id, id), eq(leads.stage, step))).returning();
    if (!moved) throw conflict('moved', 'Someone has just moved this lead. Refresh and try again.');
    await say(id, 'stage', `${said}${b.note ? ` · “${b.note}”` : ''} → ${nameOf(next)}`, op.name);
    await db.insert(opsActivity).values({ who: op.name, what: `moved the lead ${l.society} to ${nameOf(next)}` });
    return one(id);
  });

  /** record that the proforma invoice has been paid, without moving the lead */
  app.post('/leads/:id/paid', async req => {
    const op = await operator(req);
    const { id } = parse(Id, req.params);
    const l = await one(id);
    if (!l.invoiceRef) throw conflict('no_invoice', 'No invoice has been raised for this lead yet.');
    if (l.paidAt) throw conflict('already_paid', 'This invoice is already marked paid.');
    await touch(id, { paidAt: new Date() });
    await say(id, 'note', `Invoice ${l.invoiceRef} paid`, op.name);
    return one(id);
  });

  app.post('/leads/:id/back', async req => {
    const op = await operator(req);
    const { id } = parse(Id, req.params);
    const l = await one(id);
    const at = STEPS.findIndex(s => s.key === l.stage);
    if (at <= 0) throw conflict('first_step', 'This lead is at the first step.');
    await touch(id, { stage: STEPS[at - 1]!.key });
    await say(id, 'stage', `Moved back to ${STEPS[at - 1]!.name}`, op.name);
    return one(id);
  });

  app.post('/leads/:id/lost', async req => {
    const op = await operator(req);
    const { id } = parse(Id, req.params);
    const { reason } = parse(z.object({ reason: z.string().trim().min(3, 'Say why the lead was lost').max(300) }), req.body);
    const l = await one(id);
    if (l.stage === 'won' || l.stage === 'lost') throw conflict('closed', 'This lead is already closed.');
    await touch(id, { stage: 'lost', lostReason: reason, nextFollowUpAt: null });
    await say(id, 'stage', `Lost at ${nameOf(l.stage)} · “${reason}”`, op.name);
    await db.insert(opsActivity).values({ who: op.name, what: `marked the lead ${l.society} lost · ${reason}` });
    return one(id);
  });

  app.post('/leads/:id/reopen', async req => {
    const op = await operator(req);
    const { id } = parse(Id, req.params);
    const l = await one(id);
    if (l.stage !== 'lost') throw conflict('not_lost', 'Only a lost lead can be reopened.');
    await touch(id, { stage: 'followup', lostReason: '' });
    await say(id, 'stage', 'Reopened at Follow-up', op.name);
    return one(id);
  });

  app.delete('/leads/:id', async (req, reply) => {
    const op = await operator(req);
    const { id } = parse(Id, req.params);
    const [l] = await db.delete(leads).where(eq(leads.id, id)).returning();
    if (!l) throw notFound('That lead');
    await db.insert(opsActivity).values({ who: op.name, what: `deleted the sales lead ${l.society}` });
    return reply.status(204).send();
  });

};
