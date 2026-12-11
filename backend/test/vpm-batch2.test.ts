import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEMO } from '../src/db/seed.js';
import { todayIst } from '../src/routes/sitevisits.js';
import { testApp } from './helpers.js';

/* The property manager's second batch: visit reports kept as drafts, tasks with a due date and priority,
   changing a request's priority, a photo on a logged request, and whether a resident uses the app. */

let t: Awaited<ReturnType<typeof testApp>>;
let vpm: string, resident: string;
beforeAll(async () => {
  t = await testApp();
  vpm = (await t.signIn(DEMO.vpmPhone)).accessToken;
  resident = (await t.signIn(DEMO.residentPhone)).accessToken;
  // Trinize sets the society's location
  const ops = (await t.staffIn(DEMO.operatorEmail, DEMO.operatorPassword)).accessToken;
  expect((await t.call('PUT', `/v1/admin/${t.associationId}/site-location`, { token: ops, body: { lat: 12.9716, lng: 77.5946 } })).status).toBe(200);
});
const HERE = { lat: 12.9720, lng: 77.5946, accuracy: 12 };
afterAll(() => t.close());
const A = () => `/v1/admin/${t.associationId}`;
const REPORT = 'Checked the pump room: pressure valve replaced, water pressure normal again.';

describe('a visit report kept as a draft', () => {
  it('stays with the manager until it is sent, then goes to the manager’s manager (never residents or the notice board), and is final', async () => {
    const today = todayIst();
    const SV = `${A()}/site-visits`;
    expect((await t.call('POST', `${SV}/days/${today}/check-in`, { token: vpm, body: HERE })).status).toBe(200);
    const out = await t.call('POST', `${SV}/days/${today}/check-out`, { token: vpm, body: { report: REPORT, publish: false, ...HERE } });
    expect(out.status).toBe(200);
    expect(out.body).toMatchObject({ status: 'Done', report: REPORT, reportPublishedAt: null });

    // residents don't see a draft
    const seen = async () => (await t.call('GET', '/v1/manager', { token: resident })).body.visits.find((v: { date: string }) => v.date === today);
    expect((await seen()).report).toBe('');
    // the manager's board says it isn't sent
    const day = (await t.call('GET', SV, { token: vpm })).body.days.find((d: { date: string }) => d.date === today);
    expect(day.reportPublishedAt).toBeNull();

    // edit the draft, then send it
    const edited = REPORT + ' Lobby lights fixed too.';
    expect((await t.call('POST', `${SV}/days/${today}/report`, { token: vpm, body: { report: edited } })).body).toMatchObject({ report: edited, reportPublishedAt: null });
    expect((await seen()).report).toBe('');
    const sent = await t.call('POST', `${SV}/days/${today}/report`, { token: vpm, body: { report: edited, publish: true } });
    expect(sent.status).toBe(200);
    expect(sent.body.reportPublishedAt).toBeTruthy();
    // residents still don't see it: the report is for the manager's manager
    expect((await seen()).report).toBe('');

    // nothing went on the notice board
    const board = (await t.call('GET', `${A()}/comms/messages?status=Sent`, { token: vpm })).body as { source: string; body: string; channels: string[] }[];
    const post = board.find(m => m.source === 'visit_report');
    expect(post).toBeUndefined();

    // once sent it is final
    expect((await t.call('POST', `${SV}/days/${today}/report`, { token: vpm, body: { report: edited, publish: true } })).body.error.code).toBe('report_sent');
  });

  it('refuses a report for a visit that isn’t finished', async () => {
    const tomorrow = new Date(Date.parse(todayIst() + 'T00:00:00Z') + 86_400_000).toISOString().slice(0, 10);
    expect((await t.call('POST', `${A()}/site-visits/days/${tomorrow}/report`, { token: vpm, body: { report: REPORT } })).body.error.code).toBe('not_checked_out');
  });
});

describe('tasks with a due date, a priority and a request', () => {
  it('keeps them, sorts open ones by when they are due, and lets them change', async () => {
    const N = `${A()}/my-notes`;
    const later = await t.call('POST', N, { token: vpm, body: { text: 'Lift AMC renewal quote', due: '2099-01-20', priority: 'High' } });
    expect(later.status).toBe(201);
    expect(later.body).toMatchObject({ due: '2099-01-20', priority: 'High', issueRef: null, done: false });
    const sooner = await t.call('POST', N, { token: vpm, body: { text: 'Call the plumber back', due: '2099-01-05', issueRef: 'iss-1043' } });
    expect(sooner.body).toMatchObject({ priority: 'Normal', issueRef: 'ISS-1043' });
    const undated = await t.call('POST', N, { token: vpm, body: { text: 'Order spare bulbs' } });
    expect(undated.body).toMatchObject({ due: null, priority: 'Normal' });

    const order = ((await t.call('GET', N, { token: vpm })).body as { text: string }[]).map(n => n.text);
    expect(order.indexOf('Call the plumber back')).toBeLessThan(order.indexOf('Lift AMC renewal quote'));
    expect(order.indexOf('Lift AMC renewal quote')).toBeLessThan(order.indexOf('Order spare bulbs'));

    const moved = await t.call('PUT', `${N}/${later.body.id}`, { token: vpm, body: { due: null, priority: 'Low' } });
    expect(moved.body).toMatchObject({ due: null, priority: 'Low', text: 'Lift AMC renewal quote' });
    expect((await t.call('POST', N, { token: vpm, body: { text: 'x', due: '20-01-2099' } })).status).toBe(400);
    expect((await t.call('POST', N, { token: vpm, body: { text: 'x', priority: 'Urgent' } })).status).toBe(400);
  });
});

describe('changing a request’s priority', () => {
  it('works out the deadline again from when it was raised, and says so on the timeline', async () => {
    const made = await t.call('POST', `${A()}/issues`, { token: vpm, body: { title: 'Corridor light flickering', category: 'Electrical', location: 'Tower 4, 11th floor', priority: 'Low' } });
    expect(made.status).toBe(201);
    const ref = made.body.ref as string;
    const up = await t.call('PUT', `${A()}/issues/${ref}/priority`, { token: vpm, body: { priority: 'High', note: 'Wires sparking' } });
    expect(up.status).toBe(200);
    expect(up.body.priority).toBe('High');
    const hours = (Date.parse(up.body.slaDueAt) - Date.parse(up.body.createdAt)) / 3600e3;
    expect(Math.round(hours)).toBe(24);
    expect(up.body.timeline.at(-1).note).toBe('Priority changed from Low to High: Wires sparking');
    // the same priority again changes nothing
    const same = await t.call('PUT', `${A()}/issues/${ref}/priority`, { token: vpm, body: { priority: 'High' } });
    expect(same.body.timeline.length).toBe(up.body.timeline.length);
    expect((await t.call('PUT', `${A()}/issues/${ref}/priority`, { token: vpm, body: { priority: 'Urgent' } })).status).toBe(400);
    // not once it is fixed
    await t.call('POST', `${A()}/issues/${ref}/status`, { token: vpm, body: { to: 'Acknowledged' } });
    await t.call('POST', `${A()}/issues/${ref}/status`, { token: vpm, body: { to: 'Resolved', note: 'Replaced the choke' } });
    expect((await t.call('PUT', `${A()}/issues/${ref}/priority`, { token: vpm, body: { priority: 'Low' } })).body.error.code).toBe('issue_closed');
    // residents can't
    expect((await t.call('PUT', `${A()}/issues/${ref}/priority`, { token: resident, body: { priority: 'Low' } })).status).toBe(403);
  });
});

describe('a request logged with a photo', () => {
  it('keeps an uploaded photo, and refuses one from anywhere else', async () => {
    const body = { title: 'Seepage near the pump room', category: 'Plumbing', location: 'Basement', priority: 'Medium' };
    expect((await t.call('POST', `${A()}/issues`, { token: vpm, body: { ...body, photoUrl: 'https://elsewhere.example/x.jpg' } })).status).toBe(400);
    const made = await t.call('POST', `${A()}/issues`, { token: vpm, body: { ...body, photoUrl: 'http://api.test/files/seepage.jpg' } });
    expect(made.status).toBe(201);
    expect(made.body.updates.some((u: { photoUrl: string | null }) => u.photoUrl === 'http://api.test/files/seepage.jpg')).toBe(true);
  });
});

describe('whether a resident uses the app', () => {
  it('is true once they have signed in, and false for someone the office just registered', async () => {
    const flats = (await t.call('GET', `${A()}/units`, { token: vpm })).body as { id: string; code: string; members: unknown[] }[];
    const empty = flats.find(f => !f.members.length) ?? flats[0]!;
    expect((await t.call('POST', `${A()}/units/${empty.id}/members`, { token: vpm, body: { name: 'Meera Nair', phone: '9123456780', role: 'Tenant' } })).status).toBe(201);
    const people = (await t.call('GET', `${A()}/users`, { token: vpm })).body as { name: string; appActive: boolean }[];
    expect(people.find(p => p.name === 'Ananya Iyer')?.appActive).toBe(true);
    expect(people.find(p => p.name === 'Meera Nair')?.appActive).toBe(false);
  });
});

/* the calls the manager's phone makes, exactly as it makes them */
describe('what the manager’s app sends', () => {
  const day = (n: number) => new Date(Date.parse(todayIst() + 'T00:00:00Z') + n * 86_400_000).toISOString().slice(0, 10);

  it('publishes an event at an Indian time', async () => {
    const e = await t.call('POST', `${A()}/events`, { token: vpm, body: { title: 'Diwali get-together', description: '', location: 'Clubhouse lawn', startsAt: `${day(3)}T18:00:00+05:30`, minutes: 90, capacity: 120 } });
    expect(e.status).toBe(201);
    expect(new Date(e.body.startsAt).toISOString()).toBe(`${day(3)}T12:30:00.000Z`);
  });

  it('reads the society’s contacts and searches it', async () => {
    const dir = await t.call('GET', `${A()}/directory`, { token: vpm });
    expect(dir.status).toBe(200);
    expect(Array.isArray(dir.body)).toBe(true);
    const flats = (await t.call('GET', `${A()}/units`, { token: vpm })).body as { code: string }[];
    const hits = await t.call('GET', `${A()}/search?q=${encodeURIComponent(flats[0]!.code)}`, { token: vpm });
    expect(hits.status).toBe(200);
    expect((hits.body as { kind: string; label: string }[]).some(h => h.kind === 'Flat' && h.label === flats[0]!.code)).toBe(true);
  });

  it('has the assistant draft an invitation', async () => {
    const d = await t.call('POST', `${A()}/assistant/draft`, { token: vpm, body: { kind: 'Meeting invitation', details: 'Diwali get-together on the lawn, Sunday evening' } });
    expect(d.status).toBe(200);
    expect(d.body.title.length).toBeGreaterThan(0);
    expect(d.body.body.length).toBeGreaterThan(0);
  });

  it('reads eight weeks back for past visits, and plans an extra visit', async () => {
    const back = await t.call('GET', `${A()}/site-visits?days=56&from=${day(-56)}`, { token: vpm });
    expect(back.status).toBe(200);
    expect(back.body.days.every((d: { date: string }) => d.date >= day(-56))).toBe(true);
    const extra = await t.call('PUT', `${A()}/site-visits/days/${day(9)}`, { token: vpm, body: { start: '15:00', end: '17:00', note: 'Lift inspection with the AMC vendor', status: 'Planned' } });
    expect(extra.status).toBe(200);
    const board = (await t.call('GET', `${A()}/site-visits?days=14`, { token: vpm })).body.days as { date: string; note: string; start: string }[];
    expect(board.find(d => d.date === day(9))).toMatchObject({ note: 'Lift inspection with the AMC vendor', start: '15:00' });
  });
});
