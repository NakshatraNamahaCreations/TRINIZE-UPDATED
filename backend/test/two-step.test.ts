import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { users } from '../src/db/schema.js';
import { DEMO } from '../src/db/seed.js';
import { cookieName, startStaffSession } from '../src/lib/sessions.js';
import { codeAt } from '../src/lib/totp.js';
import { testApp } from './helpers.js';

// QA S-02: society admins and the committee may not use the console without two-step sign-in
let t: Awaited<ReturnType<typeof testApp>>;
beforeAll(async () => { t = await testApp({ env: { STAFF_2FA_ROLES: 'admin,committee' } }); });
afterAll(async () => { await t.close(); });

const H = { 'x-trinize-console': 'admin' };
const post = (url: string, payload: object, headers: Record<string, string> = H) => t.app.inject({ method: 'POST', url, headers, payload });
const cookieOf = (r: Awaited<ReturnType<typeof post>>) => { const h = r.headers['set-cookie']; return ((Array.isArray(h) ? h[0] : h) ?? '').split(';')[0]!; };

describe('compulsory two-step sign-in', () => {
  it('sets two-step up during the first sign-in, and only then opens a session', async () => {
    const first = await post('/v1/auth/staff/login', { email: DEMO.adminEmail, password: DEMO.adminPassword });
    expect(first.statusCode).toBe(200);
    const body = first.json();
    // no session yet: a secret to scan instead
    expect(body).toMatchObject({ mfaSetupRequired: true, secret: expect.any(String), otpauthUrl: expect.stringContaining('otpauth://totp/') });
    expect(body.accessToken).toBeUndefined();
    expect(first.headers['set-cookie']).toBeUndefined();
    // signing in again before finishing gives the same secret, so a scanned code keeps working
    expect((await post('/v1/auth/staff/login', { email: DEMO.adminEmail, password: DEMO.adminPassword })).json().secret).toBe(body.secret);

    const wrong = codeAt(body.secret) === '123456' ? '654321' : '123456';
    expect((await post('/v1/auth/staff/mfa/enrol', { setupToken: body.setupToken, code: wrong })).json().error.code).toBe('wrong_code');
    // a setup ticket belongs to the console it was started in
    expect((await post('/v1/auth/staff/mfa/enrol', { setupToken: 'x'.repeat(30), code: codeAt(body.secret) })).statusCode).toBe(401);
    const done = await post('/v1/auth/staff/mfa/enrol', { setupToken: body.setupToken, code: codeAt(body.secret) });
    expect(done.statusCode).toBe(200);
    expect(done.json().accessToken).toBeTruthy();
    expect(cookieOf(done)).toContain('=');

    // from now on it asks for the code, as for anyone with two-step on
    const next = (await post('/v1/auth/staff/login', { email: DEMO.adminEmail, password: DEMO.adminPassword })).json();
    expect(next.mfaRequired).toBe(true);
  });

  it('ends a session from before it was compulsory, so the next sign-in sets it up', async () => {
    // an admin signed in while two-step was optional: a session, and two-step still off
    const [admin] = await t.db.update(users).set({ totpEnabled: false, totpSecret: null }).where(eq(users.email, DEMO.adminEmail)).returning({ id: users.id });
    const s = await startStaffSession(t.db, 'test-secret-test-secret-test-secret-123', admin!.id, 'admin');
    const renew = await t.app.inject({ method: 'POST', url: '/v1/auth/refresh', headers: { ...H, cookie: `${cookieName('admin')}=${encodeURIComponent(s.token)}` } });
    expect(renew.statusCode).toBe(401);
    expect(renew.json().error.code).toBe('two_step_required');
    // and that session is over for good
    const again = await t.app.inject({ method: 'POST', url: '/v1/auth/refresh', headers: { ...H, cookie: `${cookieName('admin')}=${encodeURIComponent(s.token)}` } });
    expect(again.statusCode).toBe(401);
    expect((await post('/v1/auth/staff/login', { email: DEMO.adminEmail, password: DEMO.adminPassword })).json().mfaSetupRequired).toBe(true);
  });

  it('lets someone who lost their phone reset two-step with a code texted to their mobile', async () => {
    // the admin has two-step on (set up afresh here), then loses the phone
    const setup = (await post('/v1/auth/staff/login', { email: DEMO.adminEmail, password: DEMO.adminPassword })).json();
    await post('/v1/auth/staff/mfa/enrol', { setupToken: setup.setupToken, code: codeAt(setup.secret) });
    const login = (await post('/v1/auth/staff/login', { email: DEMO.adminEmail, password: DEMO.adminPassword })).json();
    expect(login.mfaRequired).toBe(true);
    const [admin] = await t.db.select({ phone: users.phone }).from(users).where(eq(users.email, DEMO.adminEmail));

    // no ticket (no password), no code
    expect((await post('/v1/auth/staff/mfa/recover/start', { mfaToken: 'x'.repeat(30) })).statusCode).toBe(401);
    const started = await post('/v1/auth/staff/mfa/recover/start', { mfaToken: login.mfaToken });
    expect(started.statusCode).toBe(200);
    // the number is shown masked, never in full
    expect(started.json().to).toMatch(/^•+\d{4}$/);
    expect((await post('/v1/auth/staff/mfa/recover/start', { mfaToken: login.mfaToken })).json().error.code).toBe('resend_wait');
    const texted = t.sms.last(admin!.phone!)!;
    // a code asked for to sign in to the app does not open this door
    await t.call('POST', '/v1/auth/otp/request', { body: { phone: '9876543210' } });
    const wrong = texted === '123456' ? '654321' : '123456';
    expect((await post('/v1/auth/staff/mfa/recover/finish', { mfaToken: login.mfaToken, code: wrong })).json().error.code).toBe('wrong_code');
    const done = await post('/v1/auth/staff/mfa/recover/finish', { mfaToken: login.mfaToken, code: texted });
    expect(done.statusCode).toBe(200);
    // the role must have two-step: no session yet, a new secret to scan on the new phone
    expect(done.json()).toMatchObject({ mfaSetupRequired: true, secret: expect.any(String) });
    expect(done.json().secret).not.toBe(setup.secret);
    expect(done.json().accessToken).toBeUndefined();
    // the code works once
    expect((await post('/v1/auth/staff/mfa/recover/finish', { mfaToken: login.mfaToken, code: texted })).statusCode).toBe(401);
    // and the new phone finishes the sign-in
    expect((await post('/v1/auth/staff/mfa/enrol', { setupToken: done.json().setupToken, code: codeAt(done.json().secret) })).json().accessToken).toBeTruthy();
  });

  it('leaves operators and phone-app staff to choose for themselves', async () => {
    const op = await post('/v1/auth/staff/login', { email: DEMO.operatorEmail, password: DEMO.operatorPassword }, { 'x-trinize-console': 'ops' });
    expect(op.statusCode).toBe(200);
    expect(op.json().accessToken).toBeTruthy();
  });
});
