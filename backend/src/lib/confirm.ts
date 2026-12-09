import { createHash, randomBytes } from 'node:crypto';
import { and, desc, eq, gt, or, sql } from 'drizzle-orm';
import type { Config } from '../config.js';
import type { DB } from '../db/client.js';
import { accountConfirmations, opsActivity } from '../db/schema.js';
import { applySubscription, onboardSociety, removeSociety, type Onboard, type SubPatch } from './accounts.js';
import { conflict, notFound } from './http.js';
import type { Messenger } from './messenger.js';

/*
 * Onboard, renew, convert, reactivate and remove happen only once the society's contact agrees by email.
 * The portal's request is checked in full, held here, and the contact is sent a link. Opening the link only
 * shows the request (mail scanners open links); the Confirm button on that page applies it, once.
 * A request lapses after 72 hours; the operator can send a fresh link or cancel it.
 */

export type Action = 'onboard' | 'renew' | 'convert' | 'reactivate' | 'remove';
export const HOLD_HOURS = 72;
const ACTIONS: Record<Action, { title: (s: string) => string; verb: string }> = {
  onboard: { title: s => `Onboard ${s} onto Trinize`, verb: 'onboard your society onto Trinize' },
  renew: { title: () => 'Renew the subscription', verb: 'renew your society’s Trinize subscription' },
  convert: { title: () => 'Convert the trial to a paid subscription', verb: 'convert your society’s Trinize trial to a paid subscription' },
  reactivate: { title: () => 'Reactivate the subscription', verb: 'reactivate your society’s Trinize subscription' },
  remove: { title: s => `Remove ${s} from Trinize`, verb: 'remove your society and all of its records from Trinize — this cannot be undone' },
};
export const actionTitle = (a: Action, society: string) => ACTIONS[a].title(society);

type Row = typeof accountConfirmations.$inferSelect;
const hash = (token: string) => createHash('sha256').update(token).digest('hex');
const linkOf = (config: Config, token: string) => `${config.PUBLIC_URL}/v1/confirm/${token}`;

/** what the portal is shown: never the token or the payload */
export function confirmationOut(r: Row, now = Date.now()) {
  return {
    id: r.id, action: r.action, title: actionTitle(r.action, r.society), associationId: r.associationId, society: r.society, summary: r.summary,
    email: r.email, contactName: r.contactName, requestedBy: r.requestedBy, delivery: r.delivery, createdAt: r.createdAt, expiresAt: r.expiresAt, decidedAt: r.decidedAt, outcome: r.outcome,
    status: r.status === 'Awaiting' && r.expiresAt.getTime() <= now ? 'Expired' : r.status,
  };
}

async function mail(db: DB, messenger: Messenger, config: Config, r: Row, token: string) {
  const until = r.expiresAt.toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' });
  const sent = await messenger.send('email', r.email, {
    subject: `Please confirm: ${actionTitle(r.action, r.society)}`,
    body: `Dear ${r.contactName || 'Sir/Madam'},\n\n${r.requestedBy} at Trinize has asked to ${ACTIONS[r.action].verb}${r.action === 'onboard' ? '' : ` (${r.society})`}:\n\n${r.summary.map(s => '• ' + s).join('\n')}\n\nNothing changes until you confirm. Open this link to confirm or decline — it works until ${until} IST:\n${linkOf(config, token)}\n\nIf you weren’t expecting this, decline it or simply ignore this email.\n\n— Trinize`,
  }).catch(() => ({ status: 'Failed' as const, detail: '' }));
  await db.update(accountConfirmations).set({ delivery: sent.status }).where(eq(accountConfirmations.id, r.id));
  return sent.status;
}

/** Hold a request and email the contact. One open request per society at a time. */
export async function hold(db: DB, messenger: Messenger, config: Config, h: {
  action: Action; associationId: string | null; society: string; payload: Record<string, unknown>; summary: string[];
  email: string; contactName: string; by: { name: string; userId: string };
}) {
  if (!h.email) throw conflict('no_contact_email', 'This society has no contact email, so nobody can confirm. Add one under Edit details first.');
  const now = new Date();
  const same = h.associationId ? eq(accountConfirmations.associationId, h.associationId) : sql`lower(${accountConfirmations.society}) = ${h.society.toLowerCase()}`;
  const [open] = await db.select().from(accountConfirmations).where(and(same, eq(accountConfirmations.status, 'Awaiting'), gt(accountConfirmations.expiresAt, now))).limit(1);
  if (open) throw conflict('awaiting_confirmation', `${open.society} is already waiting for ${open.email} to confirm “${actionTitle(open.action, open.society)}”. Cancel that request first, or wait for the answer.`);
  const token = randomBytes(32).toString('base64url');
  const [r] = await db.insert(accountConfirmations).values({
    action: h.action, associationId: h.associationId, society: h.society, payload: h.payload, summary: h.summary, email: h.email.toLowerCase(), contactName: h.contactName,
    tokenHash: hash(token), requestedBy: h.by.name, requestedById: h.by.userId, expiresAt: new Date(now.getTime() + HOLD_HOURS * 3600_000),
  }).returning();
  const delivery = await mail(db, messenger, config, r!, token);
  await db.insert(opsActivity).values({ who: h.by.name, what: `asked ${r!.email} to confirm · ${actionTitle(h.action, h.society)}${h.action === 'onboard' || h.action === 'remove' ? '' : ' · ' + h.society} · email ${delivery.toLowerCase()}` });
  return confirmationOut({ ...r!, delivery });
}

/** a fresh link (and a fresh 72 hours) for a request still waiting, or one that lapsed */
export async function resend(db: DB, messenger: Messenger, config: Config, id: string, by: string) {
  const [r] = await db.select().from(accountConfirmations).where(eq(accountConfirmations.id, id));
  if (!r) throw notFound('That request');
  if (r.status !== 'Awaiting') throw conflict('already_decided', `This request was ${r.status.toLowerCase()} — it can’t be sent again. Make a new one.`);
  const token = randomBytes(32).toString('base64url');
  const [u] = await db.update(accountConfirmations).set({ tokenHash: hash(token), expiresAt: new Date(Date.now() + HOLD_HOURS * 3600_000) }).where(eq(accountConfirmations.id, id)).returning();
  const delivery = await mail(db, messenger, config, u!, token);
  await db.insert(opsActivity).values({ who: by, what: `sent the confirmation link again to ${u!.email} · ${actionTitle(u!.action, u!.society)} · email ${delivery.toLowerCase()}` });
  return confirmationOut({ ...u!, delivery });
}

export async function cancel(db: DB, id: string, by: string) {
  const [u] = await db.update(accountConfirmations).set({ status: 'Cancelled', decidedAt: new Date(), outcome: `Cancelled by ${by}` })
    .where(and(eq(accountConfirmations.id, id), eq(accountConfirmations.status, 'Awaiting'))).returning();
  if (!u) throw conflict('already_decided', 'This request has already been answered or cancelled.');
  await db.insert(opsActivity).values({ who: by, what: `cancelled the request · ${actionTitle(u.action, u.society)}` });
  return confirmationOut(u);
}

/** the request a link points at, for its page */
export async function byToken(db: DB, token: string) {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) return null;
  const [r] = await db.select().from(accountConfirmations).where(eq(accountConfirmations.tokenHash, hash(token)));
  return r ?? null;
}

/** The contact's answer. Confirming applies the held request — once; if it can no longer be applied, it says why. */
export async function decide(db: DB, token: string, yes: boolean) {
  const r = await byToken(db, token);
  if (!r) return null;
  const now = new Date();
  if (r.status !== 'Awaiting' || r.expiresAt <= now) return confirmationOut(r);
  const who = `${r.contactName || r.email} (society contact)`;
  const [claimed] = await db.update(accountConfirmations).set({ status: yes ? 'Confirmed' : 'Declined', decidedAt: now })
    .where(and(eq(accountConfirmations.id, r.id), eq(accountConfirmations.status, 'Awaiting'))).returning();
  if (!claimed) return confirmationOut((await db.select().from(accountConfirmations).where(eq(accountConfirmations.id, r.id)))[0]!);
  if (!yes) {
    await db.update(accountConfirmations).set({ outcome: 'Declined by the society contact' }).where(eq(accountConfirmations.id, r.id));
    await db.insert(opsActivity).values({ who, what: `declined · ${actionTitle(r.action, r.society)}${r.action === 'onboard' || r.action === 'remove' ? '' : ' · ' + r.society} · asked by ${r.requestedBy}` });
    return confirmationOut({ ...claimed, outcome: 'Declined by the society contact' });
  }
  const via = ` · confirmed by ${who}`;
  let outcome = 'Done';
  let associationId = r.associationId;
  try {
    if (r.action === 'onboard') associationId = await onboardSociety(db, r.payload as unknown as Onboard, { name: r.requestedBy, userId: r.requestedById });
    else if (r.action === 'remove') { if (!r.associationId) throw new Error('The society is no longer there.'); await removeSociety(db, r.associationId, r.requestedBy, via); associationId = null; }
    else { if (!r.associationId) throw new Error('The society is no longer there.'); await applySubscription(db, r.associationId, r.payload as SubPatch, r.requestedBy, via); }
    if (r.action === 'onboard') await db.insert(opsActivity).values({ who, what: `confirmed the onboarding of ${r.society}` });
  } catch (e) {
    outcome = (e as Error).message || 'It could not be applied.';
    await db.update(accountConfirmations).set({ status: 'Failed', outcome }).where(eq(accountConfirmations.id, r.id));
    await db.insert(opsActivity).values({ who: 'System', what: `could not apply “${actionTitle(r.action, r.society)}” after ${who} confirmed · ${outcome}` });
    return confirmationOut({ ...claimed, status: 'Failed', outcome });
  }
  const [done] = await db.update(accountConfirmations).set({ outcome, associationId }).where(eq(accountConfirmations.id, r.id)).returning();
  return confirmationOut(done!);
}

/** the portal's list: everything still waiting, and the last 30 days of answers */
export async function confirmationsList(db: DB) {
  const rows = await db.select().from(accountConfirmations)
    .where(or(eq(accountConfirmations.status, 'Awaiting'), gt(accountConfirmations.createdAt, new Date(Date.now() - 30 * 864e5))))
    .orderBy(desc(accountConfirmations.createdAt)).limit(200);
  return rows.map(r => confirmationOut(r));
}
