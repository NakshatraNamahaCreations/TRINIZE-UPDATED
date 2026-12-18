import { and, eq, notInArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { associations, staffRoles, supportTickets, users } from '../src/db/schema.js';
import { DEMO } from '../src/db/seed.js';
import { testApp } from './helpers.js';

// A Trinize team member with a limited role and property managers reporting to them sees only the societies those
// property managers run — in every list, and on every route that names a society. A super admin sees everything.
let t: Awaited<ReturnType<typeof testApp>>;
let op: string, lead: string, vpm: string, vpmId: string, leadId: string, mine: string, other: string, team: string[];
const LEAD = { email: 'kiran.lead@trinize.test', password: 'Lead@2026-strong' };
beforeAll(async () => {
  t = await testApp();
  op = (await t.staffIn(DEMO.operatorEmail, DEMO.operatorPassword)).accessToken;
  vpm = (await t.signIn(DEMO.vpmPhone)).accessToken;
  mine = t.associationId;
  vpmId = (await t.db.select({ id: staffRoles.userId }).from(staffRoles).where(and(eq(staffRoles.role, 'vpm'), eq(staffRoles.associationId, mine))))[0]!.id;
  // every society Imran runs is the team's; another society is not
  team = (await t.db.select({ id: staffRoles.associationId }).from(staffRoles).where(and(eq(staffRoles.role, 'vpm'), eq(staffRoles.userId, vpmId)))).map(r => r.id!).sort();
  other = (await t.db.select({ id: associations.id }).from(associations).where(notInArray(associations.id, team)).limit(1))[0]!.id;
  const made = await t.call('POST', '/v1/ops/operators', { token: op, body: { name: 'Kiran Lead', title: 'Area manager', sections: ['managers', 'issues'], ...LEAD } });
  expect(made.status).toBe(201);
  leadId = (await t.db.select({ id: users.id }).from(users).where(eq(users.email, LEAD.email)))[0]!.id;
  lead = (await t.staffIn(LEAD.email, LEAD.password)).accessToken;
});
afterAll(() => t.close());

const ids = (list: { id: string }[]) => list.map(x => x.id).sort();

describe('a team manager sees only their team’s societies', () => {
  it('sees the whole portfolio while nobody reports to them', async () => {
    const all = (await t.call('GET', '/v1/ops/bootstrap', { token: op })).body;
    const before = (await t.call('GET', '/v1/ops/bootstrap', { token: lead })).body;
    expect(ids(before.associations)).toEqual(ids(all.associations));
    expect(before.me.team).toBeNull();
  });

  it('once a property manager reports to them, every list holds only that manager’s societies', async () => {
    expect((await t.call('PUT', `/v1/ops/vpms/${vpmId}/manager`, { token: op, body: { managerId: leadId } })).status).toBe(200);
    const b = (await t.call('GET', '/v1/ops/bootstrap', { token: lead })).body;
    const inTeam = (a: string | null) => !!a && team.includes(a);
    expect(ids(b.associations)).toEqual(team);
    expect(b.me.team).toBe(team.length);
    expect(b.summary.associations).toBe(team.length);
    expect(b.invoices.every((i: { associationId: string }) => inTeam(i.associationId))).toBe(true);
    expect(b.tickets.every((x: { associationId: string }) => inTeam(x.associationId))).toBe(true);
    expect(b.activity).toEqual([]);
    expect(b.confirmations.every((c: { associationId: string | null }) => inTeam(c.associationId))).toBe(true);
    expect(ids((await t.call('GET', '/v1/ops/associations', { token: lead })).body)).toEqual(team);
    expect((await t.call('GET', '/v1/ops/summary', { token: lead })).body.associations).toBe(team.length);
    expect((await t.call('GET', '/v1/ops/activity', { token: lead })).body).toEqual([]);
    expect((await t.call('GET', '/v1/ops/tickets', { token: lead })).body.every((x: { associationId: string }) => inTeam(x.associationId))).toBe(true);
    expect((await t.call('GET', '/v1/ops/tat', { token: lead })).body.escalated.every((e: { associationId: string }) => inTeam(e.associationId))).toBe(true);
    // the super admin's lists were not cut
    expect((await t.call('GET', '/v1/ops/bootstrap', { token: op })).body.associations.length).toBeGreaterThan(team.length);
    // their property managers only
    expect((await t.call('GET', '/v1/ops/vpms', { token: lead })).body.map((v: { id: string }) => v.id)).toEqual([vpmId]);
  });

  it('is refused on every route that names a society outside the team, and let in on their own', async () => {
    const no = async (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, body?: object) => {
      const r = await t.call(method, url, { token: lead, body });
      expect(r.status, `${method} ${url}`).toBe(403);
    };
    await no('GET', `/v1/ops/associations/${other}`);
    await no('GET', `/v1/ops/associations/${other}/documents`);
    await no('PUT', `/v1/ops/associations/${other}/subscription`, { plan: 'Basic' });
    await no('GET', `/v1/admin/${other}/site-visits`);
    await no('PUT', `/v1/admin/${other}/site-visits/plan`, { weekday: 2, start: '10:00', end: '12:00' });
    await no('GET', `/v1/admin/${other}/issues`);
    const [theirTicket] = await t.db.select({ id: supportTickets.id }).from(supportTickets).where(eq(supportTickets.associationId, other)).limit(1);
    if (theirTicket) {
      await no('GET', `/v1/ops/tickets/${theirTicket.id}`);
      await no('POST', `/v1/ops/tickets/${theirTicket.id}/reply`, { text: 'hello', resolve: false });
    }
    // the company-wide parts of the console are for a super admin
    await no('POST', '/v1/ops/associations', {});
    await no('DELETE', `/v1/ops/associations/${mine}`, { confirm: 'x' });
    await no('PUT', `/v1/ops/vpms/${vpmId}/manager`, { managerId: null });
    await no('PUT', `/v1/ops/vpms/${vpmId}/societies`, { associationIds: [other] });
    await no('GET', '/v1/ops/leads');
    await no('GET', '/v1/ops/ai-usage?days=30');
    await no('PUT', '/v1/ops/tat', { hours: { l1: 3, l2: 5 }, levels: [] });

    expect((await t.call('GET', `/v1/ops/associations/${mine}`, { token: lead })).status).toBe(200);
    expect((await t.call('GET', `/v1/admin/${mine}/site-visits`, { token: lead })).status).toBe(200);
    const [ours] = await t.db.select({ id: supportTickets.id }).from(supportTickets).where(eq(supportTickets.associationId, mine)).limit(1);
    if (ours) expect((await t.call('GET', `/v1/ops/tickets/${ours.id}`, { token: lead })).status).toBe(200);
  });

  it('leaves a super admin with everything, even with property managers reporting to them', async () => {
    const opId = (await t.db.select({ id: users.id }).from(users).where(eq(users.email, DEMO.operatorEmail)))[0]!.id;
    const all = (await t.db.select({ id: associations.id }).from(associations)).length;
    expect((await t.call('PUT', `/v1/ops/vpms/${vpmId}/manager`, { token: op, body: { managerId: opId } })).status).toBe(200);
    const b = (await t.call('GET', '/v1/ops/bootstrap', { token: op })).body;
    expect(b.associations.length).toBe(all);
    expect(b.me.team).toBeNull();
    expect((await t.call('GET', `/v1/admin/${other}/site-visits`, { token: op })).status).toBe(200);
    // and the team manager, with nobody left reporting to them, has the portfolio back
    const back = (await t.call('GET', '/v1/ops/bootstrap', { token: lead })).body;
    expect(back.associations.length).toBe(all);
  });

  it('tells the property manager who they report to', async () => {
    const lead2 = await t.call('PUT', `/v1/ops/vpms/${vpmId}/manager`, { token: op, body: { managerId: leadId } });
    expect(lead2.status).toBe(200);
    expect((await t.call('GET', '/v1/vpm/me', { token: vpm })).body.reportsTo).toEqual({ name: 'Kiran Lead', title: 'Area manager' });
    expect((await t.call('PUT', `/v1/ops/vpms/${vpmId}/manager`, { token: op, body: { managerId: null } })).status).toBe(200);
    expect((await t.call('GET', '/v1/vpm/me', { token: vpm })).body.reportsTo).toBeNull();
  });
});
