import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEMO } from '../src/db/seed.js';
import { testApp } from './helpers.js';

// The property manager runs the on-site visits and the inspections; Trinize sets the society's location.
// The society office follows all of it read-only.
let t: Awaited<ReturnType<typeof testApp>>;
let admin: string, ops: string, vpm: string;
beforeAll(async () => {
  t = await testApp();
  admin = (await t.staffIn()).accessToken;
  ops = (await t.staffIn(DEMO.operatorEmail, DEMO.operatorPassword)).accessToken;
  vpm = (await t.signIn(DEMO.vpmPhone)).accessToken;
});
afterAll(async () => { await t.close(); });

const A = () => `/v1/admin/${t.associationId}`;
const SITE = { lat: 12.9716, lng: 77.5946 };
const weekday = 3;

describe('visits: the society office reads, the manager plans, Trinize places', () => {
  it('only Trinize sets or clears the society location', async () => {
    expect((await t.call('PUT', `${A()}/site-location`, { token: admin, body: SITE })).status).toBe(403);
    expect((await t.call('PUT', `${A()}/site-location`, { token: vpm, body: SITE })).status).toBe(403);
    expect((await t.call('PUT', `${A()}/site-location`, { token: ops, body: SITE })).status).toBe(200);
    expect((await t.call('DELETE', `${A()}/site-location`, { token: admin })).status).toBe(403);
  });

  it('the manager sets the regular visit; the office can only read it', async () => {
    const refused = await t.call('PUT', `${A()}/site-visits/plan`, { token: admin, body: { weekday, start: '09:00', end: '12:00' } });
    expect(refused.status).toBe(403);
    expect((await t.call('PUT', `${A()}/site-visits/plan`, { token: vpm, body: { weekday, start: '09:00', end: '12:00' } })).status).toBe(200);
    expect((await t.call('DELETE', `${A()}/site-visits/plan`, { token: admin })).status).toBe(403);
    const board = await t.call('GET', `${A()}/site-visits`, { token: admin });
    expect(board.status).toBe(200);
    expect(board.body.plan).toMatchObject({ weekday, start: '09:00', end: '12:00' });
    expect(board.body.site).toMatchObject(SITE);
  });

  it('the office cannot change a visit day or its agenda', async () => {
    const day = (await t.call('GET', `${A()}/site-visits`, { token: admin })).body.days.find((d: { status: string }) => d.status === 'Planned');
    expect(day).toBeTruthy();
    expect((await t.call('PUT', `${A()}/site-visits/days/${day.date}`, { token: admin, body: { status: 'Cancelled' } })).status).toBe(403);
    expect((await t.call('POST', `${A()}/site-visits/items`, { token: admin, body: { date: day.date, title: 'Tower 1 pump check', kind: 'Inspection' } })).status).toBe(403);
    const added = await t.call('POST', `${A()}/site-visits/items`, { token: vpm, body: { date: day.date, title: 'Tower 1 pump check', kind: 'Inspection' } });
    expect(added.status).toBe(201);
    expect((await t.call('PUT', `${A()}/site-visits/items/${added.body.id}`, { token: admin, body: { status: 'Done' } })).status).toBe(403);
    expect((await t.call('DELETE', `${A()}/site-visits/items/${added.body.id}`, { token: admin })).status).toBe(403);
  });
});

describe('inspections: run by the manager, read by the office', () => {
  it('the office cannot start one or add a checklist, but sees the manager’s', async () => {
    expect((await t.call('POST', `${A()}/inspections`, { token: admin, body: { type: 'Monthly', template: 'common', place: 'Clubhouse' } })).status).toBe(403);
    expect((await t.call('POST', `${A()}/inspections/templates`, { token: admin, body: { name: 'Pool weekly', scope: 'common', sections: [{ name: 'Pool', items: [{ name: 'Water', photo: false }] }] } })).status).toBe(403);
    const started = await t.call('POST', `${A()}/inspections`, { token: vpm, body: { type: 'Monthly', template: 'common', place: 'Clubhouse' } });
    expect(started.status).toBe(201);
    const item = started.body.sections[0].items[0];
    expect((await t.call('PUT', `${A()}/inspections/${started.body.id}/items/${item.id}`, { token: admin, body: { condition: 'Good' } })).status).toBe(403);
    expect((await t.call('POST', `${A()}/inspections/${started.body.id}/submit`, { token: admin })).status).toBe(403);
    const list = await t.call('GET', `${A()}/inspections`, { token: admin });
    expect(list.status).toBe(200);
    expect(list.body.map((i: { id: string }) => i.id)).toContain(started.body.id);
    expect((await t.call('GET', `${A()}/inspections/${started.body.id}`, { token: admin })).status).toBe(200);
  });
});
