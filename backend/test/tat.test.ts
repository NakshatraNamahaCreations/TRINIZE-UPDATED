import { and, eq, like } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { issues, issueTat, notifications, staffRoles, users } from '../src/db/schema.js';
import { DEMO } from '../src/db/seed.js';
import { climbComplaints } from '../src/lib/tat.js';
import { testApp } from './helpers.js';

// The complaint TAT ladder: L1 property manager (3 h) → L2 manager (next 5 h) → L3 COO at 8 h, until action is underway
let t: Awaited<ReturnType<typeof testApp>>;
let resident: string, admin: string, vpm: string, op: string, opId: string, vpmId: string;
beforeAll(async () => {
  t = await testApp();
  resident = (await t.signIn(DEMO.residentPhone)).accessToken;
  admin = (await t.staffIn()).accessToken;
  vpm = (await t.signIn(DEMO.vpmPhone)).accessToken;
  op = (await t.staffIn(DEMO.operatorEmail, DEMO.operatorPassword)).accessToken;
  opId = (await t.db.select({ id: users.id }).from(users).where(eq(users.email, DEMO.operatorEmail)))[0]!.id;
  vpmId = (await t.db.select({ id: staffRoles.userId }).from(staffRoles).where(and(eq(staffRoles.role, 'vpm'), eq(staffRoles.associationId, t.associationId))))[0]!.id;
});
afterAll(async () => { await t.close(); });

const raise = async (title: string) => (await t.call('POST', '/v1/issues', { token: resident, body: { title, category: 'Plumbing', location: 'My flat', priority: 'Medium', via: 'form' } })).body.ref as string;
const staffView = async (ref: string) => (await t.call('GET', `/v1/admin/${t.associationId}/issues/${ref}`, { token: admin })).body;
const idOf = async (ref: string) => (await t.db.select({ id: issues.id }).from(issues).where(and(eq(issues.associationId, t.associationId), eq(issues.number, Number(ref.slice(4))))))[0]!.id;
const age = async (ref: string, hours: number) => t.db.update(issues).set({ createdAt: new Date(Date.now() - hours * 3600e3) }).where(eq(issues.id, await idOf(ref)));
const tatRow = async (ref: string) => (await t.db.select().from(issueTat).where(eq(issueTat.issueId, await idOf(ref))))[0];
const move = (ref: string, body: object) => t.call('POST', `/v1/admin/${t.associationId}/issues/${ref}/status`, { token: admin, body });

describe('complaint TAT ladder', () => {
  it('the operator names the Manager and COO and can change the hours', async () => {
    const before = (await t.call('GET', '/v1/ops/tat', { token: op })).body;
    expect(before.settings.hours).toEqual({ l1: 3, l2: 5 });
    expect(before.settings.levels.map((l: { name: string }) => l.name)).toEqual(['Manager', 'Chief Operating Officer (COO)']);
    const saved = await t.call('PUT', '/v1/ops/tat', { token: op, body: { hours: { l1: 3, l2: 5 }, levels: [{ level: 3, name: 'Chief Operating Officer (COO)', userIds: [opId] }, { level: 2, name: 'Manager', userIds: [opId] }] } });
    expect(saved.status).toBe(200);
    expect(saved.body.levels.map((l: { level: number }) => l.level)).toEqual([2, 3]);
    // only Trinize people can be named, and only an operator can change it
    expect((await t.call('PUT', '/v1/ops/tat', { token: op, body: { hours: { l1: 3, l2: 5 }, levels: [{ level: 2, name: 'Manager', userIds: [vpmId] }, { level: 3, name: 'COO', userIds: [] }] } })).status).toBe(404);
    expect((await t.call('GET', '/v1/ops/tat', { token: admin })).status).toBe(403);
  });

  it('a new complaint starts at Level 1 with the property manager; residents never see the ladder', async () => {
    const ref = await raise('Kitchen sink blocked');
    const x = await staffView(ref);
    expect(x.tat).toMatchObject({ level: 1, name: 'Property Manager', breached: false, actioned: false });
    expect(x.tat.names).toEqual(['Property Manager', 'Manager', 'Chief Operating Officer (COO)']);
    // the manager's home cards carry it too (a new complaint nobody has picked up is one of them)
    const home = (await t.call('GET', '/v1/vpm/me', { token: vpm })).body;
    expect(home.attention.find((a: { ref: string }) => a.ref === ref)?.tat).toMatchObject({ level: 1, actioned: false });
    expect(new Date(x.tat.nextAt).getTime() - Date.now()).toBeGreaterThan(2.9 * 3600e3);
    const mine = (await t.call('GET', `/v1/issues/${ref}`, { token: resident })).body;
    expect(mine.tat).toBeUndefined();
  });

  it('climbs to Level 2 after 3 hours and to Level 3 (TAT breached) at 8, telling the right people once', async () => {
    const ref = await raise('Water seeping through the wall');
    // acknowledging it is not action: it still climbs
    await move(ref, { to: 'Acknowledged' });
    await age(ref, 4);
    t.messenger.sent.length = 0;
    expect(await climbComplaints(t.db, t.messenger)).toBeGreaterThanOrEqual(1);
    let x = await staffView(ref);
    expect(x.tat).toMatchObject({ level: 2, name: 'Manager', breached: false, actioned: false });
    const l2 = t.messenger.sent.find(m => m.subject.includes(ref));
    expect(l2?.to).toBe(DEMO.operatorEmail);
    expect(l2?.subject).toMatch(/^Escalated · Level 2/);
    const told = await t.db.select().from(notifications).where(and(eq(notifications.userId, vpmId), like(notifications.title, `${ref} escalated to Level 2%`)));
    expect(told).toHaveLength(1);

    await age(ref, 9);
    await climbComplaints(t.db, t.messenger);
    x = await staffView(ref);
    expect(x.tat).toMatchObject({ level: 3, name: 'Chief Operating Officer (COO)', breached: true, nextAt: null });
    expect(t.messenger.sent.some(m => m.subject.startsWith('SLA breached · Level 3') && m.subject.includes(ref))).toBe(true);
    const listed = (await t.call('GET', '/v1/ops/tat', { token: op })).body.escalated;
    expect(listed.find((e: { ref: string }) => e.ref === ref)).toMatchObject({ level: 3, society: expect.any(String) });

    // nothing is repeated on the next run
    const sent = t.messenger.sent.length;
    await climbComplaints(t.db, t.messenger);
    expect(t.messenger.sent.length).toBe(sent);

    // action at last: it stops, stays marked breached, and leaves the escalated list
    const plumber = (await t.call('GET', `/v1/admin/${t.associationId}/vendors`, { token: admin })).body.find((v: { name: string }) => v.name === 'Sunrise Plumbing Co.');
    await move(ref, { to: 'Assigned', vendorId: plumber.id });
    x = await staffView(ref);
    expect(x.tat).toMatchObject({ level: 3, breached: true, actioned: true });
    expect(x.tat.actionAt).toBeTruthy();
    expect((await t.call('GET', '/v1/ops/tat', { token: op })).body.escalated.some((e: { ref: string }) => e.ref === ref)).toBe(false);
  });

  it('a complaint actioned in time never climbs, however old it gets', async () => {
    const ref = await raise('Tap dripping');
    await move(ref, { to: 'Acknowledged' });
    await move(ref, { to: 'On Hold', note: 'Waiting for a washer' });
    // it was put on hold an hour after it came in, 30 hours ago
    await age(ref, 30);
    await t.db.update(issueTat).set({ actionAt: new Date(Date.now() - 29 * 3600e3) }).where(eq(issueTat.issueId, await idOf(ref)));
    const sent = t.messenger.sent.length;
    await climbComplaints(t.db, t.messenger);
    const x = await staffView(ref);
    expect(x.tat).toMatchObject({ level: 1, breached: false, actioned: true });
    expect(t.messenger.sent.length).toBe(sent);
  });

  it('a complaint actioned by a path that didn’t say so is caught before it can climb', async () => {
    const ref = await raise('Bathroom exhaust fan noisy');
    await t.db.update(issues).set({ status: 'In Progress' }).where(eq(issues.id, await idOf(ref)));
    await age(ref, 10);
    await climbComplaints(t.db, t.messenger);
    const row = await tatRow(ref);
    expect(row!.level).toBe(1);
    expect(row!.actionAt).toBeTruthy();
  });

  it('putting a complaint on the property manager’s visit is action: the clock stops', async () => {
    const ref = await raise('Balcony railing loose');
    const tomorrow = new Date(Date.now() + 86400e3 + 5.5 * 3600e3).toISOString().slice(0, 10);
    const put = await t.call('POST', `/v1/admin/${t.associationId}/site-visits/items`, { token: vpm, body: { date: tomorrow, title: 'Check the balcony railing', kind: 'Follow-up', issueRef: ref } });
    expect(put.status).toBe(201);
    expect((await tatRow(ref))?.actionAt).toBeTruthy();
    await age(ref, 9);
    const sent = t.messenger.sent.length;
    await climbComplaints(t.db, t.messenger);
    expect(t.messenger.sent.length).toBe(sent);
    expect((await staffView(ref)).tat).toMatchObject({ actioned: true });
    expect((await tatRow(ref))!.level).toBe(1); // never climbed
  });
});
