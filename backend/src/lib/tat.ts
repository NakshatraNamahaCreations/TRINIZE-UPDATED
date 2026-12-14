import { and, eq, exists, inArray, isNull, lt, notExists, notInArray, or, sql } from 'drizzle-orm';
import type { DB } from '../db/client.js';
import { associations, issues, issueTat, opsActivity, platformSettings, siteItems, staffRoles, users, type IssueStatus } from '../db/schema.js';
import { audit } from './audit.js';
import { societyBoss } from './vpm.js';
import { notify } from './community.js';
import type { Messenger } from './messenger.js';

/*
 * The complaint TAT ladder: who answers for a resident's complaint that nobody has acted on yet.
 *   L1 · Property Manager — first `hours.l1` hours (3): review it, acknowledge it, start the work.
 *   L2 · Manager          — the next `hours.l2` hours (5): follow up with the property manager, make sure action is underway.
 *   L3 · COO              — from `l1 + l2` hours (8): told at once; the complaint's TAT is breached.
 * It stops climbing once action is underway: a vendor is on it, work started, it's on a visit, or it's fixed or closed.
 * L2 and L3 are Trinize people the operator names (Operator Console → Complaints TAT); the society's own property
 * manager is L1. Reaching a level emails the people named there and tells the property manager in the app.
 * Where each complaint stands is kept in `issue_tat` (db/schema25.ts); before that table's migration has run, the ladder is off.
 */

export type TatSettings = {
  /** hours at L1 before L2, and at L2 before L3 */
  hours: { l1: number; l2: number };
  levels: { level: 2 | 3; name: string; userIds: string[] }[];
};
export const L1_NAME = 'Property Manager';
export const DEFAULT_TAT: TatSettings = {
  hours: { l1: 3, l2: 5 },
  levels: [
    { level: 2, name: 'Manager', userIds: [] },
    { level: 3, name: 'Chief Operating Officer (COO)', userIds: [] },
  ],
};

/** once a complaint is in one of these, action is underway and the ladder stops */
export const ACTION_STATUSES: IssueStatus[] = ['Assigned', 'In Progress', 'On Hold', 'Resolved', 'Closed'];
const ACTION = new Set<string>(ACTION_STATUSES);
/** a visit item for the complaint in one of these puts it on a visit — the manager acted */
const ON_VISIT = ['Scheduled', 'Done', 'Follow-up'] as const;

const KEY = 'complaint_tat';
const H = 3600_000;
let cache: { at: number; s: TatSettings } | null = null;

export async function tatSettings(db: Pick<DB, 'select'>): Promise<TatSettings> {
  if (cache && Date.now() - cache.at < 30_000) return cache.s;
  const [row] = await db.select({ value: platformSettings.value }).from(platformSettings).where(eq(platformSettings.key, KEY));
  const v = (row?.value ?? {}) as Partial<TatSettings>;
  const s: TatSettings = {
    hours: { ...DEFAULT_TAT.hours, ...(v.hours ?? {}) },
    levels: DEFAULT_TAT.levels.map(d => ({ ...d, ...(v.levels?.find(l => l.level === d.level) ?? {}) })),
  };
  cache = { at: Date.now(), s };
  return s;
}
export async function saveTat(db: DB, s: TatSettings, by: string) {
  await db.insert(platformSettings).values({ key: KEY, value: s, updatedBy: by }).onConflictDoUpdate({ target: platformSettings.key, set: { value: s, updatedBy: by, updatedAt: new Date() } });
  cache = null;
}

export const levelName = (s: TatSettings, level: number) => (level <= 1 ? L1_NAME : s.levels.find(l => l.level === level)?.name ?? `Level ${level}`);
/** the level a complaint is at after `ms` without action */
export const levelAfter = (s: TatSettings, ms: number): 1 | 2 | 3 => (ms >= (s.hours.l1 + s.hours.l2) * H ? 3 : ms >= s.hours.l1 * H ? 2 : 1);

export type Tat = {
  level: 1 | 2 | 3; name: string;
  /** reached L3: not actioned within the full TAT */
  breached: boolean;
  actioned: boolean; actionAt: string | null;
  /** when it moves up next if still not actioned; null once actioned or at L3 */
  nextAt: string | null;
  hours: { l1: number; l2: number };
  /** the three levels' names, Level 1 first — the operator can rename 2 and 3 */
  names: [string, string, string];
};

/** where a complaint stands on the ladder, for the staff screens */
export function tatOf(s: TatSettings, i: { createdAt: Date; actionAt: Date | null; level: number; status: string }, onVisit = false, now = Date.now()): Tat {
  const actioned = !!i.actionAt || ACTION.has(i.status) || onVisit;
  // actioned: the level it had reached by then; waiting: the level its age puts it at — never below what was recorded
  const upTo = actioned ? (i.actionAt ? i.actionAt.getTime() : now) : now;
  const level = Math.max(i.level, actioned && !i.actionAt ? 1 : levelAfter(s, upTo - i.createdAt.getTime())) as 1 | 2 | 3;
  const nextAt = actioned || level >= 3 ? null : new Date(i.createdAt.getTime() + (level === 1 ? s.hours.l1 : s.hours.l1 + s.hours.l2) * H).toISOString();
  return { level, name: levelName(s, level), breached: level >= 3, actioned, actionAt: i.actionAt?.toISOString() ?? null, nextAt, hours: s.hours, names: [levelName(s, 1), levelName(s, 2), levelName(s, 3)] };
}

/**
 * Action is underway on this complaint (the first time counts) — its ladder stops. Call it with the database, not inside a
 * transaction: before the migration the table is missing, and a failed statement would sink the transaction.
 */
export async function markActioned(db: DB, issueId: string, at = new Date()) {
  try {
    await db.insert(issueTat).values({ issueId, actionAt: at })
      .onConflictDoUpdate({ target: issueTat.issueId, set: { actionAt: sql`coalesce(${issueTat.actionAt}, excluded.action_at)` } });
  } catch { /* not migrated yet: the ladder is off */ }
}

/** where one complaint stands on the ladder, for its staff screen — undefined before the migration (the ladder is off) */
export async function tatFor(db: Pick<DB, 'select'>, i: { id: string; createdAt: Date; status: string }) {
  let row: { actionAt: Date | null; level: number } | undefined;
  try { [row] = await db.select({ actionAt: issueTat.actionAt, level: issueTat.level }).from(issueTat).where(eq(issueTat.issueId, i.id)); }
  catch { return undefined; }
  const actionAt = row?.actionAt ?? null;
  return tatOf(await tatSettings(db), { createdAt: i.createdAt, actionAt, level: row?.level ?? 1, status: i.status }, !actionAt && await isOnVisit(db, i.id));
}

/** Trinize people named at a level, with an email to reach them — only people who are still operators */
async function peopleAt(db: DB, s: TatSettings, level: number) {
  const ids = s.levels.find(l => l.level === level)?.userIds ?? [];
  if (!ids.length) return [];
  return db.selectDistinct({ id: users.id, name: users.name, email: users.email }).from(users).innerJoin(staffRoles, eq(staffRoles.userId, users.id))
    .where(and(inArray(users.id, ids), eq(staffRoles.role, 'operator'), isNull(users.deletedAt)));
}

/** (correlated) the complaint has a visit item — put on a visit by the manager, or already seen to there */
const onVisitSub = (db: Pick<DB, 'select'>) => db.select({ one: sql`1` }).from(siteItems).where(and(eq(siteItems.issueId, issues.id), inArray(siteItems.status, [...ON_VISIT])));
/** is this one complaint on a visit — for one complaint's screen */
export async function isOnVisit(db: Pick<DB, 'select'>, issueId: string) {
  try { return !!(await db.select({ one: sql`1` }).from(siteItems).where(and(eq(siteItems.issueId, issueId), inArray(siteItems.status, [...ON_VISIT]))).limit(1)).length; }
  catch { return false; /* visits not migrated yet */ }
}

/**
 * Move every complaint nobody has acted on up the ladder when its time at a level runs out. Run every few minutes.
 * Also the safety net: a complaint that is already actioned (by any path) is marked so, and never climbs.
 * Throws before the migration has run (the caller logs it).
 */
export async function climbComplaints(db: DB, messenger: Messenger, now = new Date()) {
  const s = await tatSettings(db);
  // anything actioned that wasn't marked (a path that didn't say so): marked now, before it could climb
  const unmarked = await db.select({ id: issues.id }).from(issues).leftJoin(issueTat, eq(issueTat.issueId, issues.id))
    .where(and(isNull(issueTat.actionAt), or(inArray(issues.status, ACTION_STATUSES), exists(onVisitSub(db)))));
  for (const u of unmarked) await markActioned(db, u.id, now);

  const waiting = await db.select({
    id: issues.id, number: issues.number, title: issues.title, priority: issues.priority, associationId: issues.associationId, createdAt: issues.createdAt,
    tracked: issueTat.issueId, level: issueTat.level, society: associations.name,
  }).from(issues).innerJoin(associations, eq(associations.id, issues.associationId)).leftJoin(issueTat, eq(issueTat.issueId, issues.id))
    .where(and(isNull(issueTat.actionAt), sql`coalesce(${issueTat.level}, 1) < 3`, lt(issues.createdAt, new Date(now.getTime() - s.hours.l1 * H)),
      notInArray(issues.status, ACTION_STATUSES), notExists(onVisitSub(db))));
  let moved = 0;
  for (const i of waiting) {
    const was = i.level ?? 1;
    const to = levelAfter(s, now.getTime() - i.createdAt.getTime());
    if (to <= was) continue;
    // claimed: two runs never both move it, and an action that landed meanwhile wins
    const claimed = i.tracked
      ? await db.update(issueTat).set({ level: to, levelAt: now }).where(and(eq(issueTat.issueId, i.id), eq(issueTat.level, was), isNull(issueTat.actionAt))).returning({ id: issueTat.issueId })
      : await db.insert(issueTat).values({ issueId: i.id, level: to, levelAt: now }).onConflictDoNothing().returning({ id: issueTat.issueId });
    if (!claimed.length) continue;
    moved++;
    const ref = 'ISS-' + i.number, name = levelName(s, to);
    const hours = to === 3 ? s.hours.l1 + s.hours.l2 : s.hours.l1;
    const why = `not actioned within ${hours} hours`;
    // the society's property manager hears it in the app — it is still theirs to act on
    const pms = (await db.select({ id: staffRoles.userId }).from(staffRoles).where(and(eq(staffRoles.associationId, i.associationId), eq(staffRoles.role, 'vpm')))).map(r => r.id);
    if (pms.length) await notify(db, pms, { kind: 'issues', title: `${ref} escalated to Level ${to} · ${name}${to === 3 ? ' — SLA breached' : ''}`, body: `${i.title} — ${why}`, href: '/issues/' + ref, urgent: to === 3 });
    // the people named at the new level are emailed — at Level 2, the property manager's own manager when one is named
    const boss = to === 2 ? await societyBoss(db, i.associationId) : null;
    const people = boss ? [boss] : await peopleAt(db, s, to);
    let told = 0;
    for (const p of people) {
      if (!p.email) continue;
      const r = await messenger.send('email', p.email, {
        subject: `${to === 3 ? 'SLA breached' : 'Escalated'} · Level ${to}: ${ref} · ${i.society}`,
        body: `${ref} — “${i.title}” at ${i.society} (${i.priority} priority) has had no action for ${hours} hours, so it is escalated to you at Level ${to} · ${name}.\n\n` +
          (to === 2 ? `Please follow up with the property manager, check the complaint's status and make sure action is underway. If nothing happens in the next ${s.hours.l2} hours it goes to Level 3.` : 'The complaint has passed its full turnaround time (TAT) without action, so its SLA is breached and it needs management intervention.') +
          '\n\n— Trinize',
      }).catch(() => ({ status: 'Failed' as const }));
      if (r.status === 'Sent' || r.status === 'Delivered') told++;
    }
    await audit(db, i.associationId, null, 'System (TAT)', `${ref} escalated to Level ${to} · ${name} — ${why}`);
    await db.insert(opsActivity).values({ who: 'System (TAT)', what: `${ref} at ${i.society} escalated to L${to} · ${name} — ${why}${people.length ? ` · emailed ${told} of ${people.length}` : ' · nobody is named at this level yet'}` });
  }
  return moved;
}

/** the complaints on the ladder right now (not actioned, at L2 or L3), across every society — for the Operator Console; [] before the migration */
export async function escalatedNow(db: DB) {
  const s = await tatSettings(db);
  let rows;
  try {
    rows = await db.select({ number: issues.number, title: issues.title, priority: issues.priority, status: issues.status, createdAt: issues.createdAt, level: issueTat.level, levelAt: issueTat.levelAt, associationId: issues.associationId, society: associations.name })
      .from(issues).innerJoin(issueTat, eq(issueTat.issueId, issues.id)).innerJoin(associations, eq(associations.id, issues.associationId))
      .where(and(isNull(issueTat.actionAt), sql`${issueTat.level} >= 2`, notInArray(issues.status, ACTION_STATUSES), notExists(onVisitSub(db))))
      .orderBy(sql`${issueTat.level} desc`, issues.createdAt);
  } catch { return []; }
  return rows.map(r => ({
    ref: 'ISS-' + r.number, title: r.title, priority: r.priority, status: r.status, society: r.society, associationId: r.associationId,
    level: r.level, name: levelName(s, r.level), since: r.levelAt?.toISOString() ?? null, raisedAt: r.createdAt.toISOString(),
  }));
}
