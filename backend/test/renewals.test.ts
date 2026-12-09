import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { opsActivity, renewalNotices, subscriptions, users } from '../src/db/schema.js';
import { DEMO } from '../src/db/seed.js';
import { remindRenewals } from '../src/lib/renewals.js';
import { testApp } from './helpers.js';

const DAY = 864e5;
let t: Awaited<ReturnType<typeof testApp>>;
let op: string, vpm: string, opId: string;
beforeAll(async () => {
  t = await testApp();
  op = (await t.staffIn(DEMO.operatorEmail, DEMO.operatorPassword)).accessToken;
  vpm = (await t.signIn(DEMO.vpmPhone)).accessToken;
  opId = (await t.db.select({ id: users.id }).from(users).where(eq(users.email, DEMO.operatorEmail)))[0]!.id;
  // only Prestige is near its renewal; everyone else is far off, so nothing else sends
  await t.db.update(subscriptions).set({ renewsAt: new Date(Date.now() + 300 * DAY) });
});
afterAll(() => t.close());

const renewalAlerts = async () => (await t.call('GET', '/v1/notifications', { token: vpm })).body.filter((n: { title: string }) => /renewal|trial ends/.test(n.title));

describe('renewal reminders', () => {
  it('tells the manager in the app and the account owner by email, once, and only the nearest notice on a first run', async () => {
    const owner = await t.call('PUT', `/v1/ops/associations/${t.associationId}/subscription`, { token: op, body: { ownerId: opId, state: 'Active' } });
    expect(owner.status).toBe(200);
    expect(owner.body.ownerId).toBe(opId);
    const renewsAt = new Date(Date.now() + 20 * DAY + 3600_000);
    await t.db.update(subscriptions).set({ renewsAt }).where(eq(subscriptions.associationId, t.associationId));

    expect(await remindRenewals(t.db, t.messenger)).toBe(1);
    const alerts = await renewalAlerts();
    expect(alerts).toHaveLength(1);
    expect(alerts[0].title).toMatch(/renewal in 2[01] days/);
    expect(t.messenger.sent.filter(m => m.to === DEMO.operatorEmail)).toHaveLength(1);
    // 60 was passed over, 30 was sent
    const rows = await t.db.select().from(renewalNotices).where(eq(renewalNotices.associationId, t.associationId));
    expect(rows.map(r => [r.threshold, r.sentTo]).sort()).toEqual([[30, 'manager ×1 · owner email'], [60, 'skipped']]);
    expect((await t.db.select().from(opsActivity)).some(a => a.who === 'System' && /renewal in 2[01] days for .* told manager ×1, owner email/.test(a.what))).toBe(true);

    // the next run sends nothing more; a week later the 7-day notice goes
    expect(await remindRenewals(t.db, t.messenger)).toBe(0);
    expect(await remindRenewals(t.db, t.messenger, new Date(Date.now() + 14 * DAY))).toBe(1);
    expect(await renewalAlerts()).toHaveLength(2);

    // the runway shows what was sent for the current date
    const boot = (await t.call('GET', '/v1/ops/bootstrap', { token: op })).body;
    expect(boot.renewalNotices.filter((n: { aid: string }) => n.aid === t.associationId).map((n: { threshold: number }) => n.threshold).sort()).toEqual([30, 7]);
  });

  it('starts afresh for a new renewal date, words a trial as a trial, and skips suspended accounts', async () => {
    await t.db.update(subscriptions).set({ renewsAt: new Date(Date.now() + 5 * DAY + 3600_000), state: 'Trial' }).where(eq(subscriptions.associationId, t.associationId));
    expect(await remindRenewals(t.db, t.messenger)).toBe(1);
    expect((await renewalAlerts())[0].title).toMatch(/trial ends in [56] days/);

    await t.db.update(subscriptions).set({ renewsAt: new Date(Date.now() + 6 * DAY), state: 'Suspended' }).where(eq(subscriptions.associationId, t.associationId));
    expect(await remindRenewals(t.db, t.messenger)).toBe(0);
  });

  it('lets an operator notify now from the runway, and only an operator can be the account owner', async () => {
    await t.db.update(subscriptions).set({ state: 'Active' }).where(eq(subscriptions.associationId, t.associationId));
    const before = t.messenger.sent.length;
    const r = await t.call('POST', `/v1/ops/associations/${t.associationId}/renewal-notice`, { token: op });
    expect(r.status).toBe(200);
    expect(r.body.told).toBe('manager ×1 · owner email');
    expect(t.messenger.sent.length).toBe(before + 1);
    expect((await t.call('POST', `/v1/ops/associations/${t.associationId}/renewal-notice`, { token: vpm })).status).toBe(403);

    const vpmId = (await t.call('GET', '/v1/ops/vpms', { token: op })).body[0].id;
    expect((await t.call('PUT', `/v1/ops/associations/${t.associationId}/subscription`, { token: op, body: { ownerId: vpmId } })).status).toBe(404);
    expect((await t.call('PUT', `/v1/ops/associations/${t.associationId}/subscription`, { token: op, body: { ownerId: null } })).body.ownerId).toBeNull();
  });

  it('words a renewal that is already late as overdue when notified by hand', async () => {
    await t.call('PUT', `/v1/ops/associations/${t.associationId}/subscription`, { token: op, body: { ownerId: opId } });
    await t.db.update(subscriptions).set({ renewsAt: new Date(Date.now() - 8 * DAY), state: 'Active' }).where(eq(subscriptions.associationId, t.associationId));
    const r = await t.call('POST', `/v1/ops/associations/${t.associationId}/renewal-notice`, { token: op });
    expect(r.body.days).toBe(-8);
    expect((await renewalAlerts())[0]).toMatchObject({ title: expect.stringMatching(/renewal 8 days overdue$/), body: expect.stringContaining('was due on') });
    expect(t.messenger.sent.at(-1)!.body).toContain('was due on');
    // the runway shows it as sent by hand
    const boot = (await t.call('GET', '/v1/ops/bootstrap', { token: op })).body;
    expect(boot.renewalNotices.filter((n: { aid: string }) => n.aid === t.associationId)).toEqual([expect.objectContaining({ threshold: 0, sentTo: 'manager ×1 · owner email' })]);
  });
});

describe('onboarding with a property manager', () => {
  it('assigns the chosen manager, notes the location, and makes the onboarding operator the account owner', async () => {
    const vpms = (await t.call('GET', '/v1/ops/vpms', { token: op })).body;
    const imran = vpms[0];
    expect(imran.societies[0].city).toBeTruthy();
    const r = await t.call('POST', '/v1/ops/associations', { token: op, body: {
      name: 'Sobha Test Meadows', city: 'Bengaluru', plan: 'Starter', annualAmount: 0, plots: 40, renewsAt: new Date(Date.now() + 30 * DAY).toISOString(),
      admin: { name: 'Test Admin', email: 'sobha.admin@example.com' }, vpmId: imran.id, lat: 12.97, lng: 77.59,
    } });
    expect(r.status).toBe(202);
    await t.confirmLast();
    const made = (await t.call('GET', '/v1/ops/associations', { token: op })).body.find((a: { name: string }) => a.name === 'Sobha Test Meadows');
    expect(made).toMatchObject({ ownerId: opId, lat: 12.97, lng: 77.59 });
    const after = (await t.call('GET', '/v1/ops/vpms', { token: op })).body.find((v: { id: string }) => v.id === imran.id);
    expect(after.societies.map((s: { name: string }) => s.name)).toContain('Sobha Test Meadows');

    const bad = await t.call('POST', '/v1/ops/associations', { token: op, body: {
      name: 'Another Test Place', city: 'Pune', plan: 'Starter', annualAmount: 0, plots: 10, renewsAt: new Date(Date.now() + 30 * DAY).toISOString(),
      admin: { name: 'Test Admin', email: 'another.admin@example.com' }, vpmId: opId,
    } });
    expect(bad.status).toBe(404);

    // a new 30-day trial is not reminded on the day it is created — its first reminder is the 7-day one
    const sent = t.messenger.sent.length;
    expect(await remindRenewals(t.db, t.messenger)).toBe(0);
    expect(t.messenger.sent.length).toBe(sent);
    expect(await remindRenewals(t.db, t.messenger, new Date(Date.now() + 24 * DAY))).toBe(1);
    expect(t.messenger.sent.at(-1)!.subject).toMatch(/^Sobha Test Meadows: trial ends in [67] days$/);
  });
});

describe('the assistant answer by email', () => {
  it('goes to the operator themselves unless an address is given, and is logged', async () => {
    const before = t.messenger.sent.length;
    const me = await t.call('POST', '/v1/ops/assistant/email', { token: op, body: { subject: 'What needs me today?', text: 'Nothing is overdue.' } });
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({ to: DEMO.operatorEmail, delivered: true });
    const other = await t.call('POST', '/v1/ops/assistant/email', { token: op, body: { to: 'Someone@Example.com', subject: 'Renewals', text: 'Two renewals this month.' } });
    expect(other.body.to).toBe('someone@example.com');
    expect(t.messenger.sent.slice(before).map(m => m.to)).toEqual([DEMO.operatorEmail, 'someone@example.com']);
    expect(t.messenger.sent.at(-1)!.body).toContain('Sent from the Trinize Assistant by Ravi Kulkarni');
    expect((await t.call('POST', '/v1/ops/assistant/email', { token: vpm, body: { subject: 'x', text: 'y' } })).status).toBe(403);
  });
});
