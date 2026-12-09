import { and, eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import type { Pusher } from '../src/lib/push.js';
import { loadConfig } from '../src/config.js';
import { openDb } from '../src/db/client.js';
import { staffRoles } from '../src/db/schema.js';
import { DEMO, seed } from '../src/db/seed.js';
import type { Ai } from '../src/lib/ai.js';
import { MemoryMessenger } from '../src/lib/messenger.js';
import { MemorySms } from '../src/lib/sms.js';
import { useStorage, type Storage } from '../src/lib/storage.js';
import type { Config } from '../src/config.js';

/** A fresh API on an in-memory Postgres, migrated and seeded with the demo society. */
export async function testApp(opts: { ai?: Ai; env?: Record<string, string>; pusher?: Pusher; storage?: (config: Config) => Storage } = {}) {
  const config = loadConfig({ NODE_ENV: 'test', JWT_SECRET: 'test-secret-test-secret-test-secret-123', SMS_PROVIDER: 'memory', PAYMENTS: 'mock', UPLOAD_DIR: 'uploads-test', PUBLIC_URL: 'http://api.test', STAFF_2FA_ROLES: '', ...opts.env });
  const h = await openDb('pglite', { migrate: true });
  const seeded = await seed(h.db);
  const { associationId } = seeded;
  const sms = new MemorySms();
  const messenger = new MemoryMessenger();
  if (opts.storage) useStorage(config, opts.storage(config));
  const app = await buildApp({ config, db: h.db, sms, ai: opts.ai, messenger, pusher: opts.pusher });

  const call = async (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, opts: { token?: string; body?: unknown } = {}) => {
    const res = await app.inject({ method, url, headers: opts.token ? { authorization: 'Bearer ' + opts.token } : {}, payload: opts.body as never });
    return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
  };

  /** the full OTP sign-in, returning the session — once per number, since codes can't be re-sent within 30 s */
  const sessions = new Map<string, { accessToken: string; refreshToken: string }>();
  const signIn = async (phone = DEMO.residentPhone) => {
    const known = sessions.get(phone);
    if (known) return known;
    const s = await freshSignIn(phone);
    sessions.set(phone, s);
    return s;
  };
  const freshSignIn = async (phone: string) => {
    const r1 = await call('POST', '/v1/auth/otp/request', { body: { phone } });
    if (r1.status !== 200) throw new Error('otp request ' + JSON.stringify(r1.body));
    const r2 = await call('POST', '/v1/auth/otp/verify', { body: { phone, code: sms.last(phone) } });
    if (r2.status !== 200) throw new Error('otp verify ' + JSON.stringify(r2.body));
    return r2.body as { accessToken: string; refreshToken: string };
  };

  const staffIn = async (email = DEMO.adminEmail, password = DEMO.adminPassword) =>
    (await call('POST', '/v1/auth/staff/login', { body: { email, password } })).body as { accessToken: string };

  /** the society contact answers the latest confirmation email: opens the link, then presses Confirm (or Decline) */
  const confirmLast = async (yes = true) => {
    const mail = [...messenger.sent].reverse().find(m => m.body.includes('/v1/confirm/'));
    if (!mail) throw new Error('no confirmation email was sent');
    const token = /\/v1\/confirm\/([A-Za-z0-9_-]+)/.exec(mail.body)![1]!;
    const page = await app.inject({ method: 'GET', url: `/v1/confirm/${token}` });
    const res = await app.inject({ method: 'POST', url: `/v1/confirm/${token}/${yes ? 'yes' : 'no'}`, headers: { 'content-type': 'application/x-www-form-urlencoded' }, payload: '' });
    return { status: res.statusCode, html: res.body, page: page.body, token, to: mail.to };
  };

  return { app, db: h.db, sms, messenger, call, signIn, staffIn, confirmLast, ...seeded, close: async () => { await app.close(); await h.close(); } };
}

/**
 * Take the property manager off the demo society, as for a society that has none: its residents' posts then go up at once
 * (only borderline ones wait for a moderator). Returns a function that puts them back.
 */
export async function withoutManager(t: { db: Awaited<ReturnType<typeof testApp>>['db']; associationId: string }) {
  const gone = await t.db.delete(staffRoles).where(and(eq(staffRoles.role, 'vpm'), eq(staffRoles.associationId, t.associationId))).returning();
  return async () => { if (gone.length) await t.db.insert(staffRoles).values(gone); };
}
