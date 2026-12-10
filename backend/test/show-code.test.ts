import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { DEMO } from '../src/db/seed.js';
import { testApp } from './helpers.js';

// SHOW_CODE_PHONES: a listed test number gets its sign-in code back on the screen instead of by SMS; nobody else does
let t: Awaited<ReturnType<typeof testApp>>;
beforeAll(async () => { t = await testApp({ env: { SHOW_CODE_PHONES: `+91 ${DEMO.residentPhone.slice(0, 5)} ${DEMO.residentPhone.slice(5)}` } }); });
afterAll(async () => { await t.close(); });

const ask = (phone: string) => t.app.inject({ method: 'POST', url: '/v1/auth/otp/request', payload: { phone } });

describe('showing the code for test numbers', () => {
  it('returns the code to a listed number, sends no SMS, and the code signs in', async () => {
    const r = await ask(DEMO.residentPhone);
    expect(r.statusCode).toBe(200);
    const { testCode, sent } = r.json();
    expect(sent).toBe(false);
    expect(testCode).toMatch(/^\d{6}$/);
    expect(t.sms.last(DEMO.residentPhone)).toBeUndefined();
    const v = await t.app.inject({ method: 'POST', url: '/v1/auth/otp/verify', payload: { phone: DEMO.residentPhone, code: testCode } });
    expect(v.statusCode).toBe(200);
    expect(v.json().accessToken).toBeTruthy();
  });

  it('never returns the code to a number that isn’t listed', async () => {
    const r = await ask(DEMO.vpmPhone);
    expect(r.statusCode).toBe(200);
    expect(r.json().testCode).toBeUndefined();
    expect(t.sms.last(DEMO.vpmPhone)).toMatch(/^\d{6}$/);
  });

  it('works in production too, and refuses a setting that isn’t a phone number', () => {
    const base = { NODE_ENV: 'production', JWT_SECRET: 'x'.repeat(32), SMS_PROVIDER: 'msg91' };
    expect([...loadConfig({ ...base, SHOW_CODE_PHONES: '9876543210, +44 7700 900123' }).showCodeFor]).toEqual(['9876543210', '+447700900123']);
    expect(loadConfig(base).showCodeFor).toEqual(new Set());
    expect(loadConfig({ ...base, SHOW_CODE_PHONES: 'ALL' }).showCodeFor).toBe('all');
    expect(() => loadConfig({ ...base, SHOW_CODE_PHONES: '12345' })).toThrow(/SHOW_CODE_PHONES/);
  });
});

describe('showing the code for every number (SHOW_CODE_PHONES=all)', () => {
  let a: Awaited<ReturnType<typeof testApp>>;
  beforeAll(async () => { a = await testApp({ env: { SHOW_CODE_PHONES: 'all' } }); });
  afterAll(async () => { await a.close(); });

  it('returns every number its code, still sends the SMS, and the code signs in', async () => {
    for (const phone of [DEMO.residentPhone, DEMO.vpmPhone]) {
      const r = await a.app.inject({ method: 'POST', url: '/v1/auth/otp/request', payload: { phone } });
      expect(r.statusCode).toBe(200);
      const { testCode, sent } = r.json();
      expect(sent).toBe(true);
      expect(testCode).toBe(a.sms.last(phone));
      const v = await a.app.inject({ method: 'POST', url: '/v1/auth/otp/verify', payload: { phone, code: testCode } });
      expect(v.statusCode).toBe(200);
    }
  });

  it('still refuses a number that isn’t registered — no code for it', async () => {
    const r = await a.app.inject({ method: 'POST', url: '/v1/auth/otp/request', payload: { phone: '9000000001' } });
    expect(r.statusCode).toBe(404);
    expect(r.json().testCode).toBeUndefined();
  });
});
