import { inArray } from 'drizzle-orm';
import type { DB } from '../db/client.js';
import { pushTokens, userSettings, type NotifKind } from '../db/schema.js';

/*
 * Push notifications to the phones people are signed in on (QA A-02), through Expo's push service, which hands
 * them to Firebase (Android) and APNs (iOS). Nothing here changes the in-app list: notify() records every
 * notification first, and a push is only a nudge to open the app.
 *
 * What the lock screen shows is deliberately plain ("Your request has an update"), never the message itself —
 * a phone on a table is read by whoever is nearby. Quiet hours (10 PM–7 AM, India time) hold back everything
 * except what is waiting on the person's answer right now (a visitor at the gate), for anyone with quiet hours on.
 *
 * PUSH=off (the default) sends nothing; PUSH=expo sends. Delivery to Android also needs the app built with a
 * Firebase project and its key added to Expo — until then Expo answers with an error, which is logged, not thrown.
 */

export type PushMessage = { to: string; title: string; body: string; data: { href: string | null; kind: NotifKind }; sound?: 'default'; channelId?: string; priority?: 'high' | 'default' };
export type Pusher = { send(messages: PushMessage[]): Promise<{ invalid: string[] }> };

let pusher: Pusher | null = null;
let root: DB | null = null;
/** set once at start-up (app.ts), with the app's own database handle: notify() is often called inside a transaction
 *  that will have ended by the time the push goes out, so the push reads tokens through this, not the caller's */
export function setPusher(p: Pusher | null, db: DB | null) { pusher = p; root = db; }

/** words for the lock screen: what kind of thing happened, never what it says */
const PLAIN: Record<NotifKind, string> = {
  announcements: 'A new notice from your society',
  events: 'An update about an event',
  polls: 'An update about a poll',
  discussions: 'New activity in discussions',
  gratitude: 'Someone thanked you',
  issues: 'Your request has an update',
  visitors: 'An update from the gate',
  messages: 'You have a new message',
  payments: 'An update about your dues',
  parking: 'Your car at the parking gate',
};

const quietNow = (now = new Date()) => {
  const h = Number(now.toLocaleString('en-GB', { hour: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' }));
  return h >= 22 || h < 7;
};

/**
 * Push one notification to these people's phones. Never throws, never blocks the caller for long: a missing
 * table (server not migrated), no phones, or Expo being down all mean "the in-app list will have to do".
 */
export async function pushTo(userIds: string[], n: { kind: NotifKind; href?: string | null; urgent?: boolean }) {
  const db = root;
  if (!pusher || !db || !userIds.length) return;
  try {
    const [tokens, prefs] = await Promise.all([
      db.select({ token: pushTokens.token, userId: pushTokens.userId }).from(pushTokens).where(inArray(pushTokens.userId, userIds)),
      db.select({ userId: userSettings.userId, notif: userSettings.notif }).from(userSettings).where(inArray(userSettings.userId, userIds)),
    ]);
    if (!tokens.length) return;
    // only what is waiting on this person's answer right now breaks through quiet hours (someone at the gate)
    const urgent = !!n.urgent;
    const hush = !urgent && quietNow()
      ? new Set(prefs.filter(p => (p.notif as { quiet?: boolean }).quiet !== false).map(p => p.userId).concat(userIds.filter(u => !prefs.some(p => p.userId === u))))
      : new Set<string>();
    const messages: PushMessage[] = tokens.filter(t => !hush.has(t.userId)).map(t => ({
      to: t.token, title: 'Trinize', body: urgent && n.kind === 'visitors' ? 'Someone is at the gate for you' : PLAIN[n.kind] ?? 'You have a new notification',
      data: { href: n.href ?? null, kind: n.kind }, channelId: 'default', ...(urgent ? { sound: 'default' as const, priority: 'high' as const } : {}),
    }));
    if (!messages.length) return;
    const { invalid } = await pusher.send(messages);
    if (invalid.length) await db.delete(pushTokens).where(inArray(pushTokens.token, invalid));
  } catch (e) {
    console.warn('[push] not sent:', e instanceof Error ? e.message : e);
  }
}

/** Expo's push service: up to 100 messages a request; tokens it no longer knows come back as DeviceNotRegistered */
export function expoPusher(accessToken = ''): Pusher {
  return {
    async send(messages) {
      const invalid: string[] = [];
      for (let i = 0; i < messages.length; i += 100) {
        const batch = messages.slice(i, i + 100);
        const res = await fetch('https://exp.host/--/api/v2/push/send', {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json', ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}) },
          body: JSON.stringify(batch),
          signal: AbortSignal.timeout(10_000),
        });
        if (!res.ok) { console.warn('[push] expo answered', res.status, (await res.text()).slice(0, 200)); continue; }
        const out = (await res.json()) as { data?: { status: 'ok' | 'error'; message?: string; details?: { error?: string } }[] };
        (out.data ?? []).forEach((r, k) => {
          if (r.status !== 'error') return;
          if (r.details?.error === 'DeviceNotRegistered') invalid.push(batch[k]!.to);
          else console.warn('[push] not delivered:', r.details?.error ?? r.message);
        });
      }
      return { invalid };
    },
  };
}

/** for tests: keeps what would have been sent */
export function memoryPusher() {
  const sent: PushMessage[] = [];
  return { sent, send: async (m: PushMessage[]) => { sent.push(...m); return { invalid: [] }; } } satisfies Pusher & { sent: PushMessage[] };
}
