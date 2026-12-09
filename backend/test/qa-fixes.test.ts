import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pushTokens, visits } from '../src/db/schema.js';
import { GATE_DEMO } from '../src/db/seed-gate.js';
import { DEMO } from '../src/db/seed.js';
import { memoryPusher } from '../src/lib/push.js';
import { remindParcels } from '../src/lib/overstay.js';
import { visitAlerts } from '../src/db/schema.js';
import { testApp, withoutManager } from './helpers.js';

/* The 19 Nov QA review's findings, each checked through the API the apps use. */

const pusher = memoryPusher();
let t: Awaited<ReturnType<typeof testApp>>;
let resident = '', residentRefresh = '', neighbour = '', admin = '', guard = '', home = '';
const A = (p: string) => `/v1/admin/${t.associationId}${p}`;
const tick = () => new Promise(r => setTimeout(r, 30)); // pushes leave just after the request that caused them

beforeAll(async () => {
  t = await testApp({ pusher });
  const s = await t.signIn(DEMO.residentPhone);
  resident = s.accessToken; residentRefresh = s.refreshToken;
  neighbour = (await t.signIn('9900112233')).accessToken; // Rohit, another flat
  admin = (await t.staffIn()).accessToken;
  guard = (await t.signIn(GATE_DEMO.guardPhone)).accessToken;
  home = (await t.call('GET', '/v1/gate/units?q=1108', { token: guard })).body[0].id;
});
afterAll(() => t.close());

describe('A-11 · "internal notes exist" only when they do', () => {
  it('tells the resident that notes exist, never what they say', async () => {
    const made = (await t.call('POST', '/v1/issues', { token: resident, body: { title: 'Kitchen tap dripping', category: 'Plumbing', location: 'My flat (T4-1108)', priority: 'Low', via: 'form' } })).body;
    expect((await t.call('GET', `/v1/issues/${made.ref}`, { token: resident })).body).toMatchObject({ hasInternalNotes: false });
    expect((await t.call('POST', A(`/issues/${made.ref}/notes`), { token: admin, body: { text: 'Owner asked us not to enter before 10.' } })).status).toBeLessThan(300);
    const seen = (await t.call('GET', `/v1/issues/${made.ref}`, { token: resident })).body;
    expect(seen.hasInternalNotes).toBe(true);
    expect(seen.internalNotes).toBeUndefined();
    expect(JSON.stringify(seen)).not.toContain('before 10');
    // the office still gets the notes themselves
    expect((await t.call('GET', A(`/issues/${made.ref}`), { token: admin })).body.internalNotes[0]).toMatchObject({ text: 'Owner asked us not to enter before 10.' });
  });
});

describe('A-12 · the same problem, already open', () => {
  it('shows an open common-area request on the same equipment, without who raised it', async () => {
    const made = (await t.call('POST', '/v1/issues/common', { token: neighbour, body: { title: 'Streetlight near Gate 2 not working', category: 'Electrical', asset: 'Corridor lights', location: 'Gate / external', priority: 'Medium' } })).body;
    const q = '/v1/issues/similar?scope=common&category=Electrical&asset=' + encodeURIComponent('Corridor lights');
    const found = (await t.call('GET', q, { token: resident })).body as { ref: string; mine: boolean }[];
    expect(found.find(f => f.ref === made.ref)).toMatchObject({ mine: false, title: 'Streetlight near Gate 2 not working', status: 'Submitted' });
    expect(JSON.stringify(found)).not.toMatch(/Rohit|reporter|T\d-\d{4}/);
    // the one who raised it sees it as theirs
    expect((await t.call('GET', q, { token: neighbour })).body.find((f: { ref: string }) => f.ref === made.ref)).toMatchObject({ mine: true });
  });

  it('inside a flat: only the resident’s own requests, never a neighbour’s', async () => {
    const theirs = (await t.call('POST', '/v1/issues', { token: neighbour, body: { title: 'Geyser not heating', category: 'Electrical', location: 'My flat', priority: 'Medium', via: 'form' } })).body;
    const found = (await t.call('GET', '/v1/issues/similar?scope=unit&category=Electrical', { token: resident })).body as { ref: string; mine: boolean }[];
    expect(found.map(f => f.ref)).not.toContain(theirs.ref);
    expect(found.every(f => f.mine)).toBe(true);
  });

  it('is for residents only, and checks what it is asked', async () => {
    expect((await t.call('GET', '/v1/issues/similar?scope=unit&category=Electrical', { token: guard })).status).toBe(403);
    expect((await t.call('GET', '/v1/issues/similar?scope=common&category=Gardening', { token: resident })).status).toBe(400);
  });
});

describe('A-21 · a mistaken "Mark exit" can be taken back', () => {
  const inside = async (name: string) => {
    const made = (await t.call('POST', '/v1/gate/visits', { token: guard, body: { visitorType: 'Guest', name, phone: '98111' + String(Date.now()).slice(-5), unitId: home } })).body;
    await t.call('POST', `/v1/visits/${made.id}/decision`, { token: resident, body: { decision: 'approve' } });
    expect((await t.call('POST', `/v1/gate/visits/${made.id}/enter`, { token: guard })).body.status).toBe('Inside');
    return made.id as string;
  };

  it('by the guard who marked it, straight away', async () => {
    const id = await inside('Meena Rao');
    expect((await t.call('POST', `/v1/gate/visits/${id}/exit`, { token: guard })).body.status).toBe('Left');
    const back = (await t.call('POST', `/v1/gate/visits/${id}/exit/undo`, { token: guard })).body;
    expect(back).toMatchObject({ status: 'Inside', exitedAt: null });
    // and the real exit later still works
    expect((await t.call('POST', `/v1/gate/visits/${id}/exit`, { token: guard })).body.status).toBe('Left');
  });

  it('not after two minutes, and not by anyone but a guard', async () => {
    const id = await inside('Suresh Pai');
    await t.call('POST', `/v1/gate/visits/${id}/exit`, { token: guard });
    expect((await t.call('POST', `/v1/gate/visits/${id}/exit/undo`, { token: resident })).status).toBe(403);
    await t.db.update(visits).set({ exitedAt: sql`now() - interval '3 minutes'` }).where(eq(visits.id, id));
    expect((await t.call('POST', `/v1/gate/visits/${id}/exit/undo`, { token: guard })).body.error.code).toBe('too_late');
  });
});

describe('A-06 · an emergency typed to the assistant', () => {
  it('“lift mein phas gaye hain, help karo” gets SOS first, the numbers, and no “Report an issue”', async () => {
    const r = (await t.call('POST', '/v1/assistant/chat', { token: resident, body: { text: 'lift mein phas gaye hain, help karo' } })).body;
    expect(r.sos).toBe(true);
    expect(r.calls.map((c: [string, string]) => c[1])).toContain('112');
    expect(r.chips ?? []).not.toContain('Report an issue');
  });
});

describe('A-02 · a push to the phone with each notification', () => {
  it('registers this phone, pushes plain words (never the message), and stops after sign-out', async () => {
    const token = 'ExponentPushToken[qa-test-phone-0001]';
    expect((await t.call('PUT', '/v1/me/push-token', { token: resident, body: { token: 'not-a-token', platform: 'android' } })).status).toBe(400);
    expect((await t.call('PUT', '/v1/me/push-token', { token: resident, body: { token, platform: 'android' } })).status).toBe(204);
    // registering again (the app does, on every start) keeps one row
    expect((await t.call('PUT', '/v1/me/push-token', { token: resident, body: { token, platform: 'android' } })).status).toBe(204);
    expect(await t.db.select().from(pushTokens).where(eq(pushTokens.token, token))).toHaveLength(1);

    // someone at the gate for the flat: always pushed, quiet hours or not
    pusher.sent.length = 0;
    await t.call('POST', '/v1/gate/visits', { token: guard, body: { visitorType: 'Guest', name: 'Kavya Shetty', phone: '9811100001', unitId: home } });
    await tick();
    const mine = pusher.sent.filter(m => m.to === token);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ title: 'Trinize', body: 'Someone is at the gate for you', data: { kind: 'visitors' } });
    expect(mine[0]!.data.href).toMatch(/^\/gate\//);
    expect(JSON.stringify(mine[0])).not.toContain('Kavya'); // the lock screen never names anyone

    // signing out with the token: no more pushes to this phone
    expect((await t.call('POST', '/v1/auth/logout', { body: { refreshToken: residentRefresh, pushToken: token } })).status).toBe(204);
    expect(await t.db.select().from(pushTokens).where(eq(pushTokens.token, token))).toHaveLength(0);
    pusher.sent.length = 0;
    await t.call('POST', '/v1/gate/visits', { token: guard, body: { visitorType: 'Guest', name: 'Nikhil Rao', phone: '9811100002', unitId: home } });
    await tick();
    expect(pusher.sent.filter(m => m.to === token)).toHaveLength(0);
  });

  it('a token can only be removed by the person it belongs to', async () => {
    const token = 'ExponentPushToken[qa-test-phone-0002]';
    await t.call('PUT', '/v1/me/push-token', { token: neighbour, body: { token, platform: 'ios' } });
    expect((await t.call('DELETE', '/v1/me/push-token', { token: admin, body: { token } })).status).toBe(204);
    expect(await t.db.select().from(pushTokens).where(and(eq(pushTokens.token, token)))).toHaveLength(1);
  });
});

describe('S-06 · a parcel left at the gate is not forgotten', () => {
  it('reminds the flat after four hours, then once a day, and the office from the second day', async () => {
    const made = (await t.call('POST', '/v1/gate/visits', { token: guard, body: { visitorType: 'Delivery', name: 'Courier', partner: 'Amazon', deliveryType: 'Courier', unitId: home } })).body;
    expect((await t.call('POST', `/v1/visits/${made.id}/decision`, { token: resident, body: { decision: 'gate' } })).body.status).toBe('AtGate');
    expect((await t.call('POST', `/v1/gate/visits/${made.id}/keep`, { token: guard })).status).toBe(200);
    const titles = async (token: string) => ((await t.call('GET', '/v1/notifications', { token })).body as { title: string }[]).map(n => n.title);

    // not yet: kept just now
    expect(await remindParcels(t.db)).toBe(0);
    await t.db.update(visits).set({ keptAt: sql`now() - interval '5 hours'` }).where(eq(visits.id, made.id));
    expect(await remindParcels(t.db)).toBe(1);
    expect(await titles(resident)).toContain('Your Amazon courier parcel is still at Main gate');
    // once a day, not every run
    expect(await remindParcels(t.db)).toBe(0);
    // two days on: the flat again, and the office
    await t.db.update(visits).set({ keptAt: sql`now() - interval '50 hours'` }).where(eq(visits.id, made.id));
    await t.db.update(visitAlerts).set({ sentAt: sql`now() - interval '25 hours'` }).where(eq(visitAlerts.visitId, made.id));
    expect(await remindParcels(t.db)).toBe(1);
    expect((await titles(admin)).some(x => x.startsWith('Parcel uncollected for 2 days: T4-1108'))).toBe(true);
    // and not forever: past five days it is left to the office
    await t.db.update(visits).set({ keptAt: sql`now() - interval '6 days'` }).where(eq(visits.id, made.id));
    await t.db.update(visitAlerts).set({ sentAt: sql`now() - interval '25 hours'` }).where(eq(visitAlerts.visitId, made.id));
    expect(await remindParcels(t.db)).toBe(0);
  });
});

describe('S-04 · the committee sees the whole discussion feed', () => {
  // an ordinary post goes straight up in a society with no property manager — put the manager back afterwards
  let restore = async () => {};
  beforeAll(async () => { restore = await withoutManager(t); });
  afterAll(async () => { await restore(); });
  it('lists ordinary posts, hides one with a reason (logged, author told), and puts it back', async () => {
    // the author follows discussions (off by default) — that is how moderation decisions reach them too
    expect((await t.call('PUT', '/v1/settings', { token: neighbour, body: { notif: { discussions: true } } })).status).toBeLessThan(300);
    const made = (await t.call('POST', '/v1/posts', { token: neighbour, body: { text: 'Lost cat near Tower 2\nGrey tabby, answers to Mishti.', confirm: false } })).body;
    const feed = (await t.call('GET', A('/posts'), { token: admin })).body as { ref: string; state: string; title: string; by: string }[];
    expect(feed.find(p => p.ref === made.ref)).toMatchObject({ state: 'published', title: 'Lost cat near Tower 2' });

    // a reason is required
    expect((await t.call('POST', A(`/posts/${made.ref}/visibility`), { token: admin, body: { visible: false, reason: '' } })).status).toBe(400);
    // residents can't use it
    expect((await t.call('POST', A(`/posts/${made.ref}/visibility`), { token: resident, body: { visible: false, reason: 'not mine' } })).status).toBe(403);

    expect((await t.call('POST', A(`/posts/${made.ref}/visibility`), { token: admin, body: { visible: false, reason: 'Privacy — shows a neighbour’s door number' } })).body).toMatchObject({ state: 'hidden' });
    expect(((await t.call('GET', '/v1/posts', { token: resident })).body as { ref: string }[]).map(p => p.ref)).not.toContain(made.ref);
    const log = (await t.call('GET', A('/audit'), { token: admin })).body as { action: string }[];
    expect(log.some(l => l.action === `discussion ${made.ref} hidden · reason: “Privacy — shows a neighbour’s door number”`)).toBe(true);
    const told = (await t.call('GET', '/v1/notifications', { token: neighbour })).body as { title: string }[];
    expect(told[0]).toMatchObject({ title: 'Update on your discussion post' });

    expect((await t.call('POST', A(`/posts/${made.ref}/visibility`), { token: admin, body: { visible: true, reason: 'Door number edited out' } })).body).toMatchObject({ state: 'published' });
    expect(((await t.call('GET', A('/posts?state=hidden'), { token: admin })).body as { ref: string }[]).map(p => p.ref)).not.toContain(made.ref);
  });
});

describe('S-10 · the gate’s own actions are in the society’s record', () => {
  it('a let-in and an exit each write an audit line', async () => {
    const made = (await t.call('POST', '/v1/gate/visits', { token: guard, body: { visitorType: 'Guest', name: 'Audit Visitor', phone: '9811100009', unitId: home } })).body;
    await t.call('POST', `/v1/visits/${made.id}/decision`, { token: resident, body: { decision: 'approve' } });
    await t.call('POST', `/v1/gate/visits/${made.id}/enter`, { token: guard });
    await t.call('POST', `/v1/gate/visits/${made.id}/exit`, { token: guard });
    const log = ((await t.call('GET', A('/audit'), { token: admin })).body as { action: string }[]).map(l => l.action);
    expect(log).toContain('let in Audit Visitor at Main gate');
    expect(log).toContain('Audit Visitor left through Main gate');
  });
});
