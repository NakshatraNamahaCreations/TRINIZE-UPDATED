import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { associations, staffRoles, users } from '../src/db/schema.js';
import { GATE_DEMO } from '../src/db/seed-gate.js';
import { testApp } from './helpers.js';

describe('residents’ cars at the parking gate', () => {
  let t: Awaited<ReturnType<typeof testApp>>;
  let guard = '', ananya = '', rohit = '', admin = '', stranger = '';
  let home = '', car = '';
  const G = (m: 'GET' | 'POST' | 'PUT', url: string, body?: unknown, token = guard) => t.call(m, url, { token, body });
  const A = (m: 'GET' | 'POST' | 'PUT', path: string, body?: unknown) => t.call(m, `/v1/admin/${t.associationId}${path}`, { token: admin, body });

  beforeAll(async () => {
    t = await testApp();
    guard = (await t.signIn(GATE_DEMO.guardPhone)).accessToken;
    ananya = (await t.signIn()).accessToken;
    rohit = (await t.signIn('9900112233')).accessToken;
    admin = (await t.staffIn()).accessToken;
    home = (await G('GET', '/v1/gate/units?q=1108')).body[0].id;
    // a guard at another society
    const [other] = await t.db.insert(associations).values({ name: 'Elsewhere Towers', short: 'Elsewhere', city: 'Pune' }).returning();
    const [g2] = await t.db.insert(users).values({ name: 'Other Guard', phone: '9822200077' }).returning();
    await t.db.insert(staffRoles).values({ userId: g2!.id, associationId: other!.id, role: 'guard', title: 'Gate 2' });
    stranger = (await t.signIn('9822200077')).accessToken;
  });
  afterAll(async () => { await t?.close(); });

  it('first time: the guard types the flat’s car once, and taps IN', async () => {
    expect((await G('GET', '/v1/gate/parking/find?q=1108')).body[0]).toMatchObject({ code: 'T4-1108', cars: [] });
    expect((await G('POST', '/v1/gate/parking/in', { unitId: home, number: '12' })).body.error.code).toBe('bad_number');
    const inn = await G('POST', '/v1/gate/parking/in', { unitId: home, number: 'ka 01 ab-1234' });
    expect(inn.status).toBe(201);
    expect(inn.body.number).toBe('KA01AB1234');
    car = inn.body.vehicleId;
    // from now on it is listed under the flat, inside — and findable by part of its number
    const found = (await G('GET', '/v1/gate/parking/find?q=1234')).body;
    expect(found[0]).toMatchObject({ code: 'T4-1108' });
    expect(found[0].cars[0]).toMatchObject({ id: car, number: 'KA01AB1234', inside: true });
    expect((await G('GET', '/v1/gate/parking/inside')).body.map((c: { id: string }) => c.id)).toContain(car);
    // the flat is told
    expect((await t.call('GET', '/v1/notifications', { token: ananya })).body[0]).toMatchObject({ kind: 'parking', title: 'Your car KA 01 AB 1234 came in', href: '/gate/cars' });
  });

  it('cannot check the same car in twice, or out when it is not in', async () => {
    expect((await G('POST', '/v1/gate/parking/in', { vehicleId: car })).body.error.code).toBe('already_in');
    expect((await G('POST', '/v1/gate/parking/in', { unitId: home, number: 'KA01AB1234' })).body.error.code).toBe('already_in');
    const out = await G('POST', '/v1/gate/parking/out', { vehicleId: car });
    expect(out.status).toBe(200);
    expect((await G('POST', '/v1/gate/parking/out', { vehicleId: car })).body.error.code).toBe('not_inside');
    expect((await t.call('GET', '/v1/notifications', { token: ananya })).body[0].title).toBe('Your car KA 01 AB 1234 went out');
  });

  it('lets the guard take back a wrong tap', async () => {
    const inn = (await G('POST', '/v1/gate/parking/in', { vehicleId: car })).body;
    const before = (await t.call('GET', '/v1/notifications', { token: ananya })).body.filter((n: { kind: string }) => n.kind === 'parking').length;
    expect((await G('POST', '/v1/gate/parking/undo', { logId: inn.logId, action: 'in' })).body.undone).toBe(true);
    // the flat's "came in" for the wrong tap is taken back with it
    expect((await t.call('GET', '/v1/notifications', { token: ananya })).body.filter((n: { kind: string }) => n.kind === 'parking').length).toBe(before - 1);
    expect((await G('GET', '/v1/gate/parking/find?q=1108')).body[0].cars[0].inside).toBe(false);
    const again = (await G('POST', '/v1/gate/parking/in', { vehicleId: car })).body;
    const out = (await G('POST', '/v1/gate/parking/out', { vehicleId: car })).body;
    expect(out.logId).toBe(again.logId);
    expect((await G('POST', '/v1/gate/parking/undo', { logId: out.logId, action: 'out' })).body.undone).toBe(true);
    expect((await G('GET', '/v1/gate/parking/find?q=1108')).body[0].cars[0].inside).toBe(true);
    // someone else's tap is not theirs to undo
    expect((await G('POST', '/v1/gate/parking/undo', { logId: again.logId, action: 'in' }, stranger)).status).toBe(404);
  });

  it('keeps a car with its own flat, and keeps other societies and residents out', async () => {
    const rohitsFlat = (await G('GET', '/v1/gate/units?q=rohit')).body[0].id;
    expect((await G('POST', '/v1/gate/parking/in', { unitId: rohitsFlat, number: 'KA01AB1234' })).body.error.code).toBe('other_flat');
    // another society's guard sees nothing of this one
    expect((await G('GET', '/v1/gate/parking/find?q=1108', undefined, stranger)).body).toEqual([]);
    expect((await G('POST', '/v1/gate/parking/out', { vehicleId: car }, stranger)).status).toBe(404);
    expect((await G('POST', '/v1/gate/parking/in', { unitId: home, number: 'MH12XY9999' }, stranger)).status).toBe(404);
    expect((await G('GET', '/v1/gate/parking/inside', undefined, ananya)).status).toBe(403);
  });

  it('shows a resident their own flat’s cars and history only', async () => {
    const mine = (await t.call('GET', '/v1/parking', { token: ananya })).body;
    expect(mine.cars).toEqual([expect.objectContaining({ id: car, number: 'KA01AB1234', inside: true })]);
    expect(mine.log.length).toBeGreaterThanOrEqual(2);
    expect(mine.log[0]).toMatchObject({ number: 'KA01AB1234', gate: 'Main gate' });
    const theirs = (await t.call('GET', '/v1/parking', { token: rohit })).body;
    expect(theirs).toEqual({ cars: [], log: [] });
  });

  it('gives the office the cars inside, the log, and lets it fix or remove a car', async () => {
    const p = (await A('GET', '/parking')).body;
    expect(p.inside[0]).toMatchObject({ id: car, number: 'KA01AB1234', unit: 'T4-1108', inGuardName: 'Ramesh Kumar' });
    expect(p.cars.find((c: { id: string }) => c.id === car)).toMatchObject({ unit: 'T4-1108', inside: true });
    const log = (await A('GET', '/parking/log?q=ab1234')).body;
    expect(log.length).toBeGreaterThanOrEqual(2);
    expect(log.find((l: { outAt: string | null }) => l.outAt)).toMatchObject({ unit: 'T4-1108', inGuardName: 'Ramesh Kumar', outGuardName: 'Ramesh Kumar' });
    expect((await A('PUT', `/vehicles/${car}`, { number: 'x1' })).body.error.code).toBe('bad_number');
    expect((await A('PUT', `/vehicles/${car}`, { number: 'KA 01 AB 1235' })).body.number).toBe('KA01AB1235');
    // changed hands: the office moves it to another flat, and that flat hears when it goes out
    const rohitsFlat = (await G('GET', '/v1/gate/units?q=rohit')).body[0].id;
    expect((await A('PUT', `/vehicles/${car}`, { unitId: rohitsFlat })).body.unitId).toBe(rohitsFlat);
    expect((await G('GET', '/v1/gate/parking/find?q=1235')).body[0].id).toBe(rohitsFlat);
    expect((await G('POST', '/v1/gate/parking/out', { vehicleId: car })).status).toBe(200);
    expect((await t.call('GET', '/v1/notifications', { token: rohit })).body[0]).toMatchObject({ kind: 'parking', title: 'Your car KA 01 AB 1235 went out' });
    await A('PUT', `/vehicles/${car}`, { unitId: home });
    // removed: the guard no longer lists it under the flat, the log stays
    expect((await A('PUT', `/vehicles/${car}`, { active: false })).body.active).toBe(false);
    expect((await G('GET', '/v1/gate/parking/find?q=1108')).body[0].cars).toEqual([]);
    expect((await A('GET', '/parking')).body.removed[0]).toMatchObject({ id: car });
    expect((await A('GET', '/parking/log?q=T4-1108')).body.length).toBeGreaterThanOrEqual(2);
    // a guard is not the office
    expect((await G('GET', `/v1/admin/${t.associationId}/parking`)).status).toBe(403);
  });

  it('stays quiet for a resident who turned car notifications off', async () => {
    const off = await t.call('PUT', '/v1/settings', { token: ananya, body: { notif: { parking: false } } });
    expect(off.body.notif.parking).toBe(false);
    const n = (await t.call('GET', '/v1/notifications', { token: ananya })).body.length;
    const quiet = await G('POST', '/v1/gate/parking/in', { unitId: home, number: 'KA05ZZ0001' });
    expect(quiet.status).toBe(201);
    expect((await t.call('GET', '/v1/notifications', { token: ananya })).body.length).toBe(n);
    await t.call('PUT', '/v1/settings', { token: ananya, body: { notif: { parking: true } } });
  });
});
