import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { visitAlerts, visits } from '../src/db/schema.js';
import { GATE_DEMO } from '../src/db/seed-gate.js';
import { DEMO } from '../src/db/seed.js';
import { alertOverstays } from '../src/lib/overstay.js';
import { testApp } from './helpers.js';

const MIN = 60_000;

describe('a delivery that does not come back out of the gate', () => {
  let t: Awaited<ReturnType<typeof testApp>>;
  let guard = '', ananya = '', vpm = '', home = '';
  const G = (m: 'GET' | 'POST', url: string, body?: unknown) => t.call(m, url, { token: guard, body });
  const later = (ms: number) => new Date(Date.now() + ms);

  /** a delivery or a guest at flat 1108, approved by the flat and let in by the guard */
  const letIn = async (o: { visitorType?: 'Delivery' | 'Guest'; phone?: string; name?: string } = {}) => {
    const made = (await G('POST', '/v1/gate/visits', { visitorType: o.visitorType ?? 'Delivery', name: o.name ?? 'Suresh', partner: o.visitorType === 'Guest' ? undefined : 'Swiggy', deliveryType: o.visitorType === 'Guest' ? undefined : 'Food', phone: o.phone, unitId: home })).body;
    await t.call('POST', `/v1/visits/${made.id}/decision`, { token: ananya, body: { decision: 'approve' } });
    expect((await G('POST', `/v1/gate/visits/${made.id}/enter`)).body.status).toBe('Inside');
    return made.id as string;
  };
  const sms = () => (t.messenger as unknown as { sent: { channel: string; to: string; subject: string; body: string }[] }).sent;

  beforeAll(async () => {
    t = await testApp();
    guard = (await t.signIn(GATE_DEMO.guardPhone)).accessToken;
    ananya = (await t.signIn()).accessToken;
    vpm = (await t.signIn(DEMO.vpmPhone)).accessToken;
    home = (await G('GET', '/v1/gate/units?q=1108')).body[0].id;
  });
  afterAll(async () => { await t?.close(); });

  it('alerts the managers and the delivery person once, five minutes after the gate let them in', async () => {
    const id = await letIn({ phone: '9876500011' });
    // not before five minutes
    expect(await alertOverstays(t.db, t.messenger, later(4 * MIN))).toBe(0);
    expect(sms()).toHaveLength(0);

    expect(await alertOverstays(t.db, t.messenger, later(6 * MIN))).toBe(1);
    // the delivery person, by text to the number the gate took
    const toRider = sms().filter(m => m.to === '9876500011');
    expect(toRider).toHaveLength(1);
    expect(toRider[0]!.body).toMatch(/come back to Main gate to check out/);
    // the property manager: in the app, and by text
    expect(sms().some(m => m.to === DEMO.vpmPhone && /Swiggy \(food\).*T4-1108/.test(m.body))).toBe(true);
    const note = (await t.call('GET', '/v1/notifications', { token: vpm })).body[0];
    expect(note).toMatchObject({ kind: 'visitors', title: 'Delivery not back at the gate: Swiggy (food)' });
    // the society office hears it too
    const admin = (await t.staffIn()).accessToken;
    expect((await t.call('GET', '/v1/notifications', { token: admin })).body[0].title).toBe('Delivery not back at the gate: Swiggy (food)');
    const [row] = await t.db.select().from(visitAlerts).where(eq(visitAlerts.visitId, id));
    expect(row!.sentTo).toMatch(/manager ×\d · delivery person \(sms · sent\)/);

    // a second check, or a tenth, tells nobody again
    const before = sms().length;
    expect(await alertOverstays(t.db, t.messenger, later(7 * MIN))).toBe(0);
    expect(await alertOverstays(t.db, t.messenger, later(30 * MIN))).toBe(0);
    expect(sms()).toHaveLength(before);
    await G('POST', `/v1/gate/visits/${id}/exit`);
  });

  it('shows the delivery as overdue to the guard and the manager while it is inside, and not once it has left', async () => {
    const id = await letIn({ name: 'Manoj' });
    const inside = () => G('GET', '/v1/gate/visits?tab=inside').then(r => r.body.find((v: { id: string }) => v.id === id));
    expect((await inside()).overdue).toBe(false);
    // let in six minutes ago
    await t.db.update(visits).set({ enteredAt: new Date(Date.now() - 6 * MIN) }).where(eq(visits.id, id));
    expect((await inside()).overdue).toBe(true);
    const me = (await t.call('GET', '/v1/vpm/me', { token: vpm })).body;
    expect(me.gateAlerts.map((g: { id: string }) => g.id)).toContain(id);
    expect(me.gateAlerts.find((g: { id: string }) => g.id === id)).toMatchObject({ unit: 'T4-1108', partner: 'Swiggy', society: 'Prestige Lakeside' });
    // the office's gate page counts it, and its register marks it
    const office = (await t.staffIn()).accessToken;
    expect((await t.call('GET', `/v1/admin/${t.associationId}/visits/summary`, { token: office })).body.overdue_deliveries).toBe(1);
    const reg = (await t.call('GET', `/v1/admin/${t.associationId}/visits?status=Inside`, { token: office })).body;
    expect((reg.items ?? reg).find((v: { id: string }) => v.id === id).overdue).toBe(true);

    await G('POST', `/v1/gate/visits/${id}/exit`);
    expect((await t.call('GET', '/v1/vpm/me', { token: vpm })).body.gateAlerts.map((g: { id: string }) => g.id)).not.toContain(id);
    // left before the check came round: nothing is sent for it
    expect(await alertOverstays(t.db, t.messenger, later(10 * MIN))).toBe(0);
  });

  it('still alerts the managers when the gate took no number, and leaves guests alone', async () => {
    const guest = await letIn({ visitorType: 'Guest', name: 'Vikram Nair' });
    const rider = await letIn({ name: 'Ravi' });
    const before = sms().length;
    expect(await alertOverstays(t.db, t.messenger, later(6 * MIN))).toBe(1);
    const [row] = await t.db.select().from(visitAlerts).where(eq(visitAlerts.visitId, rider));
    expect(row!.sentTo).toMatch(/^manager ×\d$/);
    expect(sms().slice(before).every(m => m.to === DEMO.vpmPhone)).toBe(true);
    expect(await t.db.select().from(visitAlerts).where(eq(visitAlerts.visitId, guest))).toHaveLength(0);
  });

  it('leaves alone an entry from hours ago — a forgotten exit, not someone still inside', async () => {
    const id = await letIn({ name: 'Old entry' });
    await t.db.update(visits).set({ enteredAt: new Date(Date.now() - 5 * 3600_000) }).where(eq(visits.id, id));
    expect(await alertOverstays(t.db, t.messenger)).toBe(0);
  });
});
