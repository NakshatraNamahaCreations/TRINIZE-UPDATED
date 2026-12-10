import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEMO } from '../src/db/seed.js';
import { todayIst } from '../src/routes/sitevisits.js';
import { testApp } from './helpers.js';

let t: Awaited<ReturnType<typeof testApp>>;
let admin: string, ops: string, vpm: string, resident: string, neighbour: string;
beforeAll(async () => {
  t = await testApp();
  admin = (await t.staffIn()).accessToken;
  ops = (await t.staffIn(DEMO.operatorEmail, DEMO.operatorPassword)).accessToken; // Trinize sets the society's location
  vpm = (await t.signIn(DEMO.vpmPhone)).accessToken;
  resident = (await t.signIn(DEMO.residentPhone)).accessToken;
  neighbour = (await t.signIn('9900112233')).accessToken; // Rohit Sharma, another flat
  // where the society is, for checking in and out of a visit (set by its admin)
  expect((await t.call('PUT', `/v1/admin/${t.associationId}/site-location`, { token: ops, body: SITE })).status).toBe(200);
});
afterAll(() => t.close());

const A = () => `/v1/admin/${t.associationId}/site-visits`;
const SITE = { lat: 12.9716, lng: 77.5946 };
/** a phone about 45 m from the society, with a good fix */
const HERE = { lat: 12.9720, lng: 77.5946, accuracy: 12 };
const addDays = (d: string, n: number) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86_400_000).toISOString().slice(0, 10);
const tomorrow = () => addDays(todayIst(), 1);
const weekdayOf = (d: string) => new Date(d + 'T00:00:00Z').getUTCDay();
const raise = async (token: string, title: string) => {
  const r = await t.call('POST', '/v1/issues', { token, body: { title, category: 'Plumbing', location: 'Kitchen', priority: 'Medium', via: 'form' } });
  expect(r.status).toBe(201);
  return (r.body.ref ?? r.body.id) as string;
};

describe('the property manager, as residents see them', () => {
  it('shows the assigned manager, and no visit until a regular slot is set', async () => {
    const me = (await t.call('GET', '/v1/manager', { token: resident })).body;
    expect(me.manager).toMatchObject({ name: 'Imran Qureshi', title: 'Property Manager' });
    expect(me.plan).toBeNull();
    expect(me.next).toBeNull();
    const r = await t.call('POST', '/v1/manager/requests', { token: resident, body: { note: 'Seepage on the balcony wall' } });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('no_visit');
  });

  it('lets the manager set the weekly slot, and residents then see the next visits on that day', async () => {
    const weekday = weekdayOf(tomorrow());
    expect((await t.call('PUT', `${A()}/plan`, { token: vpm, body: { weekday, start: '12:00', end: '09:00' } })).status).toBe(400);
    expect((await t.call('PUT', `${A()}/plan`, { token: vpm, body: { weekday, start: '09:00', end: '12:00' } })).status).toBe(200);
    const me = (await t.call('GET', '/v1/manager', { token: resident })).body;
    expect(me.plan).toEqual({ weekday, start: '09:00', end: '12:00' });
    expect(me.next).toMatchObject({ date: tomorrow(), start: '09:00', end: '12:00' });
    expect(me.visits.length).toBe(4);
    expect(me.visits.every((v: { date: string }) => weekdayOf(v.date) === weekday)).toBe(true);

    // the same manager can't be promised to Green Meadows that same morning (test report B11); later that day is fine
    const GM = `/v1/admin/${t.greenMeadows}/site-visits`;
    const clash = await t.call('PUT', `${GM}/plan`, { token: vpm, body: { weekday, start: '10:00', end: '13:00' } });
    expect(clash.status).toBe(409);
    expect(clash.body.error.code).toBe('visit_clash');
    expect((await t.call('PUT', `${GM}/plan`, { token: vpm, body: { weekday, start: '14:00', end: '16:00' } })).status).toBe(200);
    await t.call('DELETE', `${GM}/plan`, { token: vpm });
  });
});

describe('asking for something on the visit', () => {
  let ref = '', requestId = '';
  it('adds a resident’s own request to the next visit and tells the office', async () => {
    ref = await raise(resident, 'Low water pressure in the kitchen');
    const r = await t.call('POST', '/v1/manager/requests', { token: resident, body: { issueRef: ref, note: 'Mornings are worst' } });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ status: 'Requested', kind: 'Request', date: tomorrow(), title: 'Low water pressure in the kitchen' });
    requestId = r.body.id;
    // the same request twice is refused
    expect((await t.call('POST', '/v1/manager/requests', { token: resident, body: { issueRef: ref } })).body.error.code).toBe('already_on_visit');
    const told = (await t.call('GET', '/v1/notifications', { token: vpm })).body;
    expect(told.some((n: { title: string }) => n.title.includes('added a request for the on-site visit'))).toBe(true);
  });

  it('won’t let a resident put someone else’s request on the visit', async () => {
    const r = await t.call('POST', '/v1/manager/requests', { token: neighbour, body: { issueRef: ref } });
    expect(r.status).toBe(404);
  });

  it('lets the manager schedule it, and keeps it private to the flat that asked', async () => {
    const office = (await t.call('GET', A(), { token: vpm })).body;
    expect(office.requests.map((i: { id: string }) => i.id)).toContain(requestId);
    expect(office.requests[0].resident).toMatchObject({ name: 'Ananya Iyer', unit: 'T4-1108' });

    const s = await t.call('PUT', `${A()}/items/${requestId}`, { token: vpm, body: { status: 'Scheduled', time: '10:15', reply: 'I’ll check the pump first' } });
    expect(s.body).toMatchObject({ status: 'Scheduled', time: '10:15', date: tomorrow() });
    // a common-area item the manager plans is shown to everyone
    expect((await t.call('POST', `${A()}/items`, { token: vpm, body: { date: tomorrow(), time: '09:00', title: 'Tower 1 water pressure check', kind: 'Inspection', location: 'Tower 1' } })).status).toBe(201);

    const mine = (await t.call('GET', '/v1/manager', { token: resident })).body;
    const day = mine.visits.find((v: { date: string }) => v.date === tomorrow());
    expect(day.items.map((i: { title: string }) => i.title)).toEqual(['Tower 1 water pressure check', 'Low water pressure in the kitchen']);
    expect(day.items[1]).toMatchObject({ mine: true, ref, time: '10:15' });
    expect(mine.requests[0]).toMatchObject({ status: 'Scheduled', reply: 'I’ll check the pump first' });

    const theirs = (await t.call('GET', '/v1/manager', { token: neighbour })).body;
    const same = theirs.visits.find((v: { date: string }) => v.date === tomorrow());
    expect(same.items.map((i: { title: string }) => i.title)).toEqual(['Tower 1 water pressure check']);
    expect(same.others).toBe(1);
    expect(theirs.requests).toEqual([]);
  });

  it('takes a request for a visit outside the schedule, which needs a day before it can be scheduled', async () => {
    const r = await t.call('POST', '/v1/manager/requests', { token: neighbour, body: { note: 'Need someone to see the terrace leak before the rains', extra: true } });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ extra: true, date: null, status: 'Requested' });
    expect((await t.call('PUT', `${A()}/items/${r.body.id}`, { token: vpm, body: { status: 'Scheduled' } })).body.error.code).toBe('date_required');
    const d = addDays(todayIst(), 3);
    expect((await t.call('PUT', `${A()}/items/${r.body.id}`, { token: vpm, body: { status: 'Scheduled', date: d, time: '17:00' } })).body).toMatchObject({ date: d, status: 'Scheduled' });
    // the extra day now shows up for residents too
    expect((await t.call('GET', '/v1/manager', { token: neighbour })).body.visits.some((v: { date: string }) => v.date === d)).toBe(true);
  });

  it('on cancelling a visit, puts residents’ requests back on the list, tells them, and accepts nothing new for that day', async () => {
    const r = await t.call('PUT', `${A()}/days/${tomorrow()}`, { token: vpm, body: { status: 'Cancelled', note: 'Unwell' } });
    expect(r.body.status).toBe('Cancelled');
    const told = (await t.call('GET', '/v1/notifications', { token: resident })).body;
    expect(told.some((n: { title: string }) => n.title.includes('is cancelled'))).toBe(true);

    const me = (await t.call('GET', '/v1/manager', { token: resident })).body;
    expect(me.next.date).not.toBe(tomorrow()); // the extra visit added above, three days out, is next now
    expect(me.requests[0]).toMatchObject({ id: requestId, status: 'Requested', date: null, time: null });
    // the manager's own items stay on the cancelled day; the request is waiting again
    const office = (await t.call('GET', A(), { token: vpm })).body;
    expect(office.requests.map((i: { id: string }) => i.id)).toContain(requestId);

    // nothing can be scheduled or added onto the cancelled day…
    expect((await t.call('PUT', `${A()}/items/${requestId}`, { token: vpm, body: { status: 'Scheduled', date: tomorrow() } })).body.error.code).toBe('visit_cancelled');
    expect((await t.call('POST', `${A()}/items`, { token: vpm, body: { date: tomorrow(), title: 'Lift check', kind: 'Inspection' } })).body.error.code).toBe('visit_cancelled');
    // …but it can go on the next one
    expect((await t.call('PUT', `${A()}/items/${requestId}`, { token: vpm, body: { status: 'Scheduled', date: addDays(tomorrow(), 7) } })).body).toMatchObject({ status: 'Scheduled', date: addDays(tomorrow(), 7) });
    // and a restored day takes new items again
    await t.call('PUT', `${A()}/days/${tomorrow()}`, { token: vpm, body: { status: 'Planned' } });
    expect((await t.call('POST', `${A()}/items`, { token: vpm, body: { date: tomorrow(), title: 'Lift check', kind: 'Inspection' } })).status).toBe(201);
  });

  it('keeps visits to the manager’s own societies', async () => {
    expect((await t.call('GET', `/v1/admin/${t.lakeView}/site-visits`, { token: vpm })).status).toBe(403);
    expect((await t.call('GET', A(), { token: resident })).status).toBe(403);
  });
});

describe('chatting with the property manager', () => {
  it('lets the manager see and answer a resident’s message, and counts what is waiting on their home screen', async () => {
    const started = await t.call('POST', '/v1/conversations', { token: resident, body: { subject: 'Question for Imran Qureshi', text: 'Is the pump being serviced this week?' } });
    expect(started.status).toBe(201);
    const me = (await t.call('GET', '/v1/vpm/me', { token: vpm })).body;
    const here = me.societies.find((s: { id: string }) => s.id === t.associationId);
    expect(here.unread).toBeGreaterThanOrEqual(1);
    expect(typeof here.visitRequests).toBe('number');

    const inbox = (await t.call('GET', `/v1/admin/${t.associationId}/conversations`, { token: vpm })).body;
    expect(inbox.find((c: { id: string }) => c.id === started.body.id)).toMatchObject({ resident: 'Ananya Iyer', unread: 1 });
    const replied = await t.call('POST', `/v1/admin/${t.associationId}/conversations/${started.body.id}/messages`, { token: vpm, body: { text: 'Yes, on Friday morning.' } });
    expect(replied.status).toBe(200);

    const thread = (await t.call('GET', `/v1/conversations/${started.body.id}`, { token: resident })).body;
    expect(thread.messages.at(-1)).toMatchObject({ from: 'staff', by: 'Imran Qureshi', text: 'Yes, on Friday morning.' });
  });
});

describe('operations numbers', () => {
  it('reports resolution time, satisfaction and vendor workload', async () => {
    const r = await t.call('GET', `/v1/admin/${t.associationId}/stats/operations`, { token: admin });
    expect(r.status).toBe(200);
    expect(r.body.satisfaction.dist.map((d: { star: number }) => d.star)).toEqual([5, 4, 3, 2, 1]);
    expect(r.body.buckets).toEqual(expect.objectContaining({ open: expect.any(Number), inProgress: expect.any(Number), pendingVendor: expect.any(Number), resolved: expect.any(Number) }));
    expect(Array.isArray(r.body.vendors)).toBe(true);
  });

  it('counts a request raised and resolved today in the timeline, the week and its category', async () => {
    const stats = async () => (await t.call('GET', `/v1/admin/${t.associationId}/stats/operations`, { token: vpm })).body;
    const before = await stats();
    expect(before.timeline).toHaveLength(7);
    expect(before.timeline.at(-1).date).toBe(todayIst());
    const ref = await raise(resident, 'Bathroom tap leaking');
    for (const to of ['Acknowledged', 'Resolved']) {
      expect((await t.call('POST', `/v1/admin/${t.associationId}/issues/${ref}/status`, { token: vpm, body: { to, note: 'Washer replaced' } })).status).toBe(200);
    }
    const after = await stats();
    expect(after.timeline.at(-1).created).toBe(before.timeline.at(-1).created + 1);
    expect(after.timeline.at(-1).resolved).toBe(before.timeline.at(-1).resolved + 1);
    expect(after.totals.all).toBe(before.totals.all + 1);
    expect(after.totals.week).toBe(before.totals.week + 1);
    const n = (s: { categories: { category: string; n: number }[] }) => s.categories.find(c => c.category === 'Plumbing')?.n ?? 0;
    expect(n(after)).toBe(n(before) + 1);
    expect(after.buckets.resolved).toBe(before.buckets.resolved + 1);
    expect(after.resolution.hours).not.toBeNull();
  });
});

describe('the property manager’s dashboard helpers', () => {
  it('answers the assistant’s dashboard questions from records, even without the AI model', async () => {
    for (const text of ['Which complaints are pending?', 'Which work order is overdue?']) {
      const r = await t.call('POST', `/v1/admin/${t.associationId}/assistant/ask`, { token: vpm, body: { text } });
      expect(r.status).toBe(200);
      expect(r.body.cards.length).toBeGreaterThan(0);
    }
    const d = await t.call('POST', `/v1/admin/${t.associationId}/assistant/draft`, { token: vpm, body: { kind: 'Maintenance notice', details: 'Water tank cleaning on Sunday' } });
    expect(d.status).toBe(200);
    expect(d.body.title.length).toBeGreaterThan(3);
    expect(d.body.body.length).toBeGreaterThan(10);
  });

  it('keeps notes private to the person who wrote them', async () => {
    const N = `/v1/admin/${t.associationId}/my-notes`;
    const made = await t.call('POST', N, { token: vpm, body: { text: 'Follow up with the lift AMC vendor' } });
    expect(made.status).toBe(201);
    expect((await t.call('PUT', `${N}/${made.body.id}`, { token: vpm, body: { done: true } })).body.done).toBe(true);
    expect((await t.call('GET', N, { token: vpm })).body.map((x: { text: string }) => x.text)).toContain('Follow up with the lift AMC vendor');
    // the society admin has their own list and cannot touch the manager's
    expect((await t.call('GET', N, { token: admin })).body).toEqual([]);
    expect((await t.call('PUT', `${N}/${made.body.id}`, { token: admin, body: { done: false } })).status).toBe(404);
    expect((await t.call('DELETE', `${N}/${made.body.id}`, { token: admin })).status).toBe(404);
    expect((await t.call('DELETE', `${N}/${made.body.id}`, { token: vpm })).status).toBe(204);
  });
});

describe('one society, one property manager', () => {
  it('moves a society to the manager it is given to, and never leaves a manager with none', async () => {
    const op = (await t.staffIn(DEMO.operatorEmail, DEMO.operatorPassword)).accessToken;
    const shown = async () => (await t.call('GET', '/v1/manager', { token: resident })).body.manager?.name;
    type V = { id: string; name: string; societies: { id: string; shared: number }[] };
    const vpms = async () => (await t.call('GET', '/v1/ops/vpms', { token: op })).body as V[];
    expect(await shown()).toBe('Imran Qureshi');
    // Imran has been using the app in these tests, so residents see him online
    await t.call('GET', '/v1/vpm/me', { token: vpm });
    expect((await t.call('GET', '/v1/manager', { token: resident })).body.manager.online).toBe(true);
    const imran = (await vpms()).find(v => v.name === 'Imran Qureshi')!;
    const his = imran.societies.map(s => s.id);
    expect(his).toContain(t.associationId);

    // a new manager for a society nobody runs
    const made = await t.call('POST', '/v1/ops/vpms', { token: op, body: { name: 'Lalitha Gowda', phone: '9844400004', associationIds: [t.lakeView] } });
    expect(made.status).toBe(201);
    const lalitha = made.body.id as string;

    // given Imran's society too: it moves to her, and residents there see her
    const moved = await t.call('PUT', `/v1/ops/vpms/${lalitha}/societies`, { token: op, body: { associationIds: [t.lakeView, t.associationId] } });
    expect(moved.status).toBe(200);
    const after = await vpms();
    expect(after.find(v => v.id === imran.id)?.societies.map(s => s.id) ?? []).not.toContain(t.associationId);
    expect(after.flatMap(v => v.societies).every(s => s.shared === 1)).toBe(true);
    expect(await shown()).toBe('Lalitha Gowda');
    expect((await t.call('GET', '/v1/manager', { token: resident })).body.manager.online).toBe(false); // she has never opened the app

    // taking every society Imran has left would leave him with none: refused, nothing changes
    const rest = his.filter(id => id !== t.associationId);
    if (rest.length) {
      const all = await t.call('PUT', `/v1/ops/vpms/${lalitha}/societies`, { token: op, body: { associationIds: [t.lakeView, t.associationId, ...rest] } });
      expect(all.status).toBe(409);
      expect(all.body.error.code).toBe('last_society');
      expect((await vpms()).find(v => v.id === imran.id)?.societies.length).toBe(rest.length);
    }
    // the same for her: Lake View is all she would keep, so giving Imran both of hers is refused
    const both = await t.call('PUT', `/v1/ops/vpms/${imran.id}/societies`, { token: op, body: { associationIds: [...his, t.lakeView] } });
    expect(both.status).toBe(409);
    expect(both.body.error.code).toBe('last_society');

    // and back to Imran: she keeps Lake View
    expect((await t.call('PUT', `/v1/ops/vpms/${imran.id}/societies`, { token: op, body: { associationIds: his } })).status).toBe(200);
    expect(await shown()).toBe('Imran Qureshi');
    expect((await vpms()).find(v => v.id === lalitha)?.societies.map(s => s.id)).toEqual([t.lakeView]);
    // only the operator may move them
    expect((await t.call('PUT', `/v1/ops/vpms/${lalitha}/societies`, { token: admin, body: { associationIds: [t.associationId] } })).status).toBe(403);
    await t.call('DELETE', `/v1/ops/vpms/${lalitha}`, { token: op });
  });
});

describe('the visit cycle: check in, the agenda, check out with a report', () => {
  it('records the visit, shows residents the report, and counts the hours on site', async () => {
    const today = todayIst();
    // only on the day itself
    expect((await t.call('POST', `${A()}/days/${addDays(today, 2)}/check-in`, { token: vpm })).body.error.code).toBe('not_today');
    const inn = await t.call('POST', `${A()}/days/${today}/check-in`, { token: vpm, body: HERE });
    expect(inn.status).toBe(200);
    expect(inn.body.checkedInAt).toBeTruthy();
    expect((await t.call('POST', `${A()}/days/${today}/check-in`, { token: vpm, body: HERE })).body.error.code).toBe('already_checked_in');
    // on site now: residents can see it
    const now = (await t.call('GET', '/v1/manager', { token: resident })).body.visits.find((v: { date: string }) => v.date === today);
    expect(now?.onSite).toBe(true);
    // once on site, the day can't be cancelled or closed without a report
    expect((await t.call('PUT', `${A()}/days/${today}`, { token: vpm, body: { status: 'Cancelled' } })).body.error.code).toBe('visit_in_progress');
    // the agenda: one item planned and done
    const item = await t.call('POST', `${A()}/items`, { token: vpm, body: { date: today, time: '09:00', title: 'Pump room check', kind: 'Inspection', location: 'Basement' } });
    expect((await t.call('PUT', `${A()}/items/${item.body.id}`, { token: vpm, body: { status: 'Done' } })).body.status).toBe('Done');
    // looked at but needs more work: a follow-up, with what was found; it stays on the board and residents see it
    const meet = await t.call('POST', `${A()}/items`, { token: vpm, body: { date: today, time: '10:00', title: 'Gym treadmill belt', kind: 'Follow-up' } });
    const fu = await t.call('PUT', `${A()}/items/${meet.body.id}`, { token: vpm, body: { status: 'Follow-up', reply: 'Belt is worn; vendor to replace it next week.' } });
    expect(fu.body).toMatchObject({ status: 'Follow-up', reply: 'Belt is worn; vendor to replace it next week.' });
    const day = (await t.call('GET', A(), { token: vpm })).body.days.find((d: { date: string }) => d.date === today);
    expect(day.items.map((i: { status: string }) => i.status)).toEqual(expect.arrayContaining(['Done', 'Follow-up']));
    expect((await t.call('GET', '/v1/manager', { token: resident })).body.visits.find((v: { date: string }) => v.date === today).items.some((i: { status: string }) => i.status === 'Follow-up')).toBe(true);
    // a request goes on the visit list once, however many times it is added
    const [anyIssue] = (await t.call('GET', `/v1/admin/${t.associationId}/issues`, { token: vpm })).body as { ref: string; title: string }[];
    const linked = { date: today, title: anyIssue!.title, kind: 'Inspection', issueRef: anyIssue!.ref };
    expect((await t.call('POST', `${A()}/items`, { token: vpm, body: linked })).status).toBe(201);
    expect((await t.call('POST', `${A()}/items`, { token: vpm, body: linked })).body.error.code).toBe('already_on_visit');
    // leaving needs a report
    expect((await t.call('POST', `${A()}/days/${today}/check-out`, { token: vpm, body: { report: 'ok', ...HERE } })).status).toBe(400);
    const out = await t.call('POST', `${A()}/days/${today}/check-out`, { token: vpm, body: { report: 'Checked the pump room: pressure valve replaced, water pressure normal again.', ...HERE } });
    expect(out.status).toBe(200);
    expect(out.body.status).toBe('Done');
    const after = (await t.call('GET', '/v1/manager', { token: resident })).body.visits.find((v: { date: string }) => v.date === today);
    expect(after).toMatchObject({ status: 'Done', onSite: false, report: 'Checked the pump room: pressure valve replaced, water pressure normal again.' });
    // left unticked on the finished visit, the request isn't stuck there: it can go on another visit
    const later = new Date(Date.parse(today + 'T00:00:00Z') + 3 * 86_400_000).toISOString().slice(0, 10);
    expect((await t.call('POST', `${A()}/items`, { token: vpm, body: { ...linked, date: later } })).status).toBe(201);
    expect((await t.call('POST', `${A()}/items`, { token: vpm, body: { ...linked, date: later } })).body.error.code).toBe('already_on_visit');
    // a finished visit with its report is final
    expect((await t.call('PUT', `${A()}/days/${today}`, { token: vpm, body: { status: 'Planned' } })).body.error.code).toBe('visit_finished');
    // the manager's week
    const me = (await t.call('GET', '/v1/vpm/me', { token: vpm })).body;
    expect(me.band).toEqual({ min: 9, max: 12 });
    expect(me.week.visits).toBeGreaterThanOrEqual(1);
    expect(me.week.hours).toBeGreaterThanOrEqual(0);
  });
  it('keeps a visit left open on an earlier day on the board, so it can still be finished, and caps its hours', async () => {
    const past = addDays(todayIst(), -3);
    // checked in three days ago (03:00 to 06:00 IST) and never checked out
    await t.db.execute(sql`insert into site_visits (association_id, date, start, "end", status, checked_in_at) values (${t.associationId}, ${past}, '03:00', '06:00', 'Planned', ${past + 'T03:00:00+05:30'}::timestamptz)`);
    const open = (await t.call('GET', A(), { token: vpm })).body.days.find((d: { date: string }) => d.date === past);
    expect(open).toMatchObject({ checkedInAt: expect.any(String), checkedOutAt: null });
    // the open visit counts at most to its planned end (3 h), not to now
    const me = (await t.call('GET', '/v1/vpm/me', { token: vpm })).body;
    expect(me.week).not.toBeNull();
    expect(me.week.hours).toBeLessThan(24);
    const out = await t.call('POST', `${A()}/days/${past}/check-out`, { token: vpm, body: { report: 'Forgot to check out; the work on the day is in the agenda.' } });
    expect(out.status).toBe(200);
    expect((await t.call('GET', A(), { token: vpm })).body.days.some((d: { date: string }) => d.date === past)).toBe(false);
  });
});

describe('checking in and out only at the society (within 200 m)', () => {
  it('lets only the society office set where the society is, and keeps the coordinates from residents', async () => {
    // the manager is checked against the point, so they can't move it
    const byVpm = await t.call('PUT', `/v1/admin/${t.associationId}/site-location`, { token: vpm, body: { lat: 1, lng: 1 } });
    expect(byVpm.status).toBe(403);
    expect((await t.call('PUT', `/v1/admin/${t.associationId}/site-location`, { token: ops, body: { lat: 0, lng: 0 } })).status).toBe(400);
    const board = (await t.call('GET', A(), { token: vpm })).body;
    expect(board.site).toEqual({ ...SITE, radius: 200 });
    const res = JSON.stringify((await t.call('GET', '/v1/manager', { token: resident })).body);
    expect(res).not.toContain('checkInPlace');
    expect(res).not.toContain('77.5946');
  });

  it('refuses a check-in away from the society, without a location, or with a poor fix, and records where it happened', async () => {
    const day = addDays(todayIst(), 0);
    // a fresh day: clear any visit today from the earlier tests
    await t.db.execute(sql`delete from site_visits where association_id = ${t.associationId} and date = ${day}`);
    const call = (body?: object) => t.call('POST', `${A()}/days/${day}/check-in`, { token: vpm, body });
    expect((await call()).status).toBe(400);
    const far = await call({ lat: 12.9816, lng: 77.5946, accuracy: 10 }); // ~1.1 km north
    expect(far.status).toBe(409);
    expect(far.body.error.code).toBe('too_far');
    expect(far.body.error.message).toContain('1.1 km');
    expect((await call({ ...HERE, accuracy: 400 })).body.error.code).toBe('weak_location');
    const ok = await call(HERE);
    expect(ok.status).toBe(200);
    expect(ok.body.checkInPlace).toMatchObject({ lat: HERE.lat, lng: HERE.lng, accuracy: 12 });
    expect(ok.body.checkInPlace.distance).toBeGreaterThan(30);
    expect(ok.body.checkInPlace.distance).toBeLessThan(60);
    // leaving is confirmed there too
    const report = 'Checked the lift lobby and the terrace door; all fine.';
    const away = await t.call('POST', `${A()}/days/${day}/check-out`, { token: vpm, body: { report, lat: 12.99, lng: 77.5946 } });
    expect(away.body.error.code).toBe('too_far');
    const out = await t.call('POST', `${A()}/days/${day}/check-out`, { token: vpm, body: { report, ...HERE } });
    expect(out.status).toBe(200);
    expect(out.body.checkOutPlace).toMatchObject({ lat: HERE.lat, accuracy: 12 });
    const seen = (await t.call('GET', `${A()}?from=${day}&days=1`, { token: admin })).body.days.find((d: { date: string }) => d.date === day);
    expect(seen.checkInPlace.distance).toBe(ok.body.checkInPlace.distance);
    expect(seen.checkOutPlace).not.toBeNull();
  });

  it('can’t be confirmed until the society office sets where the society is', async () => {
    expect((await t.call('DELETE', `/v1/admin/${t.associationId}/site-location`, { token: ops })).status).toBe(204);
    const day = todayIst();
    await t.db.execute(sql`delete from site_visits where association_id = ${t.associationId} and date = ${day}`);
    const r = await t.call('POST', `${A()}/days/${day}/check-in`, { token: vpm, body: HERE });
    expect(r.body.error.code).toBe('no_site_location');
    expect((await t.call('GET', A(), { token: vpm })).body.site).toBeNull();
    await t.call('PUT', `/v1/admin/${t.associationId}/site-location`, { token: ops, body: SITE });
  });
});
