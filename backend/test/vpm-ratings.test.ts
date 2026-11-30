import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { issueEvents, issues } from '../src/db/schema.js';
import { DEMO } from '../src/db/seed.js';
import { testApp } from './helpers.js';

type Sum = { avg: number | null; count: number; dist: { star: number; n: number }[] };
type Ratings = { mine: Sum; societies: { id: string; short: string; all: Sum; mine: Sum }[]; recent: { ref: string; rating: number; society: string; aid: string }[] };

describe('a property manager’s ratings', () => {
  let t: Awaited<ReturnType<typeof testApp>>;
  let resident = '', admin = '', vpm = '';
  const A = () => `/v1/admin/${t.associationId}`;
  const get = async () => (await t.call('GET', '/v1/vpm/ratings', { token: vpm })).body as Ratings;

  /** a resident's request, moved on by `by`, then resolved and rated by the resident */
  const rated = async (by: string, stars: number, title: string) => {
    const made = (await t.call('POST', '/v1/issues', { token: resident, body: { title, category: 'Electrical', location: 'My flat (T4-1108)', priority: 'Medium', via: 'form' } })).body;
    expect((await t.call('POST', `${A()}/issues/${made.ref}/status`, { token: by, body: { to: 'Acknowledged', note: 'On it' } })).status).toBe(200);
    const [row] = await t.db.update(issues).set({ status: 'Resolved' }).where(and(eq(issues.associationId, t.associationId), eq(issues.number, Number(made.ref.slice(4))))).returning({ id: issues.id });
    await t.db.insert(issueEvents).values({ issueId: row!.id, status: 'Resolved', note: 'Fixed', byUserId: null });
    expect((await t.call('POST', `/v1/issues/${made.ref}/rating`, { token: resident, body: { stars } })).status).toBe(200);
    return made.ref as string;
  };

  beforeAll(async () => {
    t = await testApp();
    resident = (await t.signIn(DEMO.residentPhone)).accessToken;
    admin = (await t.staffIn()).accessToken;
    vpm = (await t.signIn(DEMO.vpmPhone)).accessToken;
  });
  afterAll(async () => { await t?.close(); });

  it('counts the requests the manager worked on as theirs, and every rated request in the society for the society', async () => {
    const before = await get();
    const lakeBefore = before.societies.find(s => s.id === t.associationId)!;

    const mineRef = await rated(vpm, 5, 'Balcony light not working');
    await rated(vpm, 4, 'Doorbell dead');
    await rated(admin, 1, 'Water heater tripping');

    const after = await get();
    const lake = after.societies.find(s => s.id === t.associationId)!;
    // the manager's own: two more, at 5 and 4 stars
    expect(after.mine.count).toBe(before.mine.count + 2);
    expect(after.mine.dist.find(d => d.star === 5)!.n).toBe(before.mine.dist.find(d => d.star === 5)!.n + 1);
    // the society: all three, including the one the office handled alone
    expect(lake.all.count).toBe(lakeBefore.all.count + 3);
    expect(lake.all.dist.find(d => d.star === 1)!.n).toBe(lakeBefore.all.dist.find(d => d.star === 1)!.n + 1);
    expect(lake.mine.count).toBe(lakeBefore.mine.count + 2);
    // the latest of the manager's own, newest first, never anyone else's
    expect(after.recent.map(r => r.ref)).toContain(mineRef);
    expect(after.recent.every(r => r.rating >= 4 || before.recent.some(b => b.ref === r.ref))).toBe(true);
    expect(after.recent.find(r => r.ref === mineRef)).toMatchObject({ rating: 5, society: lake.short, aid: t.associationId });
    // every society the manager looks after is listed, rated or not
    expect(after.societies.map(s => s.short)).toEqual(['Green Meadows', 'Prestige Lakeside']);
  });

  it('is only for property managers', async () => {
    expect((await t.call('GET', '/v1/vpm/ratings', { token: resident })).status).toBe(403);
    expect((await t.call('GET', '/v1/vpm/ratings', { token: admin })).status).toBe(403);
  });
});
