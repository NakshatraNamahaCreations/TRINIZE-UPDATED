import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Deps } from '../app.js';
import {
  associations, issues, siteItems, sitePlans, siteVisits, staffNotes, staffRoles, subscriptions, unitMembers, units, users, vendors,
  type SiteItemStatus, type SiteVisitStatus, type StaffRole,
} from '../db/schema.js';
import { audit } from '../lib/audit.js';
import { residentOf, staffOf, userIdFrom } from '../lib/auth.js';
import { notify } from '../lib/community.js';
import { isOnline } from '../lib/presence.js';
import { primaryVpms, societyBoss } from '../lib/vpm.js';
import { distanceText, Fix, GEOFENCE_M, MAX_ACCURACY_M, metresBetween, SitePoint } from '../lib/geo.js';
import { badRequest, conflict, forbidden, notFound, parse } from '../lib/http.js';
import { clip } from '../lib/text.js';
import { markActioned, tatSettings } from '../lib/tat.js';

const Aid = z.object({ aid: z.uuid() });
const AidId = Aid.extend({ id: z.uuid() });
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Give the date as YYYY-MM-DD');
const Time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Give the time as HH:MM');
const Ref = z.string().regex(/^ISS-\d+$/i, 'Give the request number, e.g. ISS-1043');
const READERS: StaffRole[] = ['admin', 'committee', 'moderator', 'auditor', 'operator'];
const OPEN_STATUSES = ['Submitted', 'Acknowledged', 'Assigned', 'In Progress', 'On Hold'] as const;

/* ---------- days, on the society's (IST) calendar ---------- */
const IST = 330 * 60_000;
/** today in India, YYYY-MM-DD */
export const todayIst = (now = Date.now()) => new Date(now + IST).toISOString().slice(0, 10);
const addDays = (day: string, n: number) => new Date(Date.parse(day + 'T00:00:00Z') + n * 86_400_000).toISOString().slice(0, 10);
const weekdayOf = (day: string) => new Date(day + 'T00:00:00Z').getUTCDay();
/** the instant a visit day + 'HH:MM' happens, as an ISO string */
const instant = (day: string, hhmm: string) => new Date(Date.parse(`${day}T${hhmm}:00Z`) - IST).toISOString();

type Plan = { weekday: number; start: string; end: string };
type Visit = typeof siteVisits.$inferSelect;
type Item = typeof siteItems.$inferSelect;

/**
 * The property manager's weekly on-site visit.
 *   /v1/manager                        the resident: who their property manager is, the next visits, and asking for something on one
 *   /v1/admin/:aid/site-visits…        the manager and the office: the regular slot, each day's agenda, residents' requests
 *   /v1/admin/:aid/stats/operations    resolution time, satisfaction and vendor workload for the dashboard
 */
export const siteVisitRoutes = ({ config, db, messenger }: Deps): FastifyPluginAsync => async app => {
  const uid = (req: FastifyRequest) => userIdFrom(req, config.JWT_SECRET);
  const staff = async (req: FastifyRequest, roles = READERS) => {
    const { aid } = parse(Aid, req.params);
    return { aid, s: await staffOf(db, await uid(req), aid, roles) };
  };

  /** the society's property manager as residents see them: the primary one when several are assigned (lib/vpm.ts), none when there is none */
  const managerOf = async (aid: string) => {
    const id = (await primaryVpms(db, [aid])).get(aid);
    if (!id) return null;
    const [m] = await db.select({ id: users.id, name: users.name, phone: users.phone, title: staffRoles.title })
      .from(staffRoles).innerJoin(users, eq(users.id, staffRoles.userId))
      .where(and(eq(staffRoles.associationId, aid), eq(staffRoles.role, 'vpm'), eq(users.id, id))).limit(1);
    return m ? { id: m.id, name: m.name, phone: m.phone, title: m.title || 'Property Manager' } : null;
  };
  const planOf = async (aid: string): Promise<Plan | null> => {
    const [p] = await db.select().from(sitePlans).where(eq(sitePlans.associationId, aid));
    return p ? { weekday: p.weekday, start: p.start, end: p.end } : null;
  };
  /** who to tell about a resident's request: the office and the property manager */
  const officeIds = async (aid: string) =>
    (await db.select({ userId: staffRoles.userId }).from(staffRoles).where(and(eq(staffRoles.associationId, aid), inArray(staffRoles.role, ['admin', 'vpm'])))).map(r => r.userId);

  /** where the phone was at check-in and check-out — for the office and the manager, never residents */
  const placesOf = (v: Visit) => ({
    checkInPlace: v.checkInLat != null && v.checkInLng != null ? { lat: v.checkInLat, lng: v.checkInLng, accuracy: v.checkInAccuracy, distance: v.checkInDistance } : null,
    checkOutPlace: v.checkOutLat != null && v.checkOutLng != null ? { lat: v.checkOutLat, lng: v.checkOutLng, accuracy: v.checkOutAccuracy, distance: v.checkOutDistance } : null,
  });
  /** the society's point, set by its admin, and how near it the manager has to be */
  const siteOf = async (aid: string) => {
    const [a] = await db.select({ lat: associations.lat, lng: associations.lng }).from(associations).where(eq(associations.id, aid));
    return a?.lat != null && a.lng != null ? { lat: a.lat, lng: a.lng, radius: GEOFENCE_M } : null;
  };
  /** metres from the society, when the phone is close enough to check in or out; otherwise why not */
  const near = async (aid: string, fix: Fix, verb: 'in' | 'out') => {
    const site = await siteOf(aid);
    if (!site) throw conflict('no_site_location', `The society office hasn’t set where the society is yet, so check-${verb} can’t be confirmed. Ask them to set it on the Visits page of the console.`);
    if (fix.accuracy != null && fix.accuracy > MAX_ACCURACY_M) throw conflict('weak_location', `Your location is only accurate to about ${Math.round(fix.accuracy)} m. Step into the open, wait a few seconds and try again.`);
    const d = Math.round(metresBetween(site, fix));
    if (d > GEOFENCE_M) throw conflict('too_far', `You’re ${distanceText(d)} from the society. You can check ${verb} within ${GEOFENCE_M} m of it.`);
    return d;
  };
  const fixCols = (fix: Fix, distance: number | null, side: 'in' | 'out') => side === 'in'
    ? { checkInLat: fix.lat, checkInLng: fix.lng, checkInAccuracy: fix.accuracy != null ? Math.round(fix.accuracy) : null, checkInDistance: distance }
    : { checkOutLat: fix.lat, checkOutLng: fix.lng, checkOutAccuracy: fix.accuracy != null ? Math.round(fix.accuracy) : null, checkOutDistance: distance };

  /** the visit days from `from` for `n` days: the stored ones, and the regular slot's days that nothing has been stored for yet */
  const days = async (aid: string, from: string, n: number) => {
    const to = addDays(from, n);
    const plan = await planOf(aid);
    const stored = await db.select().from(siteVisits)
      .where(and(eq(siteVisits.associationId, aid), gte(siteVisits.date, from), lt(siteVisits.date, to))).orderBy(asc(siteVisits.date));
    const out: (Pick<Visit, 'date' | 'start' | 'end' | 'status' | 'note' | 'checkedInAt' | 'checkedOutAt' | 'report' | 'reportPublishedAt'> & { id: string | null } & ReturnType<typeof placesOf>)[] = stored.map(v => ({
      id: v.id, date: v.date, start: v.start, end: v.end, status: v.status, note: v.note, checkedInAt: v.checkedInAt, checkedOutAt: v.checkedOutAt, report: v.report, reportPublishedAt: v.reportPublishedAt,
      ...placesOf(v),
    }));
    if (plan) for (let d = from; d < to; d = addDays(d, 1)) {
      if (weekdayOf(d) === plan.weekday && !out.some(v => v.date === d)) out.push({ id: null, date: d, start: plan.start, end: plan.end, status: 'Planned', note: '', checkedInAt: null, checkedOutAt: null, report: '', reportPublishedAt: null, checkInPlace: null, checkOutPlace: null });
    }
    return { plan, days: out.sort((a, b) => a.date.localeCompare(b.date)) };
  };
  /** the row for a visit day, made from the regular slot (or the given hours) the first time something is put on it */
  const ensureVisit = async (aid: string, date: string, hours?: { start?: string; end?: string }) => {
    const [have] = await db.select().from(siteVisits).where(and(eq(siteVisits.associationId, aid), eq(siteVisits.date, date)));
    if (have) return have;
    const plan = await planOf(aid);
    const start = hours?.start ?? plan?.start ?? '09:00', end = hours?.end ?? plan?.end ?? '12:00';
    const [made] = await db.insert(siteVisits).values({ associationId: aid, date, start, end }).onConflictDoNothing().returning();
    return made ?? (await db.select().from(siteVisits).where(and(eq(siteVisits.associationId, aid), eq(siteVisits.date, date))))[0]!;
  };

  const cancelled = () => conflict('visit_cancelled', 'That visit is cancelled — choose another day, or restore the visit first.');

  /** items with the facts the screens show: the request number, who asked and their flat */
  const detail = async (list: Item[]) => {
    if (!list.length) return [];
    const issueIds = [...new Set(list.map(i => i.issueId).filter((x): x is string => !!x))];
    const people = [...new Set(list.map(i => i.requestedBy).filter((x): x is string => !!x))];
    const visitIds = [...new Set(list.map(i => i.visitId).filter((x): x is string => !!x))];
    const iss = issueIds.length ? await db.select({ id: issues.id, number: issues.number, status: issues.status, scope: issues.scope, reporterId: issues.reporterId, unitId: issues.unitId }).from(issues).where(inArray(issues.id, issueIds)) : [];
    const who = people.length ? await db.select({ id: users.id, name: users.name, unit: units.code }).from(users)
      .leftJoin(unitMembers, and(eq(unitMembers.userId, users.id), eq(unitMembers.status, 'active'))).leftJoin(units, eq(units.id, unitMembers.unitId))
      .where(inArray(users.id, people)) : [];
    const vis = visitIds.length ? await db.select({ id: siteVisits.id, date: siteVisits.date }).from(siteVisits).where(inArray(siteVisits.id, visitIds)) : [];
    return list.map(i => {
      const is = iss.find(x => x.id === i.issueId), p = who.find(x => x.id === i.requestedBy);
      return {
        id: i.id, date: vis.find(v => v.id === i.visitId)?.date ?? null, time: i.time, title: i.title, location: i.location, kind: i.kind, status: i.status,
        extra: i.extra, note: i.note, reply: i.reply, createdAt: i.createdAt,
        issue: is ? { ref: 'ISS-' + is.number, status: is.status, scope: is.scope, reporterId: is.reporterId, unitId: is.unitId } : null,
        requestedBy: i.requestedBy, resident: p ? { name: p.name, unit: p.unit } : null,
      };
    });
  };
  const sortItems = <T extends { time: string | null; createdAt: Date }>(l: T[]) =>
    l.sort((a, b) => (a.time ?? '99:99').localeCompare(b.time ?? '99:99') || a.createdAt.getTime() - b.createdAt.getTime());

  /* =============== the resident =============== */
  app.get('/manager', async req => {
    const me = await residentOf(db, await uid(req));
    const aid = me.associationId, today = todayIst();
    const manager = await managerOf(aid);
    const card = manager && { name: manager.name, title: manager.title, phone: manager.phone, online: await isOnline(db, manager.id) };
    // before the visit tables exist (a migration not yet run) residents still see their manager, with no visits
    try { return { manager: card, ...(await schedule(me, aid, today)) }; } catch (e) { req.log.error({ err: e }, 'resident visit schedule failed'); return { manager: card, plan: null, next: null, visits: [], requests: [] }; }
  });
  /** the visits a resident sees, and their own requests */
  const schedule = async (me: Awaited<ReturnType<typeof residentOf>>, aid: string, today: string) => {
    const { plan, days: list } = await days(aid, today, 28);
    const ids = list.map(d => d.id).filter((x): x is string => !!x);
    const items = await detail(ids.length ? await db.select().from(siteItems).where(and(inArray(siteItems.visitId, ids), inArray(siteItems.status, ['Scheduled', 'Done', 'Follow-up']))) : []);
    // another resident's request, or work on someone else's flat, is theirs: other residents see only that it is on the list
    const isMine = (i: (typeof items)[number]) => i.requestedBy === me.userId || i.issue?.reporterId === me.userId || (!!i.issue && i.issue.unitId === me.unitId);
    const isPrivate = (i: (typeof items)[number]) => i.kind === 'Request' || i.issue?.scope === 'unit';
    const visits = list.map(d => {
      const on = items.filter(i => d.id && i.date === d.date);
      const shown = on.filter(i => !isPrivate(i) || isMine(i));
      return {
        date: d.date, start: d.start, end: d.end, status: d.status, note: d.note, startsAt: instant(d.date, d.start),
        // the visit report goes to the manager's manager, not to residents
        onSite: !!d.checkedInAt && !d.checkedOutAt, report: '',
        items: sortItems(shown.map(i => ({ ...i, createdAt: new Date(i.createdAt) }))).map(i => ({ id: i.id, time: i.time, title: i.title, location: i.location, kind: i.kind, status: i.status, mine: isMine(i), ref: isMine(i) ? i.issue?.ref ?? null : null })),
        others: on.length - shown.length,
      };
    });
    const mine = await detail(await db.select().from(siteItems).where(and(eq(siteItems.associationId, aid), eq(siteItems.requestedBy, me.userId))).orderBy(desc(siteItems.createdAt)).limit(20));
    const next = visits.find(v => v.status === 'Planned' && Date.parse(instant(v.date, v.end)) > Date.now()) ?? null;
    return {
      plan, next: next && { date: next.date, start: next.start, end: next.end, startsAt: next.startsAt },
      visits,
      requests: mine.map(i => ({ id: i.id, title: i.title, kind: i.kind, status: i.status, extra: i.extra, date: i.date, time: i.time, note: i.note, reply: i.reply, ref: i.issue?.ref ?? null, createdAt: i.createdAt })),
    };
  };

  /** ask for something to be looked at on the next visit (or a given one), or for a visit outside the regular slot */
  app.post('/manager/requests', async (req, reply) => {
    const me = await residentOf(db, await uid(req));
    const aid = me.associationId;
    const b = parse(z.object({ issueRef: Ref.optional(), note: z.string().trim().max(500).default(''), extra: z.boolean().default(false), date: Day.optional() }), req.body);
    let issue: { id: string; title: string; location: string } | undefined;
    if (b.issueRef) {
      const number = Number(b.issueRef.slice(4));
      const [i] = await db.select({ id: issues.id, title: issues.title, location: issues.location, status: issues.status, reporterId: issues.reporterId, unitId: issues.unitId })
        .from(issues).where(and(eq(issues.associationId, aid), eq(issues.number, number)));
      // only the resident's own request, or one on their flat
      if (!i || (i.reporterId !== me.userId && i.unitId !== me.unitId)) throw notFound('That request');
      if (!(OPEN_STATUSES as readonly string[]).includes(i.status)) throw conflict('issue_closed', 'That request is already resolved.');
      // on a visit that is over it no longer counts (see the manager's add below)
      const [dup] = await db.select({ id: siteItems.id }).from(siteItems).leftJoin(siteVisits, eq(siteVisits.id, siteItems.visitId))
        .where(and(eq(siteItems.issueId, i.id), inArray(siteItems.status, ['Requested', 'Scheduled']),
          or(isNull(siteItems.visitId), and(eq(siteVisits.status, 'Planned'), isNull(siteVisits.checkedOutAt)))));
      if (dup) throw conflict('already_on_visit', 'That request is already on the property manager’s visit list.');
      issue = i;
    } else if (b.note.length < 3) throw badRequest('note_required', 'Tell the property manager what you’d like looked at.');

    let visitId: string | null = null;
    if (!b.extra) {
      const today = todayIst();
      const { days: upcoming } = await days(aid, today, 42);
      const open = upcoming.filter(d => d.status === 'Planned' && Date.parse(instant(d.date, d.end)) > Date.now());
      const target = b.date ? open.find(d => d.date === b.date) : open[0];
      if (!target) throw conflict('no_visit', b.date ? 'There’s no on-site visit planned that day.' : 'No on-site visit is planned yet — ask for a visit outside the schedule instead.');
      visitId = (await ensureVisit(aid, target.date)).id;
    }
    const [made] = await db.insert(siteItems).values({
      associationId: aid, visitId, title: issue?.title ?? b.note.slice(0, 120), location: issue?.location ?? me.unitLabel, kind: 'Request', status: 'Requested',
      issueId: issue?.id ?? null, requestedBy: me.userId, extra: b.extra, note: b.note,
    }).returning();
    await notify(db, await officeIds(aid), {
      kind: 'issues', title: `${me.name} (${me.unitCode}) ${b.extra ? 'asked for a visit outside the schedule' : 'added a request for the on-site visit'}`,
      body: clip(issue ? `${b.issueRef!.toUpperCase()} · ${issue.title}` : b.note, 140), href: '/visits',
    });
    const [out] = await detail([made!]);
    return reply.status(201).send(out);
  });

  /** a resident takes back a request the manager hasn't answered yet */
  app.delete('/manager/requests/:id', async (req, reply) => {
    const me = await residentOf(db, await uid(req));
    const { id } = parse(z.object({ id: z.uuid() }), req.params);
    const [gone] = await db.delete(siteItems).where(and(eq(siteItems.id, id), eq(siteItems.requestedBy, me.userId), eq(siteItems.status, 'Requested'))).returning();
    if (!gone) throw notFound('That request');
    return reply.status(204).send();
  });

  /* =============== the manager and the office =============== */
  app.get('/admin/:aid/site-visits', async req => {
    const { aid } = await staff(req);
    const q = parse(z.object({ from: Day.optional(), days: z.coerce.number().int().min(1).max(62).default(14) }), req.query);
    const from = q.from ?? todayIst();
    const { plan, days: list } = await days(aid, from, q.days);
    // a visit checked in to on an earlier day but never finished stays on the board until the manager finishes it
    const open = await db.select().from(siteVisits).where(and(eq(siteVisits.associationId, aid), lt(siteVisits.date, from), isNotNull(siteVisits.checkedInAt), isNull(siteVisits.checkedOutAt))).orderBy(asc(siteVisits.date));
    list.unshift(...open.map(v => ({ id: v.id, date: v.date, start: v.start, end: v.end, status: v.status, note: v.note, checkedInAt: v.checkedInAt, checkedOutAt: v.checkedOutAt, report: v.report, reportPublishedAt: v.reportPublishedAt, ...placesOf(v) })));
    const ids = list.map(d => d.id).filter((x): x is string => !!x);
    const items = await detail(ids.length ? await db.select().from(siteItems).where(and(inArray(siteItems.visitId, ids), inArray(siteItems.status, ['Scheduled', 'Done', 'Follow-up']))) : []);
    const waiting = await detail(await db.select().from(siteItems).where(and(eq(siteItems.associationId, aid), eq(siteItems.status, 'Requested'))).orderBy(asc(siteItems.createdAt)));
    const strip = ({ requestedBy: _r, issue, ...i }: (typeof items)[number]) => ({ ...i, ref: issue?.ref ?? null, issueStatus: issue?.status ?? null });
    return {
      manager: await managerOf(aid), plan, today: todayIst(), site: await siteOf(aid),
      days: list.map(d => ({ ...d, startsAt: instant(d.date, d.start), items: sortItems(items.filter(i => d.id && i.date === d.date).map(i => ({ ...i, createdAt: new Date(i.createdAt) }))).map(strip) })),
      requests: waiting.map(strip),
    };
  });

  /** a change to the visits: the property manager (or Trinize); the society office is told who to ask */
  const writer = async (req: FastifyRequest) => {
    const r = await staff(req, READERS);
    if (r.s.role !== 'vpm' && r.s.role !== 'operator') throw forbidden('Your property manager plans the on-site visits in their app — ask them to change it.');
    return r;
  };

  /** where the society is: Trinize sets it (at onboarding, or later in the Operator Console). Not the manager, whose
      check-ins are measured against it, and not the society office, which follows the visits read-only */
  const siteSetter = async (req: FastifyRequest) => {
    const { aid, s } = await staff(req, READERS);
    if (s.role !== 'operator') throw forbidden('Trinize sets the society’s location — ask them to change it.');
    return { aid, s };
  };
  app.put('/admin/:aid/site-location', async req => {
    const { aid, s } = await siteSetter(req);
    const p = parse(SitePoint, req.body);
    await db.update(associations).set({ lat: p.lat, lng: p.lng }).where(eq(associations.id, aid));
    await audit(db, aid, s.userId, s.name, `Set the society’s location for visit check-in to ${p.lat.toFixed(6)}, ${p.lng.toFixed(6)}`);
    return { lat: p.lat, lng: p.lng, radius: GEOFENCE_M };
  });
  app.delete('/admin/:aid/site-location', async (req, reply) => {
    const { aid, s } = await siteSetter(req);
    await db.update(associations).set({ lat: null, lng: null }).where(eq(associations.id, aid));
    await audit(db, aid, s.userId, s.name, 'Cleared the society’s location for visit check-in');
    return reply.status(204).send();
  });

  /** the regular slot */
  app.put('/admin/:aid/site-visits/plan', async req => {
    const { aid, s } = await writer(req);
    const b = parse(z.object({ weekday: z.number().int().min(0).max(6), start: Time, end: Time }), req.body);
    if (b.start >= b.end) throw badRequest('bad_hours', 'The visit has to end after it starts.');
    // one manager, one place at a time: a slot that overlaps the same manager's regular visit to another society is
    // refused, so residents are never promised a morning the manager has already given away (test report B11)
    const who = (await primaryVpms(db, [aid])).get(aid);
    if (who) {
      const theirs = (await db.select({ aid: staffRoles.associationId }).from(staffRoles).where(and(eq(staffRoles.userId, who), eq(staffRoles.role, 'vpm'))))
        .map(r => r.aid).filter((x): x is string => !!x && x !== aid);
      const visitedByThem = [...(await primaryVpms(db, theirs)).entries()].filter(([, u]) => u === who).map(([a]) => a);
      const [hit] = visitedByThem.length ? await db.select({ name: associations.name, start: sitePlans.start, end: sitePlans.end }).from(sitePlans)
        .innerJoin(associations, eq(associations.id, sitePlans.associationId))
        .where(and(inArray(sitePlans.associationId, visitedByThem), eq(sitePlans.weekday, b.weekday), lt(sitePlans.start, b.end), sql`${sitePlans.end} > ${b.start}`)) : [];
      if (hit) throw conflict('visit_clash', `The property manager already visits ${hit.name} on ${['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'][b.weekday]} ${hit.start}–${hit.end}. Pick another day or time.`);
    }
    await db.insert(sitePlans).values({ associationId: aid, ...b }).onConflictDoUpdate({ target: sitePlans.associationId, set: { ...b, updatedAt: new Date() } });
    await audit(db, aid, s.userId, s.name, `Set the on-site visit to ${['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'][b.weekday]} ${b.start}–${b.end}`);
    return b;
  });
  app.delete('/admin/:aid/site-visits/plan', async (req, reply) => {
    const { aid, s } = await writer(req);
    await db.delete(sitePlans).where(eq(sitePlans.associationId, aid));
    await audit(db, aid, s.userId, s.name, 'Stopped the regular on-site visit');
    return reply.status(204).send();
  });

  /**
   * The visit cycle, on the day: the manager checks in when they arrive, works through the agenda (each item marked
   * done), and checks out with a short report of what was done. Residents with something on the visit are told, and
   * the time between check-in and check-out counts towards the manager's hours on site.
   */
  app.post('/admin/:aid/site-visits/days/:date/check-in', async req => {
    const { aid, s } = await writer(req);
    const { date } = parse(Aid.extend({ date: Day }), req.params);
    if (date !== todayIst()) throw conflict('not_today', 'You can only check in on the day of the visit.');
    const v = await ensureVisit(aid, date);
    if (v.status === 'Cancelled') throw cancelled();
    if (v.checkedInAt) throw conflict('already_checked_in', 'You checked in to this visit already.');
    // only at the society: within 100 m of the point its admin set
    const fix = parse(Fix, req.body ?? {});
    const distance = await near(aid, fix, 'in');
    const [u] = await db.update(siteVisits).set({ checkedInAt: new Date(), ...fixCols(fix, distance, 'in') }).where(eq(siteVisits.id, v.id)).returning();
    await audit(db, aid, s.userId, s.name, `Checked in to the on-site visit on ${date} · ${distanceText(distance)} from the society`);
    return { date: u!.date, checkedInAt: u!.checkedInAt, checkedOutAt: u!.checkedOutAt, status: u!.status, ...placesOf(u!) };
  });
  /** "4 Dec" */
  const dayName = (d: string) => `${Number(d.slice(8, 10))} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(d.slice(5, 7)) - 1]}`;
  const Report = z.string().trim().min(10, 'Write a line or two on what was done — your manager reads it.').max(3000);
  /**
   * Who reads a visit's report: the people above the property manager, never residents. That is the Trinize team
   * member who owns the society's account, and the property manager's own manager (Operator Console → Property
   * managers → Reports to) — or, with nobody named there, the Level 2 "Manager" on the complaint ladder (Complaints
   * TAT). With none of them named, every Trinize operator gets it, so a report is never sent to nobody.
   */
  const reportReaders = async (aid: string) => {
    const [acct] = await db.select({ ownerId: subscriptions.ownerId }).from(subscriptions).where(eq(subscriptions.associationId, aid));
    const boss = await societyBoss(db, aid);
    const l2 = boss ? [boss.id] : (await tatSettings(db)).levels.find(l => l.level === 2)?.userIds ?? [];
    const named = [...new Set([acct?.ownerId, ...l2].filter((x): x is string => !!x))];
    const operators = (ids?: string[]) => db.selectDistinct({ id: users.id, name: users.name, email: users.email }).from(users)
      .innerJoin(staffRoles, eq(staffRoles.userId, users.id))
      .where(and(eq(staffRoles.role, 'operator'), isNull(users.deletedAt), ids ? inArray(users.id, ids) : undefined));
    const people = named.length ? await operators(named) : [];
    return people.length ? people : operators();
  };
  /**
   * Send a visit's report up to the property manager's manager and the account owner: in the app and by email.
   * Residents are not told and nothing goes on the notice board.
   */
  const publishReport = async (aid: string, s: Awaited<ReturnType<typeof staffOf>>, v: Visit, report: string) => {
    const [u] = await db.update(siteVisits).set({ report, reportPublishedAt: new Date() }).where(eq(siteVisits.id, v.id)).returning();
    const readers = (await reportReaders(aid)).filter(p => p.id !== s.userId);
    const [soc] = await db.select({ name: associations.name }).from(associations).where(eq(associations.id, aid));
    const society = soc?.name ?? 'the society';
    const title = `${s.name}’s visit report · ${society} · ${dayName(v.date)}`;
    await notify(db, readers.map(p => p.id), { kind: 'issues', title, body: clip(report, 140), href: '/visits' });
    let emailed = 0;
    for (const p of readers) {
      if (!p.email) continue;
      const r = await messenger.send('email', p.email, {
        subject: title,
        body: `${s.name} (property manager) finished the on-site visit at ${society} on ${dayName(v.date)}` +
          (u!.checkedInAt && u!.checkedOutAt ? `, ${Math.round((u!.checkedOutAt.getTime() - u!.checkedInAt.getTime()) / 60_000)} min on site` : '') +
          `.\n\nTheir report:\n\n${report}\n\n— Trinize`,
      }).catch(() => ({ status: 'Failed' as const }));
      if (r.status === 'Sent' || r.status === 'Delivered') emailed++;
    }
    await audit(db, aid, s.userId, s.name, `Sent the report of the on-site visit on ${v.date} to ${readers.map(p => p.name).join(', ') || 'nobody (no Trinize team member found)'}${readers.length ? ` · emailed ${emailed} of ${readers.length}` : ''}`);
    return u!;
  };
  const visitOut = (u: Visit, returned?: number) => ({
    date: u.date, checkedInAt: u.checkedInAt, checkedOutAt: u.checkedOutAt, status: u.status, report: u.report, reportPublishedAt: u.reportPublishedAt, ...placesOf(u),
    ...(returned !== undefined ? { returned } : {}),
  });

  /** leave: with the report sent to residents now (the default), or kept as a draft to send later */
  app.post('/admin/:aid/site-visits/days/:date/check-out', async req => {
    const { aid, s } = await writer(req);
    const { date } = parse(Aid.extend({ date: Day }), req.params);
    const { report, publish } = parse(z.object({ report: Report, publish: z.boolean().default(true) }), req.body);
    const [v] = await db.select().from(siteVisits).where(and(eq(siteVisits.associationId, aid), eq(siteVisits.date, date)));
    if (!v?.checkedInAt) throw conflict('not_checked_in', 'Check in to the visit first.');
    if (v.checkedOutAt) throw conflict('already_checked_out', 'This visit is finished already.');
    // on the day, leaving is confirmed at the society too. A visit left open on an earlier day can be finished from
    // anywhere (nobody goes back to check out) — where the phone was is still recorded, and the office sees it.
    let place: ReturnType<typeof fixCols> | Record<string, never> = {};
    let away = '';
    if (date === todayIst()) {
      const fix = parse(Fix, req.body);
      place = fixCols(fix, await near(aid, fix, 'out'), 'out');
    } else {
      const fix = Fix.safeParse(req.body);
      if (fix.success) {
        const site = await siteOf(aid);
        const d = site ? Math.round(metresBetween(site, fix.data)) : null;
        place = fixCols(fix.data, d, 'out');
        if (d != null) away = ` · checked out later, ${distanceText(d)} from the society`;
      }
    }
    const [out] = await db.update(siteVisits).set({ checkedOutAt: new Date(), report, status: 'Done', ...place }).where(eq(siteVisits.id, v.id)).returning();
    // a resident's request that wasn't done — not reached, or marked for a follow-up — goes back to the list of requests, so it isn't lost
    const left = await db.update(siteItems).set({ visitId: null, time: null, status: 'Requested' })
      .where(and(eq(siteItems.visitId, v.id), eq(siteItems.kind, 'Request'), inArray(siteItems.status, ['Scheduled', 'Follow-up']))).returning({ by: siteItems.requestedBy });
    const back = [...new Set(left.map(x => x.by).filter((x): x is string => !!x))];
    await audit(db, aid, s.userId, s.name, `Finished the on-site visit on ${date} (${Math.round((out!.checkedOutAt!.getTime() - out!.checkedInAt!.getTime()) / 60_000)} min on site)${away}${publish ? '' : ' · report saved as a draft'}`);
    // residents whose request wasn't reached hear only that, never the report
    await notify(db, back, { kind: 'issues', title: `Your request wasn’t reached on the visit on ${date}`, body: 'It is back with the property manager for another visit.', href: '/visits' });
    if (publish) return visitOut(await publishReport(aid, s, out!, report), left.length);
    return visitOut(out!, left.length);
  });

  /** a finished visit's report: change the draft, and send it to residents (once sent, it is final) */
  app.post('/admin/:aid/site-visits/days/:date/report', async req => {
    const { aid, s } = await writer(req);
    const { date } = parse(Aid.extend({ date: Day }), req.params);
    const b = parse(z.object({ report: Report, publish: z.boolean().default(false) }), req.body);
    const [v] = await db.select().from(siteVisits).where(and(eq(siteVisits.associationId, aid), eq(siteVisits.date, date)));
    if (!v?.checkedOutAt) throw conflict('not_checked_out', 'Finish the visit first.');
    if (v.reportPublishedAt) throw conflict('report_sent', 'This report has already been sent.');
    if (b.publish) return visitOut(await publishReport(aid, s, v, b.report));
    const [u] = await db.update(siteVisits).set({ report: b.report }).where(eq(siteVisits.id, v.id)).returning();
    return visitOut(u!);
  });

  /** add a visit day, change its hours, cancel it or mark it done */
  app.put('/admin/:aid/site-visits/days/:date', async req => {
    const { aid, s } = await writer(req);
    const { date } = parse(Aid.extend({ date: Day }), req.params);
    const b = parse(z.object({ start: Time.optional(), end: Time.optional(), status: z.enum(['Planned', 'Done', 'Cancelled']).optional(), note: z.string().trim().max(300).optional() }), req.body);
    const v = await ensureVisit(aid, date, b);
    // a visit the manager checked in to runs through check-out; one with a report is final
    if (v.checkedOutAt && b.status && b.status !== v.status) throw conflict('visit_finished', 'This visit is finished and its report sent — it can’t be changed.');
    if (v.checkedInAt && !v.checkedOutAt && b.status && b.status !== v.status) throw conflict('visit_in_progress', 'The manager is on site — finish the visit with a report instead.');
    const start = b.start ?? v.start, end = b.end ?? v.end;
    if (start >= end) throw badRequest('bad_hours', 'The visit has to end after it starts.');
    const [u] = await db.update(siteVisits).set({ start, end, ...(b.status ? { status: b.status } : {}), ...(b.note !== undefined ? { note: b.note } : {}) }).where(eq(siteVisits.id, v.id)).returning();
    if (b.status && b.status !== v.status) {
      await audit(db, aid, s.userId, s.name, `${b.status === 'Cancelled' ? 'Cancelled' : b.status === 'Done' ? 'Completed' : 'Re-planned'} the on-site visit on ${date}`);
      if (b.status === 'Cancelled') {
        // residents' requests on that day go back to the manager's list, to be put on another visit — and the residents are told
        const moved = await db.update(siteItems).set({ visitId: null, time: null, status: 'Requested' })
          .where(and(eq(siteItems.visitId, v.id), eq(siteItems.kind, 'Request'), inArray(siteItems.status, ['Requested', 'Scheduled']))).returning({ by: siteItems.requestedBy });
        await notify(db, [...new Set(moved.map(m => m.by).filter((x): x is string => !!x))], {
          kind: 'issues', title: `The property manager’s visit on ${date} is cancelled`,
          body: b.note ? `${b.note} — your request is back with the property manager for another visit.` : 'Your request is back with the property manager, who will put it on another visit.', href: '/visits',
        });
      }
    }
    return { id: u!.id, date: u!.date, start: u!.start, end: u!.end, status: u!.status as SiteVisitStatus, note: u!.note };
  });

  /** put something on a visit's agenda */
  app.post('/admin/:aid/site-visits/items', async (req, reply) => {
    const { aid, s } = await writer(req);
    const b = parse(z.object({
      date: Day, time: Time.optional(), title: z.string().trim().min(3).max(120), location: z.string().trim().max(120).default(''),
      kind: z.enum(['Inspection', 'Meeting', 'Follow-up']), issueRef: Ref.optional(), note: z.string().trim().max(500).default(''),
    }), req.body);
    let issueId: string | null = null;
    if (b.issueRef) {
      const [i] = await db.select({ id: issues.id }).from(issues).where(and(eq(issues.associationId, aid), eq(issues.number, Number(b.issueRef.slice(4)))));
      if (!i) throw notFound('That request');
      issueId = i.id;
      // once is enough: it is already waiting for, or planned on, a visit still to happen. Left unticked on a visit
      // that is over (finished, or marked done) it no longer counts — it can go on another visit.
      const [dup] = await db.select({ id: siteItems.id }).from(siteItems).leftJoin(siteVisits, eq(siteVisits.id, siteItems.visitId))
        .where(and(eq(siteItems.issueId, i.id), inArray(siteItems.status, ['Requested', 'Scheduled']),
          or(isNull(siteItems.visitId), and(eq(siteVisits.status, 'Planned'), isNull(siteVisits.checkedOutAt)))));
      if (dup) throw conflict('already_on_visit', 'That request is already on the visit list.');
    }
    const v = await ensureVisit(aid, b.date);
    if (v.status === 'Cancelled') throw cancelled();
    const [made] = await db.insert(siteItems).values({ associationId: aid, visitId: v.id, time: b.time ?? null, title: b.title, location: b.location, kind: b.kind, status: 'Scheduled', issueId, note: b.note }).returning();
    // a complaint put on a visit has action underway: its TAT ladder stops (lib/tat.ts)
    if (issueId) await markActioned(db, issueId);
    await audit(db, aid, s.userId, s.name, `Planned “${b.title}” for the on-site visit on ${b.date}`);
    const [out] = await detail([made!]);
    return reply.status(201).send(out);
  });

  /** answer a resident's request, move an item to another day or time, or tick it off */
  app.put('/admin/:aid/site-visits/items/:id', async req => {
    const { aid, s } = await writer(req);
    const { id } = parse(AidId, req.params);
    const b = parse(z.object({
      status: z.enum(['Scheduled', 'Done', 'Follow-up', 'Declined']).optional(), date: Day.optional(), time: Time.nullable().optional(),
      title: z.string().trim().min(3).max(120).optional(), location: z.string().trim().max(120).optional(), reply: z.string().trim().max(300).optional(),
    }), req.body);
    const [it] = await db.select().from(siteItems).where(and(eq(siteItems.id, id), eq(siteItems.associationId, aid)));
    if (!it) throw notFound('That visit item');
    const visit = b.date ? await ensureVisit(aid, b.date) : it.visitId ? (await db.select().from(siteVisits).where(eq(siteVisits.id, it.visitId)))[0] : undefined;
    const visitId = visit?.id ?? null;
    const onVisit = b.status === 'Scheduled' || b.status === 'Done' || b.status === 'Follow-up';
    if (onVisit && !visitId) throw badRequest('date_required', 'Choose the day of the visit.');
    // nothing new goes on a cancelled visit; taking an item off it (declining) is still fine
    if (visit?.status === 'Cancelled' && (b.date || onVisit)) throw cancelled();
    const [u] = await db.update(siteItems).set({
      visitId, ...(b.status ? { status: b.status as SiteItemStatus } : {}), ...(b.time !== undefined ? { time: b.time } : {}),
      ...(b.title ? { title: b.title } : {}), ...(b.location !== undefined ? { location: b.location } : {}), ...(b.reply !== undefined ? { reply: b.reply } : {}),
    }).where(eq(siteItems.id, id)).returning();
    // a complaint the manager has now put on a visit has action underway: its TAT ladder stops (lib/tat.ts)
    if (onVisit && u!.issueId) await markActioned(db, u!.issueId);
    const [out] = await detail([u!]);
    if (b.status && b.status !== it.status) {
      await audit(db, aid, s.userId, s.name, `${b.status === 'Declined' ? 'Declined' : b.status === 'Done' ? 'Completed' : b.status === 'Follow-up' ? 'Marked for a follow-up' : 'Scheduled'} “${it.title}” on the on-site visit`);
      // undoing a mark made on the visit (back to planned) is not news for the resident
      const undo = b.status === 'Scheduled' && (it.status === 'Done' || it.status === 'Follow-up');
      if (it.requestedBy && !undo) {
        const title = b.status === 'Declined' ? 'Your visit request was declined'
          : b.status === 'Done' ? 'The property manager looked at your request'
          : b.status === 'Follow-up' ? 'The property manager looked at your request and will follow up'
          : `Your request is on the property manager’s visit${out!.date ? ' on ' + out!.date : ''}${u!.time ? ' at ' + u!.time : ''}`;
        await notify(db, [it.requestedBy], { kind: 'issues', title, body: clip((u!.reply || it.title), 140), href: '/visits' });
      }
    }
    return out;
  });

  app.delete('/admin/:aid/site-visits/items/:id', async (req, reply) => {
    const { aid, s } = await writer(req);
    const { id } = parse(AidId, req.params);
    const [gone] = await db.delete(siteItems).where(and(eq(siteItems.id, id), eq(siteItems.associationId, aid))).returning();
    if (!gone) throw notFound('That visit item');
    await audit(db, aid, s.userId, s.name, `Removed “${gone.title}” from the on-site visits`);
    return reply.status(204).send();
  });

  /* =============== numbers for the dashboard =============== */
  /**
   * Resolution time, resident satisfaction and vendor workload — all from what is already stored.
   * A request's resolution time runs from when it was raised to its latest "Resolved" step, for requests that are resolved or closed.
   * "Pending vendor" is a request assigned to a vendor who hasn't started; there is no separate status for it.
   */
  app.get('/admin/:aid/stats/operations', async req => {
    const { aid } = await staff(req);
    const q = async <T>(query: ReturnType<typeof sql>) => ((await db.execute(query)) as unknown as { rows: T[] }).rows;
    const resolved = sql`(select i.id, i.vendor_id, i.created_at, max(e.created_at) as resolved_at from issues i join issue_events e on e.issue_id = i.id and e.status = 'Resolved'
                          where i.association_id = ${aid} and i.status in ('Resolved','Closed') group by i.id)`;
    const [speed] = await q<{ now: number | null; prev: number | null; n: number }>(sql`
      select avg(extract(epoch from r.resolved_at - r.created_at) / 3600) filter (where r.resolved_at > now() - interval '30 days')::float as now,
             avg(extract(epoch from r.resolved_at - r.created_at) / 3600) filter (where r.resolved_at > now() - interval '60 days' and r.resolved_at <= now() - interval '30 days')::float as prev,
             count(*) filter (where r.resolved_at > now() - interval '30 days')::int as n
      from ${resolved} r`);
    const ratings = await db.select({ rating: issues.rating, n: sql<number>`count(*)::int` }).from(issues)
      .where(and(eq(issues.associationId, aid), sql`${issues.rating} between 1 and 5`)).groupBy(issues.rating);
    const total = ratings.reduce((a, r) => a + r.n, 0);
    const dist = [5, 4, 3, 2, 1].map(star => ({ star, n: ratings.find(r => r.rating === star)?.n ?? 0 }));
    const [b] = await q<{ open: number; progress: number; vendor: number; resolved: number }>(sql`
      select count(*) filter (where status in ('Submitted','Acknowledged','On Hold'))::int as open,
             count(*) filter (where status = 'In Progress')::int as progress,
             count(*) filter (where status = 'Assigned')::int as vendor,
             (select count(*) from ${resolved} r where r.resolved_at > now() - interval '30 days')::int as resolved
      from issues where association_id = ${aid}`);
    const work = await q<{ id: string; open: number; progress: number; done: number }>(sql`
      select v.id,
             (select count(*) from issues i where i.vendor_id = v.id and i.status in ('Submitted','Acknowledged','Assigned','On Hold'))::int as open,
             (select count(*) from issues i where i.vendor_id = v.id and i.status = 'In Progress')::int as progress,
             (select count(*) from ${resolved} r where r.vendor_id = v.id and r.resolved_at > now() - interval '30 days')::int as done
      from vendors v where v.association_id = ${aid}`);
    const vs = await db.select({ id: vendors.id, name: vendors.name, category: vendors.category, active: vendors.active }).from(vendors).where(eq(vendors.associationId, aid));
    const vendorRows = vs.map(v => { const w = work.find(x => x.id === v.id); return { id: v.id, name: v.name, category: v.category, open: w?.open ?? 0, inProgress: w?.progress ?? 0, completed: w?.done ?? 0 }; })
      .filter(v => v.open + v.inProgress + v.completed > 0 || vs.find(x => x.id === v.id)!.active)
      .sort((a, b) => b.open + b.inProgress - (a.open + a.inProgress) || b.completed - a.completed || a.name.localeCompare(b.name));
    const round = (n: number | null | undefined) => (n == null ? null : Math.round(n * 10) / 10);

    // the last 7 IST days, oldest first: requests raised that day, and requests given a "Resolved" step that day (as the web console's trend counts them)
    const day = (col: string) => sql.raw(`(${col} at time zone 'Asia/Kolkata')::date`);
    const today = sql`(now() at time zone 'Asia/Kolkata')::date`;
    const timeline = await q<{ date: string; created: number; resolved: number }>(sql`
      with days as (select generate_series(${today} - 6, ${today}, interval '1 day')::date as d)
      select to_char(days.d, 'YYYY-MM-DD') as date,
             (select count(*) from issues i where i.association_id = ${aid} and ${day('i.created_at')} = days.d)::int as created,
             (select count(distinct e.issue_id) from issue_events e join issues i on i.id = e.issue_id
               where i.association_id = ${aid} and e.status = 'Resolved' and ${day('e.created_at')} = days.d)::int as resolved
      from days order by days.d`);
    const [week] = await q<{ total: number; created: number; createdPrev: number }>(sql`
      select count(*)::int as total,
             count(*) filter (where ${day('created_at')} > ${today} - 7)::int as created,
             count(*) filter (where ${day('created_at')} > ${today} - 14 and ${day('created_at')} <= ${today} - 7)::int as "createdPrev"
      from issues where association_id = ${aid}`);
    const categories = await db.select({ category: issues.category, n: sql<number>`count(*)::int` }).from(issues)
      .where(and(eq(issues.associationId, aid), sql`${issues.createdAt} > now() - interval '30 days'`))
      .groupBy(issues.category).orderBy(sql`count(*) desc`, issues.category).limit(5);
    return {
      /** every request on file, and how many were raised in the last 7 days against the 7 before */
      totals: { all: week?.total ?? 0, week: week?.created ?? 0, prevWeek: week?.createdPrev ?? 0 },
      timeline,
      /** the most-raised categories over the last 30 days */
      categories,
      resolution: { hours: round(speed?.now), prevHours: round(speed?.prev), resolved: speed?.n ?? 0 },
      satisfaction: { avg: total ? round(ratings.reduce((a, r) => a + (r.rating ?? 0) * r.n, 0) / total) : null, count: total, dist },
      buckets: { open: b?.open ?? 0, inProgress: b?.progress ?? 0, pendingVendor: b?.vendor ?? 0, resolved: b?.resolved ?? 0 },
      vendors: vendorRows,
    };
  });

  /* =============== my notes: a staff member's own to-do list for one society =============== */
  const NoteIn = z.object({
    text: z.string().trim().min(1).max(300),
    due: Day.nullable().optional(), priority: z.enum(['Low', 'Normal', 'High']).optional(), issueRef: Ref.nullable().optional(),
  });
  const noteOut = (n: typeof staffNotes.$inferSelect) => ({ id: n.id, text: n.text, done: n.done, due: n.due, priority: n.priority, issueRef: n.issueRef, createdAt: n.createdAt });
  app.get('/admin/:aid/my-notes', async req => {
    const { aid, s } = await staff(req);
    // open first; then by when they are due (undated last), then newest
    return (await db.select().from(staffNotes).where(and(eq(staffNotes.associationId, aid), eq(staffNotes.userId, s.userId)))
      .orderBy(asc(staffNotes.done), sql`${staffNotes.due} asc nulls last`, desc(staffNotes.createdAt)).limit(100)).map(noteOut);
  });
  app.post('/admin/:aid/my-notes', async (req, reply) => {
    const { aid, s } = await staff(req);
    const b = parse(NoteIn, req.body);
    const [n] = await db.insert(staffNotes).values({ associationId: aid, userId: s.userId, text: b.text, due: b.due ?? null, priority: b.priority ?? 'Normal', issueRef: b.issueRef?.toUpperCase() ?? null }).returning();
    return reply.status(201).send(noteOut(n!));
  });
  app.put('/admin/:aid/my-notes/:id', async req => {
    const { aid, s } = await staff(req);
    const { id } = parse(AidId, req.params);
    const b = parse(NoteIn.partial().extend({ done: z.boolean().optional() }), req.body);
    const [n] = await db.update(staffNotes).set({
      ...(b.text ? { text: b.text } : {}), ...(b.done !== undefined ? { done: b.done } : {}), ...(b.due !== undefined ? { due: b.due } : {}),
      ...(b.priority ? { priority: b.priority } : {}), ...(b.issueRef !== undefined ? { issueRef: b.issueRef?.toUpperCase() ?? null } : {}),
    }).where(and(eq(staffNotes.id, id), eq(staffNotes.associationId, aid), eq(staffNotes.userId, s.userId))).returning();
    if (!n) throw notFound('That note');
    return noteOut(n);
  });
  app.delete('/admin/:aid/my-notes/:id', async (req, reply) => {
    const { aid, s } = await staff(req);
    const { id } = parse(AidId, req.params);
    const [gone] = await db.delete(staffNotes).where(and(eq(staffNotes.id, id), eq(staffNotes.associationId, aid), eq(staffNotes.userId, s.userId))).returning();
    if (!gone) throw notFound('That note');
    return reply.status(204).send();
  });
};

