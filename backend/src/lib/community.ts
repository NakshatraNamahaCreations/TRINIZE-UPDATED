import { and, eq, inArray, sql } from 'drizzle-orm';
import type { DB } from '../db/client.js';
import { aiSettings, associations, moderationItems, notifications, standings, unitMembers, units, userSettings, type NotifKind } from '../db/schema.js';
import { forbidden } from './http.js';
import { pushTo } from './push.js';
import type { Threshold } from './safety.js';

type Writer = Pick<DB, 'insert' | 'select' | 'selectDistinct'>;

export const DEFAULT_NOTIF = { announcements: true, events: true, polls: true, discussions: false, gratitude: true, issues: true, visitors: true, messages: true, payments: true, parking: true, promos: false, quiet: true };
// promotions are opt-in: nobody gets offers they did not ask for, in line with the privacy policy (test report B19)
// `ai`: may this resident's words go to the outside AI provider (OpenAI)? Off until they agree in the app — App Store
// guideline 5.1.2(i) asks for that consent before personal data reaches a third-party AI. Without it the word lists and
// the quoted-passage answers do the work, as they do when no AI is connected at all.
export const DEFAULT_PRIVACY = { showFlat: true, showPhone: false, aiHistory: true, ai: false };

/** the AI for this resident: the connected one if they have agreed to it, otherwise none (rules take over) */
export async function aiFor<T extends { enabled: boolean }>(db: Pick<DB, 'select'>, userId: string, ai: T, none: T): Promise<T> {
  if (!ai.enabled) return ai;
  const [s] = await db.select({ privacy: userSettings.privacy }).from(userSettings).where(eq(userSettings.userId, userId));
  return s?.privacy?.ai === true ? ai : none;
}

export async function thresholdOf(db: Writer, associationId: string): Promise<Threshold> {
  const [a] = await db.select({ t: associations.moderationThreshold }).from(associations).where(eq(associations.id, associationId));
  return a?.t ?? 'Standard';
}

/**
 * In-app notification, respecting the resident's own switches, then a push to their phones (lib/push.ts:
 * plain lock-screen words, quiet hours apply to push only — the in-app list always records it).
 */
export async function notify(db: Writer, userIds: string[], n: { kind: NotifKind; title: string; body: string; href?: string; urgent?: boolean }) {
  if (!userIds.length) return;
  const prefs = await db.select({ userId: userSettings.userId, notif: userSettings.notif }).from(userSettings).where(inArray(userSettings.userId, userIds));
  const off = new Set(prefs.filter(p => p.notif[n.kind] === false).map(p => p.userId));
  // "discussions" is off by default, so residents without saved settings follow the defaults
  const saved = new Set(prefs.map(p => p.userId));
  const to = userIds.filter(u => (saved.has(u) ? !off.has(u) : DEFAULT_NOTIF[n.kind]));
  if (!to.length) return;
  await db.insert(notifications).values(to.map(userId => ({ userId, kind: n.kind, title: n.title, body: n.body, href: n.href ?? null })));
  // and a nudge to their phones — after this call returns, so a caller's transaction has finished first; never awaited
  setTimeout(() => { void pushTo(to, { kind: n.kind, href: n.href, urgent: n.urgent }); }, 0);
}

/** every verified resident of a society — for announcements */
export async function residentsOf(db: Writer, associationId: string) {
  const rows = await db.selectDistinct({ userId: unitMembers.userId }).from(unitMembers).innerJoin(units, eq(units.id, unitMembers.unitId))
    .where(and(eq(units.associationId, associationId), eq(unitMembers.status, 'active')));
  return rows.map(r => r.userId);
}

/** does this society keep borderline (warned) text out of view until a moderator has looked? Abusive text is always stopped. */
export async function holdsBorderline(db: Writer, associationId: string) {
  const [s] = await db.select({ autoHold: aiSettings.autoHold }).from(aiSettings).where(eq(aiSettings.associationId, associationId));
  return (s?.autoHold ?? 'Medium & above') === 'Medium & above';
}

/** Put something in front of the moderators. Returns its MOD- number. */
export async function queueForModeration(db: Writer, o: {
  associationId: string; kind: string; authorId: string | null; text: string; category: string; severity: 'Low' | 'Medium' | 'High';
  reason: string; context: string; targetType?: 'post' | 'reply' | 'gratitude'; targetId?: string;
}) {
  const [{ next }] = (await db.select({ next: sql<number>`coalesce(max(${moderationItems.number}), 88) + 1` }).from(moderationItems)
    .where(eq(moderationItems.associationId, o.associationId))) as [{ next: number }];
  await db.insert(moderationItems).values({ ...o, number: next, targetType: o.targetType ?? null, targetId: o.targetId ?? null });
  return next;
}

/** Restricted and suspended residents can read but not post. */
export async function assertCanPost(db: Writer, userId: string, associationId: string) {
  const [s] = await db.select({ status: standings.status }).from(standings).where(and(eq(standings.userId, userId), eq(standings.associationId, associationId)));
  if (s && (s.status === 'Restricted' || s.status === 'Suspended' || s.status === 'Blocked')) throw forbidden('Posting is paused on your account. Contact your society office.');
}
