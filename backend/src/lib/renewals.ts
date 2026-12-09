import { and, eq, gt, inArray, lte } from 'drizzle-orm';
import type { DB } from '../db/client.js';
import { associations, opsActivity, renewalNotices, staffRoles, subscriptions, users } from '../db/schema.js';
import { notify } from './community.js';
import type { Messenger } from './messenger.js';

/*
 * Renewal reminders. When a society's renewal (or trial end) is 60, 30 and 7 days away:
 *   - its property managers get a notification in the app
 *   - the Trinize team member who owns the account gets an email
 *   - the operator portal's activity feed (the bell) says so
 * Each notice goes out once per renewal date. On the first run, a society already inside a window gets only
 * the nearest notice — the wider ones it has passed are noted as skipped, not sent late.
 */

export const NOTICES = [60, 30, 7] as const;
const DAY = 864e5;
const IST = 330 * 60_000;
/** whole calendar days, India time, from now until `at` */
export const daysUntil = (at: Date, now = Date.now()) => Math.floor((at.getTime() + IST) / DAY) - Math.floor((now + IST) / DAY);
const rupees = (n: number) => '₹' + n.toLocaleString('en-IN');
const dateOf = (d: Date) => d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });

type Account = { id: string; name: string; state: string; plan: string; annual: number; renewsAt: Date; since: Date; ownerName: string | null; ownerEmail: string | null };

async function accounts(db: DB, where: ReturnType<typeof and>): Promise<Account[]> {
  return db.select({
    id: associations.id, name: associations.name, state: subscriptions.state, plan: subscriptions.plan, annual: subscriptions.annualAmount, renewsAt: subscriptions.renewsAt, since: subscriptions.since,
    ownerName: users.name, ownerEmail: users.email,
  }).from(subscriptions).innerJoin(associations, eq(associations.id, subscriptions.associationId)).leftJoin(users, eq(users.id, subscriptions.ownerId)).where(where);
}

/** tell the society's managers and its account owner; returns who was told, e.g. "manager ×2 · owner email" */
async function tell(db: DB, messenger: Messenger, a: Account, days: number, by: string): Promise<string> {
  const ends = a.state === 'Trial' ? 'trial ends' : 'renewal';
  const n = Math.abs(days), dd = `${n} day${n === 1 ? '' : 's'}`;
  const when = days < 0 ? `${dd} overdue` : days === 0 ? 'today' : `in ${dd}`;
  const told: string[] = [];
  const vpms = [...new Set((await db.select({ userId: staffRoles.userId }).from(staffRoles)
    .where(and(eq(staffRoles.associationId, a.id), eq(staffRoles.role, 'vpm')))).map(r => r.userId))];
  if (vpms.length) {
    await notify(db, vpms, {
      // "messages": its lock-screen words ("You have a new message") fit a manager; "payments" would say "your dues"
      kind: 'messages', title: `${a.name}: ${ends} ${when}`,
      // the contract's value is the Trinize team's business, not the manager's
      body: `${a.plan} plan · ${days < 0 ? 'was due' : a.state === 'Trial' ? 'trial ends' : 'renews'} on ${dateOf(a.renewsAt)}. ${days < 0 ? 'Please follow up with the committee.' : 'Check in with the committee before then.'}`,
    });
    told.push(`manager ×${vpms.length}`);
  }
  if (a.ownerEmail) {
    const out = await messenger.send('email', a.ownerEmail, {
      subject: `${a.name}: ${ends} ${when}`,
      body: `Hello ${a.ownerName?.split(' ')[0] ?? ''},\n\n${a.name}'s ${a.state === 'Trial' ? 'trial' : 'subscription'} ${days < 0 ? 'was due on' : a.state === 'Trial' ? 'ends on' : 'renews on'} ${dateOf(a.renewsAt)} (${when}).\nPlan: ${a.plan} · ${rupees(a.annual)} a year.\n\nOpen the account in the Trinize operator portal to plan the renewal conversation.\n\n— Trinize`,
    }).catch(() => ({ status: 'Failed' as const, detail: '' }));
    told.push(out.status === 'Failed' ? 'owner email failed' : 'owner email');
  }
  await db.insert(opsActivity).values({ who: by, what: `${ends} ${when} for ${a.name} — ${told.length ? 'told ' + told.join(', ') : 'no manager or account owner to tell'}` });
  return told.join(' · ') || 'nobody';
}

/** the timed sweep: sends whatever notice is due, once */
export async function remindRenewals(db: DB, messenger: Messenger, now = new Date()) {
  const due = await accounts(db, and(inArray(subscriptions.state, ['Active', 'Trial']), gt(subscriptions.renewsAt, now), lte(subscriptions.renewsAt, new Date(now.getTime() + (NOTICES[0] + 1) * DAY))));
  let sent = 0;
  for (const a of due) {
    const days = daysUntil(a.renewsAt, now.getTime());
    const crossed = NOTICES.filter(n => days <= n);
    if (!crossed.length || days < 0) continue;
    // a notice whose day had already come when the subscription began (a new 30-day trial) is not sent on creation
    const atStart = daysUntil(a.renewsAt, a.since.getTime());
    const due = crossed.filter(n => atStart > n);
    if (!due.length) {
      await db.insert(renewalNotices).values(crossed.map(threshold => ({ associationId: a.id, renewsAt: a.renewsAt, threshold, sentAt: now, sentTo: 'skipped' }))).onConflictDoNothing();
      continue;
    }
    const nearest = Math.min(...due);
    // claim it first: only the run that wrote the row sends, so two servers never send twice
    const [claimed] = await db.insert(renewalNotices).values({ associationId: a.id, renewsAt: a.renewsAt, threshold: nearest, sentAt: now })
      .onConflictDoNothing().returning({ t: renewalNotices.threshold });
    if (!claimed) continue;
    const wider = crossed.filter(n => n !== nearest);
    if (wider.length) await db.insert(renewalNotices).values(wider.map(threshold => ({ associationId: a.id, renewsAt: a.renewsAt, threshold, sentAt: now, sentTo: 'skipped' }))).onConflictDoNothing();
    const told = await tell(db, messenger, a, days, 'System');
    await db.update(renewalNotices).set({ sentTo: told }).where(and(eq(renewalNotices.associationId, a.id), eq(renewalNotices.renewsAt, a.renewsAt), eq(renewalNotices.threshold, nearest)));
    sent++;
  }
  return sent;
}

/** an operator's "notify now" from the renewal runway */
export async function remindNow(db: DB, messenger: Messenger, associationId: string, by: string, now = new Date()) {
  const [a] = await accounts(db, eq(subscriptions.associationId, associationId));
  if (!a) return null;
  const days = daysUntil(a.renewsAt, now.getTime());
  const told = await tell(db, messenger, a, days, by);
  // noted as the "by hand" notice (threshold 0) for this renewal date — the latest one is kept
  await db.insert(renewalNotices).values({ associationId: a.id, renewsAt: a.renewsAt, threshold: 0, sentAt: now, sentTo: told })
    .onConflictDoUpdate({ target: [renewalNotices.associationId, renewalNotices.renewsAt, renewalNotices.threshold], set: { sentAt: now, sentTo: told } });
  return { told, days };
}

/** reminders sent so far for each society's current renewal date */
export async function noticesFor(db: DB) {
  const rows = await db.select({ aid: renewalNotices.associationId, threshold: renewalNotices.threshold, sentAt: renewalNotices.sentAt, sentTo: renewalNotices.sentTo })
    .from(renewalNotices).innerJoin(subscriptions, and(eq(subscriptions.associationId, renewalNotices.associationId), eq(subscriptions.renewsAt, renewalNotices.renewsAt)));
  return rows.filter(r => r.sentTo !== 'skipped');
}
