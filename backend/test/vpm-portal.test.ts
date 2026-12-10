import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { otpCodes } from '../src/db/schema.js';
import { DEMO } from '../src/db/seed.js';
import { testApp } from './helpers.js';

// The property managers' web portal: a manager signs in with their phone code and gets a console cookie session
let t: Awaited<ReturnType<typeof testApp>>;
const PORTAL = 'https://pm.trinize.test';
beforeAll(async () => { t = await testApp({ env: { CORS_ORIGINS: PORTAL } }); });
afterAll(async () => { await t.close(); });

type Res = Awaited<ReturnType<typeof t.app.inject>>;
const setCookie = (r: Res) => { const h = r.headers['set-cookie']; return (Array.isArray(h) ? h[0] : h) ?? ''; };
const cookieOf = (r: Res) => setCookie(r).split(';')[0]!;
const portal = (extra: Record<string, string> = {}) => ({ 'x-trinize-console': 'vpm', origin: PORTAL, ...extra });
/** ask for a code (forgetting earlier ones, so the 30-second resend wait doesn't apply), then type it in */
async function codeIn(phone: string, headers: Record<string, string> = portal()) {
  await t.db.delete(otpCodes).where(eq(otpCodes.phone, phone));
  const asked = await t.app.inject({ method: 'POST', url: '/v1/auth/otp/request', headers, payload: { phone } });
  if (asked.statusCode !== 200) return asked;
  return t.app.inject({ method: 'POST', url: '/v1/auth/otp/verify', headers, payload: { phone, code: t.sms.last(phone) } });
}
const get = (url: string, token: string) => t.app.inject({ method: 'GET', url, headers: { authorization: 'Bearer ' + token } });

describe('property manager portal sign-in', () => {
  it('signs a manager in with a cookie session and no refresh token in the body', async () => {
    const r = await codeIn(DEMO.vpmPhone);
    expect(r.statusCode).toBe(200);
    const body = r.json();
    expect(body.accessToken).toBeTruthy();
    expect(body.refreshToken).toBeUndefined();
    expect(body.user.name).toBe('Imran Qureshi');
    expect(setCookie(r)).toMatch(/^trz_vpm=[\w-]{20,}; Path=\/v1\/auth; HttpOnly; SameSite=Strict/);
    // the manager's own screens and the societies they manage
    expect((await get('/v1/vpm/me', body.accessToken)).statusCode).toBe(200);
    expect((await get(`/v1/admin/${t.associationId}/issues`, body.accessToken)).statusCode).toBe(200);
    expect((await get('/v1/notifications', body.accessToken)).statusCode).toBe(200);
  });

  it('keeps the portal token to the manager’s screens', async () => {
    const { accessToken } = (await codeIn(DEMO.vpmPhone)).json();
    for (const url of ['/v1/ops/associations', '/v1/resident/home', '/v1/me']) {
      const r = await get(url, accessToken);
      expect(r.statusCode, url).toBe(403);
      expect(r.json().error.code).toBe('wrong_console');
    }
  });

  it('restores the session from the cookie, and signs out', async () => {
    const cookie = cookieOf(await codeIn(DEMO.vpmPhone));
    const r = await t.app.inject({ method: 'POST', url: '/v1/auth/refresh', headers: portal({ cookie }) });
    expect(r.statusCode).toBe(200);
    expect(r.json().accessToken).toBeTruthy();
    expect(r.json().roles.some((x: { role: string }) => x.role === 'vpm')).toBe(true);
    const next = cookieOf(r);
    expect(next).not.toBe(cookie);
    const out = await t.app.inject({ method: 'POST', url: '/v1/auth/logout', headers: portal({ cookie: next }) });
    expect(out.statusCode).toBe(204);
    expect((await t.app.inject({ method: 'POST', url: '/v1/auth/refresh', headers: portal({ cookie: next }) })).statusCode).toBe(401);
  });

  it('sends no code to a resident’s number from the portal', async () => {
    const before = t.sms.sent?.length;
    const r = await codeIn(DEMO.residentPhone);
    expect(r.statusCode).toBe(403);
    expect(r.json().error.message).toMatch(/property manager/);
    if (before !== undefined) expect(t.sms.sent.length).toBe(before);
  });

  it('refuses a portal sign-in from a site that isn’t a listed console', async () => {
    const r = await codeIn(DEMO.vpmPhone, portal({ origin: 'https://evil.example' }));
    expect(r.statusCode).toBe(403);
  });

  it('leaves the phone app’s sign-in as it was', async () => {
    const r = await codeIn(DEMO.vpmPhone, {});
    expect(r.statusCode).toBe(200);
    expect(r.json().refreshToken).toBeTruthy();
    expect(setCookie(r)).toBe('');
  });

  it('only the manager portal signs in with a phone code', async () => {
    const r = await codeIn(DEMO.vpmPhone, { 'x-trinize-console': 'admin', origin: PORTAL });
    expect(r.statusCode).toBe(400);
  });
});
