import { and, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import type { DB } from '../db/client.js';
import { associations, opsActivity, platformSettings, staffRoles, supportTickets, users } from '../db/schema.js';
import type { Messenger } from './messenger.js';

/*
 * The escalation matrix for society support tickets (society office → Trinize).
 *   L1 picks a ticket up; if it is still unresolved after the priority's time at L1 it moves to L2,
 *   and after the time at L2 to L3. Whoever is named at the new level is emailed, and the activity feed says so.
 * The matrix is a platform setting the operator edits (Support issues → Escalation matrix). It also sets each
 * priority's response time, so a new ticket's SLA and its escalation never disagree.
 */

export type Priority = 'High' | 'Medium' | 'Low';
export const PRIORITIES: Priority[] = ['High', 'Medium', 'Low'];
export type Matrix = {
  levels: { level: 1 | 2 | 3; name: string; userIds: string[] }[];
  /** hours: `sla` to respond (the ticket's SLA), `toL2` at L1 before moving up, `toL3` at L2 before moving up */
  hours: Record<Priority, { sla: number; toL2: number; toL3: number }>;
};

const KEY = 'escalation_matrix';
/** the starting point: time limits, but nobody named — so nothing is emailed until the operator says who */
export const DEFAULT_MATRIX: Matrix = {
  levels: [
    { level: 1, name: 'Support desk', userIds: [] },
    { level: 2, name: 'Support lead', userIds: [] },
    { level: 3, name: 'Head of operations', userIds: [] },
  ],
  hours: { High: { sla: 8, toL2: 8, toL3: 8 }, Medium: { sla: 24, toL2: 24, toL3: 24 }, Low: { sla: 72, toL2: 72, toL3: 72 } },
};

let cache: { at: number; m: Matrix } | null = null;
export async function matrixOf(db: Pick<DB, 'select'>): Promise<Matrix> {
  if (cache && Date.now() - cache.at < 30_000) return cache.m;
  const [row] = await db.select({ value: platformSettings.value }).from(platformSettings).where(eq(platformSettings.key, KEY));
  const v = (row?.value ?? {}) as Partial<Matrix>;
  const m: Matrix = {
    levels: DEFAULT_MATRIX.levels.map(d => ({ ...d, ...(v.levels?.find(l => l.level === d.level) ?? {}) })),
    hours: Object.fromEntries(PRIORITIES.map(p => [p, { ...DEFAULT_MATRIX.hours[p], ...(v.hours?.[p] ?? {}) }])) as Matrix['hours'],
  };
  cache = { at: Date.now(), m };
  return m;
}
export async function saveMatrix(db: DB, m: Matrix, by: string) {
  await db.insert(platformSettings).values({ key: KEY, value: m, updatedBy: by }).onConflictDoUpdate({ target: platformSettings.key, set: { value: m, updatedBy: by, updatedAt: new Date() } });
  cache = null;
}

const SUP = (n: number) => 'SUP-' + n;
const H = 3600_000;

/** who is named at a level, with an email to reach them — only people who are still operators */
async function peopleAt(db: DB, m: Matrix, level: number) {
  const ids = m.levels.find(l => l.level === level)?.userIds ?? [];
  if (!ids.length) return [];
  return db.selectDistinct({ id: users.id, name: users.name, email: users.email }).from(users).innerJoin(staffRoles, eq(staffRoles.userId, users.id))
    .where(and(inArray(users.id, ids), eq(staffRoles.role, 'operator'), isNull(users.deletedAt)));
}

/** move one ticket up a level (claimed, so two runs never both do it) and tell the people at the new level */
async function raise(db: DB, messenger: Messenger, m: Matrix, t: typeof supportTickets.$inferSelect, why: string, by: string, now: Date) {
  if (t.level >= 3) return null;
  const to = t.level + 1;
  const [moved] = await db.update(supportTickets).set({ level: to, levelSince: now })
    .where(and(eq(supportTickets.id, t.id), eq(supportTickets.level, t.level), ne(supportTickets.status, 'Resolved'))).returning();
  if (!moved) return null;
  const [soc] = await db.select({ name: associations.name }).from(associations).where(eq(associations.id, t.associationId));
  const lvl = m.levels.find(l => l.level === to)!;
  const people = await peopleAt(db, m, to);
  let told = 0;
  for (const p of people) {
    if (!p.email) continue;
    const r = await messenger.send('email', p.email, {
      subject: `Escalated to L${to}: ${SUP(t.number)} · ${t.priority} · ${soc?.name ?? ''}`,
      body: `${SUP(t.number)} — “${t.title}” from ${soc?.name ?? 'a society'} (${t.priority} priority, raised by ${t.raisedBy}) has been escalated to you at L${to} · ${lvl.name}.\n\n${why}\n\nOpen it in the Trinize operator portal under Support issues. — Trinize`,
    }).catch(() => ({ status: 'Failed' as const }));
    if (r.status === 'Sent' || r.status === 'Delivered') told++;
  }
  await db.insert(opsActivity).values({ who: by, what: `escalated ${SUP(t.number)} to L${to} · ${lvl.name} · ${why}${people.length ? ` · emailed ${told} of ${people.length}` : ' · nobody is named at this level yet'}` });
  return moved;
}

/** Every unresolved ticket that has been at its level longer than the matrix allows moves up one level. Run every few minutes. */
export async function runEscalations(db: DB, messenger: Messenger, now = new Date()) {
  const m = await matrixOf(db);
  const open = await db.select().from(supportTickets).where(and(ne(supportTickets.status, 'Resolved'), sql`${supportTickets.level} < 3`));
  let n = 0;
  for (const t of open) {
    const h = m.hours[t.priority as Priority] ?? m.hours.Medium;
    const limit = t.level === 1 ? h.toL2 : h.toL3;
    const spent = (now.getTime() - t.levelSince.getTime()) / H;
    if (spent < limit) continue;
    if (await raise(db, messenger, m, t, `${limit}h at L${t.level} without being resolved`, 'System', now)) n++;
  }
  return n;
}

/** an operator moves a ticket up by hand */
export async function escalateNow(db: DB, messenger: Messenger, id: string, by: string, reason: string) {
  const m = await matrixOf(db);
  const [t] = await db.select().from(supportTickets).where(eq(supportTickets.id, id));
  if (!t) return undefined;
  if (t.status === 'Resolved' || t.level >= 3) return null;
  return raise(db, messenger, m, t, reason ? `“${reason}”` : 'escalated by hand', by, new Date());
}

/** when a ticket's L1 response is due, from the matrix */
export async function slaDue(db: DB, priority: Priority, from = Date.now()) {
  return new Date(from + (await matrixOf(db)).hours[priority].sla * H);
}

/** how long until the next step, for the portal: hours left at this level (negative: overdue), or null at L3 / resolved */
export function nextStepIn(m: Matrix, t: { level: number; levelSince: Date; priority: string; status: string }, now = Date.now()) {
  if (t.status === 'Resolved' || t.level >= 3) return null;
  const h = m.hours[t.priority as Priority] ?? m.hours.Medium;
  return Math.round(((t.level === 1 ? h.toL2 : h.toL3) - (now - t.levelSince.getTime()) / H) * 10) / 10;
}
