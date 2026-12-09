import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { users } from '../src/db/schema.js';
import { DEMO } from '../src/db/seed.js';
import { cookieName, startStaffSession } from '../src/lib/sessions.js';
import { newSecret } from '../src/lib/totp.js';
import { testApp } from './helpers.js';

// STAFF_2FA=off: no code screen and no setup, even for roles listed in STAFF_2FA_ROLES and accounts that had it on
let t: Awaited<ReturnType<typeof testApp>>;
beforeAll(async () => { t = await testApp({ env: { STAFF_2FA: 'off', STAFF_2FA_ROLES: 'admin,committee' } }); });
afterAll(async () => { await t.close(); });

const H = { 'x-trinize-console': 'admin' };
const login = () => t.app.inject({ method: 'POST', url: '/v1/auth/staff/login', headers: H, payload: { email: DEMO.adminEmail, password: DEMO.adminPassword } });

describe('two-step sign-in switched off', () => {
  it('signs an admin straight in with the password, without asking to set two-step up', async () => {
    const r = await login();
    expect(r.statusCode).toBe(200);
    expect(r.json().mfaSetupRequired).toBeUndefined();
    expect(r.json().accessToken).toBeTruthy();
    expect(r.headers['set-cookie']).toBeTruthy();
  });

  it('does not ask for the authenticator code even when the account had two-step on', async () => {
    await t.db.update(users).set({ totpEnabled: true, totpSecret: newSecret() }).where(eq(users.email, DEMO.adminEmail));
    const r = await login();
    expect(r.statusCode).toBe(200);
    expect(r.json().mfaRequired).toBeUndefined();
    expect(r.json().accessToken).toBeTruthy();
  });

  it('keeps a session without two-step alive on refresh', async () => {
    const [admin] = await t.db.update(users).set({ totpEnabled: false, totpSecret: null }).where(eq(users.email, DEMO.adminEmail)).returning({ id: users.id });
    const s = await startStaffSession(t.db, 'test-secret-test-secret-test-secret-123', admin!.id, 'admin');
    const renew = await t.app.inject({ method: 'POST', url: '/v1/auth/refresh', headers: { ...H, cookie: `${cookieName('admin')}=${encodeURIComponent(s.token)}` } });
    expect(renew.statusCode).toBe(200);
    expect(renew.json().accessToken).toBeTruthy();
  });
});
