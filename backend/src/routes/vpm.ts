import { and, eq, gte, inArray, isNull, lt, sql } from 'drizzle-orm';
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Deps } from '../app.js';
import { associations, issues, opsActivity, primaryVpms as chosenVpms, refreshTokens, staffRoles, units, users, visits, vpmManagers } from '../db/schema.js';
import { DELIVERY_OVERSTAY_MS } from '../lib/overstay.js';
import { staffOf, userIdFrom } from '../lib/auth.js';
import { seen } from '../lib/presence.js';
import { primaryVpms, takeSocieties, TEAM_MAX, vpmManagersOf, withinSocietyLimit } from '../lib/vpm.js';
import { tatFor } from '../lib/tat.js';
import { forgetOpsAccess, scopeOfRequest } from '../lib/opsaccess.js';
import { badRequest, conflict, forbidden, notFound, parse } from '../lib/http.js';

const Phone = z.string().regex(/^[6-9]\d{9}$/, 'Mobile numbers have 10 digits and start with 6, 7, 8 or 9');

/**
 * Virtual Property Managers. The operator creates a VPM in the Owner Portal and assigns societies to
 * them; the VPM signs in on the mobile app (their mobile number + OTP) and manages only those societies,
 * using the same /v1/admin/:aid routes a society admin uses.
 */
export const vpmRoutes = ({ config, db }: Deps): FastifyPluginAsync => async app => {
  const uid = (req: FastifyRequest) => userIdFrom(req, config.JWT_SECRET);
  const operator = async (req: FastifyRequest) => staffOf(db, await uid(req), null, ['operator']);

  /* =============== the VPM, in the app =============== */
  /** who I am, the societies I manage with what's waiting in each, and the requests that most need me across all of them */
  app.get('/vpm/me', async req => {
    const userId = await uid(req);
    const [user] = await db.select({ id: users.id, name: users.name, phone: users.phone }).from(users).where(and(eq(users.id, userId), isNull(users.deletedAt)));
    const rows = await db.select({
      id: associations.id, name: associations.name, short: associations.short, city: associations.city,
      open: sql<number>`(select count(*)::int from issues i where i.association_id = ${associations.id} and i.status not in ('Resolved','Closed'))`,
      fresh: sql<number>`(select count(*)::int from issues i where i.association_id = ${associations.id} and i.status = 'Submitted')`,
      emergencies: sql<number>`(select count(*)::int from issues i where i.association_id = ${associations.id} and i.priority = 'Emergency' and i.status not in ('Resolved','Closed'))`,
      overdue: sql<number>`(select count(*)::int from issues i where i.association_id = ${associations.id} and i.status not in ('Resolved','Closed','On Hold') and i.sla_due_at < now())`,
      approvals: sql<number>`(select count(*)::int from issues i where i.association_id = ${associations.id} and i.approval = 'pending' and i.status not in ('Resolved','Closed'))`,
      // requests that need the manager, each counted once: an emergency, not yet picked up, or past its response time
      needs: sql<number>`(select count(*)::int from issues i where i.association_id = ${associations.id} and i.status not in ('Resolved','Closed')
        and (i.priority = 'Emergency' or i.status = 'Submitted' or (i.sla_due_at < now() and i.status <> 'On Hold')))`,
      resolvedWeek: sql<number>`(select count(*)::int from issue_events e join issues i on i.id = e.issue_id where i.association_id = ${associations.id} and e.status = 'Resolved' and e.created_at > now() - interval '7 days')`,
      // residents' new discussion posts waiting for the manager's approval
      posts: sql<number>`(select count(*)::int from moderation_items m where m.association_id = ${associations.id} and m.state = 'open' and m.kind = 'Discussion post')`,
      homes: sql<number>`(select count(*)::int from units u where u.association_id = ${associations.id})`,
      residents: sql<number>`(select count(distinct m.user_id)::int from unit_members m join units u on u.id = m.unit_id where u.association_id = ${associations.id} and m.status = 'active')`,
    }).from(staffRoles).innerJoin(associations, eq(associations.id, staffRoles.associationId))
      .where(and(eq(staffRoles.userId, userId), eq(staffRoles.role, 'vpm'))).orderBy(associations.name);
    if (!user || !rows.length) throw forbidden('This number isn’t set up as a property manager, or no societies are assigned yet.');
    await seen(db, userId);
    // residents' unread messages, and visit requests waiting for an answer — counted apart, so that a table not yet
    // created (a migration not run) leaves the count out instead of stopping the manager from signing in
    const count = async (q: ReturnType<typeof sql>) => { try { return ((await db.execute(q)) as unknown as { rows: { aid: string; n: number }[] }).rows; } catch { return null; } };
    const ids = sql.join(rows.map(r => sql`${r.id}`), sql`, `);
    const unread = await count(sql`select c.association_id as aid, count(*)::int as n from conversation_messages m join conversations c on c.id = m.conversation_id
      where c.association_id in (${ids}) and m.from_role = 'resident' and m.read_at is null group by c.association_id`);
    const waiting = await count(sql`select association_id as aid, count(*)::int as n from site_visit_items where association_id in (${ids}) and status = 'Requested' group by association_id`);
    const societies = rows.map(r => ({ ...r, unread: unread ? unread.find(u => u.aid === r.id)?.n ?? 0 : undefined, visitRequests: waiting ? waiting.find(w => w.aid === r.id)?.n ?? 0 : undefined }));
    // emergencies first, then what is past its response time, then what nobody has picked up yet
    const attention = await db.select({
      id: issues.id, aid: issues.associationId, society: associations.short, number: issues.number, title: issues.title, category: issues.category, priority: issues.priority, status: issues.status, slaDueAt: issues.slaDueAt,
      overdue: sql<boolean>`${issues.slaDueAt} < now() and ${issues.status} <> 'On Hold'`,
      // how long it has been open, and the flat it is about (none for a common area)
      createdAt: issues.createdAt, unit: units.code,
    }).from(issues).innerJoin(associations, eq(associations.id, issues.associationId)).leftJoin(units, eq(units.id, issues.unitId))
      .where(and(inArray(issues.associationId, rows.map(r => r.id)), sql`${issues.status} not in ('Resolved','Closed')`,
        sql`(${issues.priority} = 'Emergency' or ${issues.status} = 'Submitted' or (${issues.slaDueAt} < now() and ${issues.status} <> 'On Hold'))`))
      .orderBy(sql`case when ${issues.priority} = 'Emergency' then 0 when ${issues.slaDueAt} < now() then 1 else 2 end`, issues.slaDueAt).limit(6);
    // hours on site this India-time week (Monday to Sunday), across the manager's societies; a visit still open counts to now
    let week: { hours: number; visits: number } | null = null;
    try {
      const rowsW = ((await db.execute(sql`
        select coalesce(sum(greatest(0, extract(epoch from coalesce(v.checked_out_at,
          -- a visit not finished counts up to now, but never past its planned end — a forgotten check-out doesn't run on for days
          least(now(), greatest(v.checked_in_at, ((v.date || ' ' || v."end")::timestamp at time zone 'Asia/Kolkata')))) - v.checked_in_at))) / 3600, 0)::float as hours, count(*)::int as visits
        from site_visits v where v.association_id in (${ids}) and v.checked_in_at is not null
          and (v.checked_in_at at time zone 'Asia/Kolkata')::date >= date_trunc('week', (now() at time zone 'Asia/Kolkata'))::date`)) as unknown as { rows: { hours: number; visits: number }[] }).rows;
      week = { hours: Math.round((rowsW[0]?.hours ?? 0) * 10) / 10, visits: rowsW[0]?.visits ?? 0 };
    } catch { week = null; }
    // deliveries let in more than five minutes ago that haven't come back out (an entry hours old is a forgotten exit, left out)
    const now = Date.now();
    const gate = await db.select({
      id: visits.id, aid: visits.associationId, society: associations.short, name: visits.name, partner: visits.partner, deliveryType: visits.deliveryType,
      phone: visits.phone, unit: units.code, gate: visits.gate, enteredAt: visits.enteredAt,
    }).from(visits).innerJoin(associations, eq(associations.id, visits.associationId)).leftJoin(units, eq(units.id, visits.unitId))
      .where(and(inArray(visits.associationId, rows.map(r => r.id)), eq(visits.kind, 'delivery'), eq(visits.status, 'Inside'),
        lt(visits.enteredAt, new Date(now - DELIVERY_OVERSTAY_MS)), gte(visits.enteredAt, new Date(now - 3 * 3600_000))))
      .orderBy(visits.enteredAt).limit(10);
    // who they report to at Trinize: their visit reports and Level 2 complaints go there (title only — no contact details)
    const boss = (await vpmManagersOf(db, [userId])).get(userId);
    const reportsTo = boss ? { name: boss.name, title: (await db.select({ title: staffRoles.title }).from(staffRoles).where(and(eq(staffRoles.userId, boss.id), eq(staffRoles.role, 'operator'))).limit(1))[0]?.title || 'Trinize' } : null;
    return { user, reportsTo, societies, week, band: { min: 9, max: 12 }, // where each stands on the complaint TAT ladder (none before its migration)
      attention: await Promise.all(attention.map(async ({ id, number, ...a }) => ({ ...a, ref: 'ISS-' + number, tat: await tatFor(db, { id, createdAt: a.createdAt, status: a.status }) }))), gateAlerts: gate };
  });

  /**
   * The stars residents gave resolved requests (1–5, private, never with the resident's name), two ways:
   *   mine  — requests this manager personally worked on (moved, assigned or updated: a step on its timeline is theirs)
   *   each society — every rated request there, whoever handled it, with the manager's own share beside it
   * A rating belongs to a request, not a person; "worked on" is the fairest link the timeline gives.
   */
  app.get('/vpm/ratings', async req => {
    const userId = await uid(req);
    const socs = await db.select({ id: associations.id, name: associations.name, short: associations.short })
      .from(staffRoles).innerJoin(associations, eq(associations.id, staffRoles.associationId))
      .where(and(eq(staffRoles.userId, userId), eq(staffRoles.role, 'vpm'))).orderBy(associations.name);
    if (!socs.length) throw forbidden('This number isn’t set up as a property manager, or no societies are assigned yet.');
    const ids = sql.join(socs.map(s => sql`${s.id}`), sql`, `);
    type Rated = { aid: string; number: number; title: string; category: string; rating: number; mine: boolean; at: string | null };
    const rated = ((await db.execute(sql`
      select i.association_id as aid, i.number, i.title, i.category, i.rating,
        exists(select 1 from issue_events e where e.issue_id = i.id and e.by_user_id = ${userId}) as mine,
        (select max(e.created_at) from issue_events e where e.issue_id = i.id and e.status in ('Resolved','Closed')) as at
      from issues i where i.association_id in (${ids}) and i.rating is not null`)) as unknown as { rows: Rated[] }).rows;
    const summary = (list: Rated[]) => ({
      avg: list.length ? Math.round((list.reduce((a, r) => a + r.rating, 0) / list.length) * 10) / 10 : null,
      count: list.length,
      dist: [5, 4, 3, 2, 1].map(star => ({ star, n: list.filter(r => r.rating === star).length })),
    });
    const mine = rated.filter(r => r.mine);
    const time = (r: Rated) => (r.at ? new Date(r.at).getTime() : 0);
    return {
      mine: summary(mine),
      societies: socs.map(s => {
        const here = rated.filter(r => r.aid === s.id);
        return { ...s, all: summary(here), mine: summary(here.filter(r => r.mine)) };
      }),
      /** the latest ratings on the manager's own requests */
      recent: [...mine].sort((a, b) => time(b) - time(a)).slice(0, 10).map(r => ({
        aid: r.aid, society: socs.find(s => s.id === r.aid)?.short ?? '', ref: 'ISS-' + r.number, title: r.title, category: r.category, rating: r.rating,
        at: r.at ? new Date(r.at).toISOString() : null,
      })),
    };
  });

  /* =============== the operator, in the Owner Portal =============== */
  const movedNote = (moved: { society: string; from: string }[]) => (moved.length ? ' · moved ' + moved.map(m => `${m.society} from ${m.from}`).join(', ') : '');
  const listVpms = async () => {
    const people = await db.selectDistinct({ id: users.id, name: users.name, phone: users.phone, email: users.email, createdAt: users.createdAt })
      .from(users).innerJoin(staffRoles, eq(staffRoles.userId, users.id)).where(and(eq(staffRoles.role, 'vpm'), isNull(users.deletedAt)));
    const links = await db.select({ userId: staffRoles.userId, id: associations.id, name: associations.name, city: associations.city })
      .from(staffRoles).innerJoin(associations, eq(associations.id, staffRoles.associationId)).where(eq(staffRoles.role, 'vpm'));
    const open = await db.select({ associationId: issues.associationId, n: sql<number>`count(*)::int` }).from(issues)
      .where(sql`${issues.status} not in ('Resolved','Closed')`).groupBy(issues.associationId);
    // who residents see in each society, and how many managers share it
    const primary = await primaryVpms(db);
    const bosses = await vpmManagersOf(db);
    return people.map(p => {
      const societies = links.filter(l => l.userId === p.id).map(({ id, name, city }) => ({
        id, name, city, primary: primary.get(id) === p.id, shared: links.filter(l => l.id === id).length,
      }));
      const openIn = (list: typeof societies) => list.reduce((n, s) => n + (open.find(o => o.associationId === s.id)?.n ?? 0), 0);
      // a society's open requests belong to its primary manager (the one residents see) — counted there only, so no
      // request is counted twice; the ones in societies another manager leads are shown apart, as "shared"
      const boss = bosses.get(p.id);
      return { ...p, societies, openIssues: openIn(societies.filter(s => s.primary)), openShared: openIn(societies.filter(s => !s.primary)), manager: boss ? { id: boss.id, name: boss.name } : null };
    }).sort((a, b) => a.name.localeCompare(b.name));
  };

  app.get('/ops/vpms', async req => {
    await operator(req);
    // a team manager sees the property managers who report to them
    const team = scopeOfRequest(req), list = await listVpms();
    if (!team) return list;
    const me = await uid(req);
    return list.filter(v => v.manager?.id === me);
  });

  /** Create a VPM and assign their societies. They sign in to the app with this mobile number. */
  app.post('/ops/vpms', async (req, reply) => {
    const op = await operator(req);
    const b = parse(z.object({ name: z.string().trim().min(2).max(80), phone: Phone, email: z.email().optional(), associationIds: z.array(z.uuid()).min(1, 'Assign at least one society'), managerId: z.uuid().nullable().optional() }), req.body);
    withinSocietyLimit(b.name, new Set(b.associationIds).size);
    const id = await db.transaction(async tx => {
      const found = await tx.select({ id: associations.id }).from(associations).where(inArray(associations.id, b.associationIds));
      if (found.length !== new Set(b.associationIds).size) throw notFound('One of those societies');
      let [u] = await tx.select().from(users).where(eq(users.phone, b.phone));
      if (u?.deletedAt) throw conflict('number_unavailable', 'That number can’t be used.');
      if (u) {
        const [already] = await tx.select().from(staffRoles).where(and(eq(staffRoles.userId, u.id), eq(staffRoles.role, 'vpm')));
        if (already) throw conflict('already_vpm', 'That number already belongs to a property manager.');
      } else {
        [u] = await tx.insert(users).values({ name: b.name, phone: b.phone, email: b.email?.toLowerCase() ?? null }).returning();
      }
      const moved = await takeSocieties(tx, u!.id, [...new Set(b.associationIds)]);
      await tx.insert(staffRoles).values([...new Set(b.associationIds)].map(associationId => ({ userId: u!.id, associationId, role: 'vpm' as const, title: 'Property Manager' })));
      if (b.managerId) {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'vpm-team:' + b.managerId}))`);
        await setBoss(tx, u!.id, b.managerId);
      }
      await tx.insert(opsActivity).values({ who: op.name, what: `created property manager ${b.name} · ${found.length} ${found.length === 1 ? 'society' : 'societies'}${movedNote(moved)}` });
      return u!.id;
    });
    forgetOpsAccess(db); // who a team manager can see may have changed
    return reply.status(201).send((await listVpms()).find(v => v.id === id));
  });

  /** Replace the societies a VPM manages. They lose access to any that are removed at once. */
  app.put('/ops/vpms/:id/societies', async req => {
    const op = await operator(req);
    const { id } = parse(z.object({ id: z.uuid() }), req.params);
    const { associationIds } = parse(z.object({ associationIds: z.array(z.uuid()).min(1, 'Assign at least one society') }), req.body);
    const [vpm] = await db.select({ name: users.name }).from(users).innerJoin(staffRoles, eq(staffRoles.userId, users.id)).where(and(eq(users.id, id), eq(staffRoles.role, 'vpm')));
    if (!vpm) throw notFound('Property manager');
    const want = [...new Set(associationIds)];
    withinSocietyLimit(vpm.name, want.length);
    const found = await db.select({ id: associations.id }).from(associations).where(inArray(associations.id, want));
    if (found.length !== want.length) throw notFound('One of those societies');
    await db.transaction(async tx => {
      const moved = await takeSocieties(tx, id, want);
      await tx.delete(staffRoles).where(and(eq(staffRoles.userId, id), eq(staffRoles.role, 'vpm')));
      await tx.insert(staffRoles).values(want.map(associationId => ({ userId: id, associationId, role: 'vpm' as const, title: 'Property Manager' })));
      await tx.insert(opsActivity).values({ who: op.name, what: `reassigned ${vpm.name} · now ${want.length} ${want.length === 1 ? 'society' : 'societies'}${movedNote(moved)}` });
    });
    forgetOpsAccess(db); // who a team manager can see may have changed
    // a society they no longer manage stops showing them to residents
    try { await db.delete(chosenVpms).where(and(eq(chosenVpms.userId, id), sql`${chosenVpms.associationId} not in (${sql.join(want.map(w => sql`${w}`), sql`, `)})`)); } catch { /* not migrated yet: nothing was chosen */ }
    return (await listVpms()).find(v => v.id === id);
  });

  /**
   * Who a VPM reports to: a Trinize team member, who gets their visit reports and the complaints in their societies
   * that climb to Level 2. One manager looks after at most TEAM_MAX property managers. null takes the link away.
   */
  const setBoss = async (tx: Pick<typeof db, 'select' | 'insert' | 'delete'>, vpmId: string, managerId: string | null) => {
    if (!managerId) { await tx.delete(vpmManagers).where(eq(vpmManagers.vpmId, vpmId)); return null; }
    const [boss] = await tx.select({ name: users.name }).from(users).innerJoin(staffRoles, eq(staffRoles.userId, users.id))
      .where(and(eq(users.id, managerId), eq(staffRoles.role, 'operator'), isNull(users.deletedAt))).limit(1);
    if (!boss) throw badRequest('not_on_team', 'Pick someone on the Trinize team (Team page) as the manager.');
    const team = await tx.select({ vpmId: vpmManagers.vpmId }).from(vpmManagers).innerJoin(staffRoles, and(eq(staffRoles.userId, vpmManagers.vpmId), eq(staffRoles.role, 'vpm')))
      .where(eq(vpmManagers.managerId, managerId));
    const others = new Set(team.map(t => t.vpmId).filter(v => v !== vpmId));
    if (others.size >= TEAM_MAX) throw conflict('team_full', `${boss.name} already looks after ${TEAM_MAX} property managers, the most one manager can have. Pick someone else, or move one of theirs first.`);
    await tx.insert(vpmManagers).values({ vpmId, managerId }).onConflictDoUpdate({ target: vpmManagers.vpmId, set: { managerId, updatedAt: new Date() } });
    return boss.name;
  };
  app.put('/ops/vpms/:id/manager', async req => {
    const op = await operator(req);
    const { id } = parse(z.object({ id: z.uuid() }), req.params);
    const { managerId } = parse(z.object({ managerId: z.uuid().nullable() }), req.body);
    const [vpm] = await db.select({ name: users.name }).from(users).innerJoin(staffRoles, eq(staffRoles.userId, users.id)).where(and(eq(users.id, id), eq(staffRoles.role, 'vpm'), isNull(users.deletedAt))).limit(1);
    if (!vpm) throw notFound('Property manager');
    const boss = await db.transaction(async tx => {
      // one change to a team at a time, so two people can't both take the last place
      if (managerId) await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'vpm-team:' + managerId}))`);
      return setBoss(tx, id, managerId);
    });
    forgetOpsAccess(db); // who a team manager can see may have changed
    await db.insert(opsActivity).values({ who: op.name, what: boss ? `${vpm.name} now reports to ${boss}` : `${vpm.name} no longer reports to a manager` });
    return (await listVpms()).find(v => v.id === id);
  });

  /** Make this VPM the one residents of a society see (and call) when several manage it. */
  app.put('/ops/vpms/:id/primary', async req => {
    const op = await operator(req);
    const { id } = parse(z.object({ id: z.uuid() }), req.params);
    const { associationId } = parse(z.object({ associationId: z.uuid() }), req.body);
    const [link] = await db.select({ name: users.name, society: associations.name }).from(staffRoles)
      .innerJoin(users, eq(users.id, staffRoles.userId)).innerJoin(associations, eq(associations.id, staffRoles.associationId))
      .where(and(eq(staffRoles.userId, id), eq(staffRoles.role, 'vpm'), eq(staffRoles.associationId, associationId)));
    if (!link) throw notFound('That property manager in that society');
    await db.insert(chosenVpms).values({ associationId, userId: id }).onConflictDoUpdate({ target: chosenVpms.associationId, set: { userId: id, updatedAt: new Date() } });
    await db.insert(opsActivity).values({ who: op.name, what: `made ${link.name} the primary property manager for ${link.society}` });
    return listVpms();
  });

  /** Remove a VPM: their access to every society ends and they are signed out everywhere. */
  app.delete('/ops/vpms/:id', async (req, reply) => {
    const op = await operator(req);
    const { id } = parse(z.object({ id: z.uuid() }), req.params);
    const gone = await db.delete(staffRoles).where(and(eq(staffRoles.userId, id), eq(staffRoles.role, 'vpm'))).returning();
    if (!gone.length) throw notFound('Property manager');
    try { await db.delete(chosenVpms).where(eq(chosenVpms.userId, id)); } catch { /* not migrated yet: nothing was chosen */ }
    try { await db.delete(vpmManagers).where(eq(vpmManagers.vpmId, id)); } catch { /* not migrated yet */ }
    await db.update(refreshTokens).set({ revokedAt: new Date() }).where(and(eq(refreshTokens.userId, id), isNull(refreshTokens.revokedAt)));
    const [u] = await db.select({ name: users.name }).from(users).where(eq(users.id, id));
    forgetOpsAccess(db); // who a team manager can see may have changed
    await db.insert(opsActivity).values({ who: op.name, what: `removed property manager ${u?.name ?? ''}` });
    return reply.status(204).send();
  });
};
