import { and, eq, like, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { associations, issues, notifications, staffRoles, users, vpmManagers } from '../src/db/schema.js';
import { DEMO } from '../src/db/seed.js';
import { todayIst } from '../src/routes/sitevisits.js';
import { climbComplaints } from '../src/lib/tat.js';
import { SOCIETIES_MAX, TEAM_MAX } from '../src/lib/vpm.js';
import { testApp } from './helpers.js';

// Each property manager reports to a Trinize manager, who looks after at most TEAM_MAX of them and gets their visit reports
// and the complaints in their societies that climb to Level 2. With nobody named, the Complaints TAT list gets them.
let t: Awaited<ReturnType<typeof testApp>>;
let op: string, opId: string, vpm: string, vpmId: string, resident: string, leadId: string;
const LEAD = 'asha.lead@trinize.test';
beforeAll(async () => {
  t = await testApp();
  op = (await t.staffIn(DEMO.operatorEmail, DEMO.operatorPassword)).accessToken;
  opId = (await t.db.select({ id: users.id }).from(users).where(eq(users.email, DEMO.operatorEmail)))[0]!.id;
  vpm = (await t.signIn(DEMO.vpmPhone)).accessToken;
  resident = (await t.signIn(DEMO.residentPhone)).accessToken;
  vpmId = (await t.db.select({ id: staffRoles.userId }).from(staffRoles).where(and(eq(staffRoles.role, 'vpm'), eq(staffRoles.associationId, t.associationId))))[0]!.id;
  const made = await t.call('POST', '/v1/ops/operators', { token: op, body: { name: 'Asha Lead', email: LEAD, password: 'Lead@2026-strong', title: 'Area manager' } });
  expect(made.status).toBe(201);
  leadId = made.body.id ?? (await t.db.select({ id: users.id }).from(users).where(eq(users.email, LEAD)))[0]!.id;
  // the Complaints TAT list names the console's own operator at Level 2, so the fallback can be told apart
  expect((await t.call('PUT', '/v1/ops/tat', { token: op, body: { hours: { l1: 3, l2: 5 }, levels: [{ level: 2, name: 'Manager', userIds: [opId] }, { level: 3, name: 'COO', userIds: [opId] }] } })).status).toBe(200);
});
afterAll(() => t.close());

const mine = async () => (await t.call('GET', '/v1/ops/vpms', { token: op })).body.find((v: { id: string }) => v.id === vpmId);
const setBoss = (managerId: string | null, id = vpmId) => t.call('PUT', `/v1/ops/vpms/${id}/manager`, { token: op, body: { managerId } });
/** finish a visit three days ago with a report, and say who was told */
const reportGoesTo = async (report: string) => {
  const day = new Date(Date.parse(todayIst() + 'T00:00:00Z') - 3 * 86_400_000).toISOString().slice(0, 10);
  await t.db.execute(sql`delete from site_visits where association_id = ${t.associationId} and date = ${day}`);
  await t.db.execute(sql`insert into site_visits (association_id, date, start, "end", status, checked_in_at) values (${t.associationId}, ${day}, '09:00', '11:00', 'Planned', ${day + 'T09:00:00+05:30'}::timestamptz)`);
  const out = await t.call('POST', `/v1/admin/${t.associationId}/site-visits/days/${day}/check-out`, { token: vpm, body: { report } });
  expect(out.status).toBe(200);
  const told = await t.db.select({ userId: notifications.userId }).from(notifications).where(like(notifications.body, report.slice(0, 30) + '%'));
  return new Set(told.map(n => n.userId));
};

describe('who a property manager reports to', () => {
  it('starts with nobody, and only an operator can name a Trinize team member', async () => {
    expect((await mine()).manager).toBeNull();
    expect((await setBoss(vpmId)).status).toBe(400); // a property manager can't manage themselves — or anyone
    const vpmSays = await t.call('PUT', `/v1/ops/vpms/${vpmId}/manager`, { token: vpm, body: { managerId: leadId } });
    expect(vpmSays.status).toBeGreaterThanOrEqual(401);
    const r = await setBoss(leadId);
    expect(r.status).toBe(200);
    expect(r.body.manager).toEqual({ id: leadId, name: 'Asha Lead' });
    expect((await mine()).manager).toEqual({ id: leadId, name: 'Asha Lead' });
  });

  it(`refuses a ${TEAM_MAX + 1}th property manager for one manager`, async () => {
    // fill Asha's team: the rest of its places, with Imran already on it
    for (let n = 0; n < TEAM_MAX - 1; n++) {
      const [u] = await t.db.insert(users).values({ name: `Team PM ${n}`, phone: `70000000${String(n).padStart(2, '0')}` }).returning();
      await t.db.insert(staffRoles).values({ userId: u!.id, associationId: null, role: 'vpm', title: 'Property Manager' });
      await t.db.insert(vpmManagers).values({ vpmId: u!.id, managerId: leadId });
    }
    // re-saving someone already on the team is fine when it is full
    expect((await setBoss(leadId)).status).toBe(200);
    // one more is not
    const [extra] = await t.db.insert(users).values({ name: 'One too many', phone: '7000000099' }).returning();
    await t.db.insert(staffRoles).values({ userId: extra!.id, associationId: null, role: 'vpm', title: 'Property Manager' });
    const full = await setBoss(leadId, extra!.id);
    expect(full.status).toBe(409);
    expect(full.body.error.code).toBe('team_full');
    expect(full.body.error.message).toContain(`${TEAM_MAX} property managers`);
    // free a place and it fits
    const someone = (await t.db.select({ id: users.id }).from(users).where(eq(users.phone, '7000000000')))[0]!.id;
    expect((await setBoss(null, someone)).status).toBe(200);
    expect((await setBoss(leadId, extra!.id)).status).toBe(200);
  });

  it('sends the visit report to the property manager’s own manager, else to the Complaints TAT Level 2', async () => {
    const withBoss = await reportGoesTo('Pump room checked, pressure valve replaced and water normal — with a manager.');
    expect(withBoss.has(leadId)).toBe(true);
    expect(withBoss.has(vpmId)).toBe(false);
    expect((await setBoss(null)).status).toBe(200);
    expect((await mine()).manager).toBeNull();
    const without = await reportGoesTo('Lift lobby and terrace door checked, all fine — without a manager now.');
    expect(without.has(leadId)).toBe(false);
    expect(without.has(opId)).toBe(true);
  });

  it('escalates a complaint at Level 2 to that manager, and back to the list when nobody is named', async () => {
    const raise = async (title: string) => (await t.call('POST', '/v1/issues', { token: resident, body: { title, category: 'Plumbing', location: 'My flat', priority: 'Medium', via: 'form' } })).body.ref as string;
    const age = (ref: string) => t.db.update(issues).set({ createdAt: new Date(Date.now() - 4 * 3600e3) }).where(and(eq(issues.associationId, t.associationId), eq(issues.number, Number(ref.slice(4)))));

    expect((await setBoss(leadId)).status).toBe(200);
    const one = await raise('Bathroom tap leaking all night');
    await age(one);
    t.messenger.sent.length = 0;
    await climbComplaints(t.db, t.messenger);
    expect(t.messenger.sent.filter(m => m.subject.includes(one)).map(m => m.to)).toEqual([LEAD]);

    expect((await setBoss(null)).status).toBe(200);
    const two = await raise('Kitchen drain smells');
    await age(two);
    t.messenger.sent.length = 0;
    await climbComplaints(t.db, t.messenger);
    expect(t.messenger.sent.filter(m => m.subject.includes(two)).map(m => m.to)).toEqual([DEMO.operatorEmail]);
  });

  it('lets go of the link when the manager leaves the Trinize team or the property manager is removed', async () => {
    expect((await setBoss(leadId)).status).toBe(200);
    expect((await t.call('DELETE', `/v1/ops/operators/${leadId}`, { token: op })).status).toBe(204);
    expect(await t.db.select().from(vpmManagers).where(eq(vpmManagers.managerId, leadId))).toHaveLength(0);
    expect((await mine()).manager).toBeNull();
    // someone who has left can't be named again
    expect((await setBoss(leadId)).status).toBe(400);

    const [u] = await t.db.insert(users).values({ name: 'Leaving PM', phone: '7000000088' }).returning();
    await t.db.insert(staffRoles).values({ userId: u!.id, associationId: null, role: 'vpm', title: 'Property Manager' });
    await t.db.insert(vpmManagers).values({ vpmId: u!.id, managerId: opId });
    expect((await t.call('DELETE', `/v1/ops/vpms/${u!.id}`, { token: op })).status).toBe(204);
    expect(await t.db.select().from(vpmManagers).where(eq(vpmManagers.vpmId, u!.id))).toHaveLength(0);
  });
});

describe('how many societies one property manager looks after', () => {
  it(`refuses more than ${SOCIETIES_MAX}, when creating and when reassigning`, async () => {
    const made = await t.db.insert(associations).values(Array.from({ length: SOCIETIES_MAX + 1 }, (_, n) => ({ name: `Limit Society ${n}`, short: `Limit ${n}`, city: 'Bengaluru' }))).returning();
    const all = made.map(a => a.id), allowed = all.slice(0, SOCIETIES_MAX);
    const body = { name: 'Busy PM', phone: '7000000077' };

    const tooMany = await t.call('POST', '/v1/ops/vpms', { token: op, body: { ...body, associationIds: all } });
    expect(tooMany.status).toBe(409);
    expect(tooMany.body.error.code).toBe('too_many_societies');
    expect(tooMany.body.error.message).toContain(`${SOCIETIES_MAX} at most`);
    // nothing was created by the refused request
    expect(await t.db.select().from(users).where(eq(users.phone, body.phone))).toHaveLength(0);

    const ok = await t.call('POST', '/v1/ops/vpms', { token: op, body: { ...body, associationIds: allowed } });
    expect(ok.status).toBe(201);
    expect(ok.body.societies).toHaveLength(SOCIETIES_MAX);

    const grow = await t.call('PUT', `/v1/ops/vpms/${ok.body.id}/societies`, { token: op, body: { associationIds: all } });
    expect(grow.status).toBe(409);
    expect(grow.body.error.code).toBe('too_many_societies');
    // they keep the societies they had
    expect(await t.db.select().from(staffRoles).where(and(eq(staffRoles.userId, ok.body.id), eq(staffRoles.role, 'vpm')))).toHaveLength(SOCIETIES_MAX);
  });
});
