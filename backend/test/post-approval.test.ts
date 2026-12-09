import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEMO } from '../src/db/seed.js';
import { testApp } from './helpers.js';

/* In a society with a property manager, a resident's new discussion post waits for the manager's approval
   before neighbours see it. (A society without one: community.test.ts.) */
let t: Awaited<ReturnType<typeof testApp>>;
let ananya = '', rohit = '', vpm = '';
const A = () => `/v1/admin/${t.associationId}`;
type Mod = { id: string; kind: string; category: string; text: string; by: string };
type Note = { title: string; body: string; href: string | null };
const feed = async (token: string) => ((await t.call('GET', '/v1/posts', { token })).body as { ref: string; state: string }[]);
const queue = async () => ((await t.call('GET', `${A()}/moderation`, { token: vpm })).body as Mod[]).filter(m => m.kind === 'Discussion post');
const waiting = async () => ((await t.call('GET', '/v1/vpm/me', { token: vpm })).body.societies as { id: string; posts: number }[]).find(s => s.id === t.associationId)!.posts;

beforeAll(async () => {
  t = await testApp();
  ananya = (await t.signIn(DEMO.residentPhone)).accessToken;
  rohit = (await t.signIn('9900112233')).accessToken;
  vpm = (await t.signIn(DEMO.vpmPhone)).accessToken;
});
afterAll(async () => { await t?.close(); });

describe('a new discussion post waits for the property manager', () => {
  it('is seen only by its author until the manager approves it, then by everyone', async () => {
    const made = await t.call('POST', '/v1/posts', { token: ananya, body: { text: 'Yoga on the terrace this Sunday at 7?\nAll welcome.' } });
    expect(made.status).toBe(201);
    expect(made.body.state).toBe('held');
    expect((await feed(ananya)).map(p => p.ref)).toContain(made.body.ref);
    expect((await feed(rohit)).map(p => p.ref)).not.toContain(made.body.ref);
    expect((await t.call('GET', `/v1/posts/${made.body.ref}`, { token: rohit })).status).toBe(404);

    // the manager is told, and it is in their queue as an ordinary post waiting for approval
    const alerts = (await t.call('GET', '/v1/notifications', { token: vpm })).body as Note[];
    expect(alerts.find(n => n.title === 'A post is waiting for approval')).toMatchObject({ href: `/manage/${t.associationId}/posts` });
    expect(await waiting()).toBe(1);
    const [item] = await queue();
    expect(item).toMatchObject({ category: 'Needs approval', by: 'Ananya Iyer' });

    // a resident can't approve it
    expect((await t.call('POST', `${A()}/moderation/${item!.id}/action`, { token: rohit, body: { action: 'Allowed' } })).status).toBe(403);
    // the manager approves it: everyone sees it, and the author is told where it is
    expect((await t.call('POST', `${A()}/moderation/${item!.id}/action`, { token: vpm, body: { action: 'Allowed' } })).body.state).toBe('done');
    expect((await feed(rohit)).find(p => p.ref === made.body.ref)?.state).toBe('published');
    const told = (await t.call('GET', '/v1/notifications', { token: ananya })).body as Note[];
    expect(told.find(n => n.title === 'Your post is live')).toMatchObject({ href: '/discussions/' + made.body.ref });
    expect(await waiting()).toBe(0);
  });

  it('stays out of the feed when the manager turns it down, and the author hears why', async () => {
    const made = (await t.call('POST', '/v1/posts', { token: ananya, body: { text: 'Selling my old cycle, ₹2,000' } })).body;
    const [item] = await queue();
    await t.call('POST', `${A()}/moderation/${item!.id}/action`, { token: vpm, body: { action: 'Hidden', message: 'Buying and selling go on the notice board.' } });
    expect((await feed(rohit)).map(p => p.ref)).not.toContain(made.ref);
    const told = (await t.call('GET', '/v1/notifications', { token: ananya })).body as Note[];
    expect(told.find(n => n.title === 'Your post wasn’t approved')?.body).toBe('Buying and selling go on the notice board.');
  });

  it('leaves nothing to approve when the author deletes it first, and queues a borderline post only once', async () => {
    const made = (await t.call('POST', '/v1/posts', { token: rohit, body: { text: 'Never mind, found my keys' } })).body;
    expect(await queue()).toHaveLength(1);
    expect((await t.call('DELETE', `/v1/posts/${made.ref}`, { token: rohit })).status).toBe(204);
    expect(await queue()).toHaveLength(0);

    // still warned first; posted anyway, it waits — in the queue once, flagged for what it says
    expect((await t.call('POST', '/v1/posts', { token: rohit, body: { text: 'Is the new plumber reliable or a scammer?' } })).status).toBe(409);
    expect((await t.call('POST', '/v1/posts', { token: rohit, body: { text: 'Is the new plumber reliable or a scammer?', confirm: true } })).body.state).toBe('held');
    const q = await queue();
    expect(q).toHaveLength(1);
    expect(q[0]!.category).toBe('Aggressive');

    // taken down by its author before anyone looked: off the manager's list, still on the office's record
    const mine = (await feed(rohit)).find(p => p.state === 'held')!;
    expect((await t.call('DELETE', `/v1/posts/${mine.ref}`, { token: rohit })).status).toBe(204);
    expect(await queue()).toHaveLength(0);
    expect(await waiting()).toBe(0);
    const done = (await t.call('GET', `${A()}/moderation?state=done`, { token: vpm })).body as (Mod & { action: string })[];
    expect(done.find(m => m.id === q[0]!.id)?.action).toBe('Hidden');
  });
});
