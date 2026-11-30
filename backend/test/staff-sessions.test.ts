import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { staffSessions } from '../src/db/schema.js';
import { DEMO } from '../src/db/seed.js';
import { testApp } from './helpers.js';

// QA S-01: the consoles keep no token in browser storage — an HttpOnly cookie session, ended by the server
let t: Awaited<ReturnType<typeof testApp>>;
beforeAll(async () => { t = await testApp(); });
afterAll(async () => { await t.close(); });

type Res = Awaited<ReturnType<typeof t.app.inject>>;
const setCookie = (r: Res) => { const h = r.headers['set-cookie']; return (Array.isArray(h) ? h[0] : h) ?? ''; };
const cookieOf = (r: Res) => setCookie(r).split(';')[0]!;
const login = (scope: string, email: string, password: string, headers: Record<string, string> = {}) =>
  t.app.inject({ method: 'POST', url: '/v1/auth/staff/login', headers: { 'x-trinize-console': scope, ...headers }, payload: { email, password } });
const refresh = (scope: string, cookie?: string, headers: Record<string, string> = {}) =>
  t.app.inject({ method: 'POST', url: '/v1/auth/refresh', headers: { 'x-trinize-console': scope, ...(cookie ? { cookie } : {}), ...headers } });
const get = (url: string, token: string) => t.app.inject({ method: 'GET', url, headers: { authorization: 'Bearer ' + token } });
const adminIn = () => login('admin', DEMO.adminEmail, DEMO.adminPassword);
const ago = (min: number) => new Date(Date.now() - min * 60_000);

describe('console sign-in sessions', () => {
  it('signs in with an HttpOnly cookie and puts no refresh token in the body', async () => {
    const r = await adminIn();
    expect(r.statusCode).toBe(200);
    const body = r.json();
    expect(body.accessToken).toBeTruthy();
    expect(body.refreshToken).toBeUndefined();
    expect(body.idleMinutes).toBe(30);
    expect(setCookie(r)).toMatch(/^trz_admin=[\w-]{20,}; Path=\/v1\/auth; HttpOnly; SameSite=Strict/);
    expect((await get(`/v1/admin/${t.associationId}/issues`, body.accessToken)).statusCode).toBe(200);
  });

  it('restores the session from the cookie, rotating its token, and tolerates two tabs refreshing at once', async () => {
    const first = cookieOf(await adminIn());
    const r = await refresh('admin', first);
    expect(r.statusCode).toBe(200);
    expect(r.json().user.email).toBe(DEMO.adminEmail);
    const second = cookieOf(r);
    expect(second).not.toBe(first);
    // another tab still sent the old token a moment later: let through, cookie left as the first tab set it
    const raced = await refresh('admin', first);
    expect(raced.statusCode).toBe(200);
    expect(setCookie(raced)).toBe('');
    expect((await refresh('admin', second)).statusCode).toBe(200);
  });

  it('ends the session when a replaced token turns up again later (a copied cookie)', async () => {
    const first = cookieOf(await adminIn());
    const second = cookieOf(await refresh('admin', first));
    await t.db.update(staffSessions).set({ rotatedAt: ago(5) }).where(eq(staffSessions.prevHash, (await import('../src/lib/crypto.js')).sha256(decodeURIComponent(first.split('=')[1]!))));
    const reused = await refresh('admin', first);
    expect(reused.statusCode).toBe(401);
    expect(reused.json().error.code).toBe('session_reused');
    expect(setCookie(reused)).toContain('Max-Age=0');
    // and the real holder is signed out too
    expect((await refresh('admin', second)).statusCode).toBe(401);
  });

  it('signs out on the server: the cookie is cleared and the access token stops working at once', async () => {
    const r = await adminIn();
    const cookie = cookieOf(r), access = r.json().accessToken as string;
    const out = await t.app.inject({ method: 'POST', url: '/v1/auth/logout', headers: { 'x-trinize-console': 'admin', cookie } });
    expect(out.statusCode).toBe(204);
    expect(setCookie(out)).toMatch(/^trz_admin=; Path=\/v1\/auth; HttpOnly; SameSite=Strict; Max-Age=0/);
    expect((await get(`/v1/admin/${t.associationId}/issues`, access)).json().error.code).toBe('session_ended');
    expect((await refresh('admin', cookie)).statusCode).toBe(401);
    // signing out with no cookie at all still answers, and still clears it
    const again = await t.app.inject({ method: 'POST', url: '/v1/auth/logout', headers: { 'x-trinize-console': 'admin' } });
    expect(again.statusCode).toBe(204);
    expect(setCookie(again)).toContain('Max-Age=0');
  });

  it('ends a session after 30 minutes without activity, and 12 hours after sign-in', async () => {
    const idle = cookieOf(await adminIn());
    await t.db.update(staffSessions).set({ lastUsedAt: ago(31) }).where(eq(staffSessions.scope, 'admin'));
    const r = await refresh('admin', idle);
    expect(r.statusCode).toBe(401);
    expect(r.json().error.code).toBe('session_idle');

    const old = cookieOf(await adminIn());
    await t.db.update(staffSessions).set({ expiresAt: ago(1) }).where(eq(staffSessions.scope, 'admin'));
    expect((await refresh('admin', old)).json().error.code).toBe('session_expired');
  });

  it('keeps the two consoles apart', async () => {
    // a society admin account gets no Operator console session at all
    const wrong = await login('ops', DEMO.adminEmail, DEMO.adminPassword);
    expect(wrong.statusCode).toBe(403);
    expect(wrong.json().error.code).toBe('wrong_console');
    expect(setCookie(wrong)).toBe('');
    // an admin-console token can't reach the operator's routes
    const admin = (await adminIn()).json().accessToken as string;
    expect((await get('/v1/ops/plans', admin)).json().error.code).toBe('wrong_console');
    // an operator-console token works there, but can't wander into the resident side
    const ops = await login('ops', DEMO.operatorEmail, DEMO.operatorPassword);
    expect(setCookie(ops)).toMatch(/^trz_ops=/);
    expect((await get('/v1/ops/plans', ops.json().accessToken)).statusCode).toBe(200);
    expect((await get('/v1/issues', ops.json().accessToken)).json().error.code).toBe('wrong_console');
    // and one console's cookie name means nothing to the other
    expect((await refresh('admin', cookieOf(ops).replace('trz_ops', 'trz_admin'))).statusCode).toBe(401);
  });

  it('refuses cookie requests from another site, and says plainly when there is no session', async () => {
    expect((await login('admin', DEMO.adminEmail, DEMO.adminPassword, { origin: 'https://evil.example' })).statusCode).toBe(403);
    expect((await refresh('admin', undefined)).json().error.code).toBe('no_session');
    const cookie = cookieOf(await adminIn());
    expect((await refresh('admin', cookie, { origin: 'https://evil.example' })).statusCode).toBe(403);
  });

  it('leaves the phone app’s sign-in exactly as it was', async () => {
    const s = await t.signIn();
    const r = await t.call('POST', '/v1/auth/refresh', { body: { refreshToken: s.refreshToken } });
    expect(r.status).toBe(200);
    expect(r.body.refreshToken).toBeTruthy();
    // a phone token carries no console: the manager's app keeps using /v1/admin
    expect((await t.call('GET', '/v1/me', { token: r.body.accessToken })).status).toBe(200);
  });

});

describe('changing the password', () => {
  // a fresh server: the tests above have used up this minute's sign-in allowance (10 a minute)
  beforeAll(async () => { await t.close(); t = await testApp(); });
  it('ends every other sign-in when the password changes', async () => {
    const a = await adminIn(), b = await adminIn();
    const legacy = await t.staffIn(); // a session from the old console, tokens in the body
    const changed = await t.call('POST', '/v1/auth/staff/password', { token: a.json().accessToken, body: { current: DEMO.adminPassword, next: 'Lakeside@2027-new' } });
    expect(changed.status).toBe(200);
    expect((await refresh('admin', cookieOf(b))).statusCode).toBe(401); // the other tab or browser
    expect((await refresh('admin', cookieOf(a))).statusCode).toBe(200); // the one that changed it
    expect((await t.call('POST', '/v1/auth/refresh', { body: { refreshToken: (legacy as unknown as { refreshToken: string }).refreshToken } })).status).toBe(401);
  });
});

describe('two-step sign-in in a console', () => {
  it('asks for the authenticator code first, then starts the cookie session — in the console it began in', async () => {
    const app = await testApp();
    const { newSecret, codeAt } = await import('../src/lib/totp.js');
    const { users } = await import('../src/db/schema.js');
    const secret = newSecret();
    await app.db.update(users).set({ totpSecret: secret, totpEnabled: true }).where(eq(users.email, DEMO.adminEmail));
    const first = await app.app.inject({ method: 'POST', url: '/v1/auth/staff/login', headers: { 'x-trinize-console': 'admin' }, payload: { email: DEMO.adminEmail, password: DEMO.adminPassword } });
    expect(first.json().mfaRequired).toBe(true);
    expect(setCookie(first)).toBe(''); // no session until the code is right
    const mfaToken = first.json().mfaToken as string;
    const finish = (code: string, headers: Record<string, string>) => app.app.inject({ method: 'POST', url: '/v1/auth/staff/mfa', headers, payload: { mfaToken, code } });
    expect((await finish(codeAt(secret), {})).statusCode).toBe(401); // finished outside the console it began in
    expect((await finish(codeAt(secret, Date.now() - 10 * 60_000), { 'x-trinize-console': 'admin' })).statusCode).toBe(401); // an old code
    const done = await finish(codeAt(secret), { 'x-trinize-console': 'admin' });
    expect(done.statusCode).toBe(200);
    expect(done.json().refreshToken).toBeUndefined();
    expect(setCookie(done)).toMatch(/^trz_admin=[\w-]{20,}; Path=\/v1\/auth; HttpOnly; SameSite=Strict/);
    await app.close();
  });
});

describe('once the new consoles are out (STAFF_LEGACY_TOKENS=off)', () => {
  it('only signs consoles in with the cookie', async () => {
    const off = await testApp({ env: { STAFF_LEGACY_TOKENS: 'off' } });
    const old = await off.call('POST', '/v1/auth/staff/login', { body: { email: DEMO.adminEmail, password: DEMO.adminPassword } });
    expect(old.status).toBe(400);
    expect(old.body.error.code).toBe('console_update');
    const r = await off.app.inject({ method: 'POST', url: '/v1/auth/staff/login', headers: { 'x-trinize-console': 'admin' }, payload: { email: DEMO.adminEmail, password: DEMO.adminPassword } });
    expect(r.statusCode).toBe(200);
    await off.close();
  });
});
