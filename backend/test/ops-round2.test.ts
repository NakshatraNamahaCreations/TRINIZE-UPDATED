import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { accountConfirmations, associations, staffRoles, subscriptions, supportTickets, users } from '../src/db/schema.js';
import { DEMO } from '../src/db/seed.js';
import { runEscalations } from '../src/lib/escalation.js';
import { testApp } from './helpers.js';

const DAY = 864e5, H = 3600_000;
let t: Awaited<ReturnType<typeof testApp>>;
let op: string, opId: string;
const O = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown, token = op) => t.call(method, '/v1/ops' + path, { token, body });

beforeAll(async () => {
  t = await testApp();
  op = (await t.staffIn(DEMO.operatorEmail, DEMO.operatorPassword)).accessToken;
  opId = (await t.db.select({ id: users.id }).from(users).where(eq(users.email, DEMO.operatorEmail)))[0]!.id;
});
afterAll(() => t.close());

/** a PDF, as the portal's file picker sends it */
const uploadPdf = async (name = 'agreement.pdf') => {
  const b = '----trinize' + Date.now();
  const payload = Buffer.concat([
    Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: application/pdf\r\n\r\n`),
    Buffer.from('%PDF-1.4\n% a test agreement\n'), Buffer.from(`\r\n--${b}--\r\n`),
  ]);
  const r = await t.app.inject({ method: 'POST', url: '/v1/ops/uploads', headers: { authorization: 'Bearer ' + op, 'content-type': `multipart/form-data; boundary=${b}` }, payload });
  return { status: r.statusCode, body: JSON.parse(r.body) };
};

describe('mail confirmation: renew, convert, reactivate, remove and onboard wait for the society contact', () => {
  it('holds a renewal until the contact confirms; opening the link changes nothing', async () => {
    const [was] = await t.db.select().from(subscriptions).where(eq(subscriptions.associationId, t.associationId));
    const later = new Date(was!.renewsAt.getTime() + 365 * DAY).toISOString();
    const r = await O('PUT', `/associations/${t.associationId}/subscription`, { renewsAt: later, note: 'renewal call' });
    expect(r.status).toBe(202);
    expect(r.body.awaiting).toMatchObject({ action: 'renew', status: 'Awaiting', email: was!.adminEmail, title: 'Renew the subscription' });
    const mail = t.messenger.sent.at(-1)!;
    expect(mail.to).toBe(was!.adminEmail);
    expect(mail.subject).toBe('Please confirm: Renew the subscription');
    expect(mail.body).toMatch(/Renewal .* → /);
    expect(mail.body).toContain('http://api.test/v1/confirm/');
    // the portal sees it waiting, and a second request for the same society is refused meanwhile
    expect((await O('GET', '/bootstrap')).body.confirmations[0]).toMatchObject({ id: r.body.awaiting.id, status: 'Awaiting' });
    expect((await O('PUT', `/associations/${t.associationId}/subscription`, { state: 'Trial', renewsAt: later })).body.error.code).toBe('awaiting_confirmation');
    // a mail scanner opening the link changes nothing
    const token = /\/v1\/confirm\/([A-Za-z0-9_-]+)/.exec(mail.body)![1]!;
    const page = await t.app.inject({ method: 'GET', url: `/v1/confirm/${token}` });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('Confirm');
    expect(page.headers['content-security-policy']).toContain("form-action 'self'");
    expect((await t.db.select().from(subscriptions).where(eq(subscriptions.associationId, t.associationId)))[0]!.renewsAt).toEqual(was!.renewsAt);
    // confirmed: applied once; the link then only reports the answer
    expect((await t.confirmLast()).html).toContain('Confirmed');
    expect((await t.db.select().from(subscriptions).where(eq(subscriptions.associationId, t.associationId)))[0]!.renewsAt.toISOString()).toBe(later);
    expect((await t.confirmLast(false)).html).toContain('Confirmed'); // a late Decline can't undo it
    const feed = (await O('GET', '/activity')).body.map((a: { what: string }) => a.what);
    expect(feed.some((w: string) => /updated the subscription .* confirmed by .*society contact/.test(w))).toBe(true);
  });

  it('applies other changes at once, and holds a trial conversion; a decline changes nothing', async () => {
    expect((await O('PUT', `/associations/${t.greenMeadows}/subscription`, { plan: 'Professional' })).status).toBe(200);
    await t.db.update(subscriptions).set({ state: 'Trial', adminEmail: 'office@greenmeadows.example' }).where(eq(subscriptions.associationId, t.greenMeadows));
    const r = await O('PUT', `/associations/${t.greenMeadows}/subscription`, { state: 'Active' });
    expect(r.body.awaiting).toMatchObject({ action: 'convert' });
    expect((await t.confirmLast(false)).html).toContain('Declined');
    expect((await t.db.select().from(subscriptions).where(eq(subscriptions.associationId, t.greenMeadows)))[0]!.state).toBe('Trial');
  });

  it('lets a request lapse after 72 hours, sends a fresh link, and cancels', async () => {
    const r = await O('PUT', `/associations/${t.greenMeadows}/subscription`, { state: 'Active' });
    await t.db.update(accountConfirmations).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(accountConfirmations.id, r.body.awaiting.id));
    expect((await O('GET', '/confirmations')).body.find((c: { id: string }) => c.id === r.body.awaiting.id).status).toBe('Expired');
    expect((await t.confirmLast()).html).toContain('lapsed');
    expect((await t.db.select().from(subscriptions).where(eq(subscriptions.associationId, t.greenMeadows)))[0]!.state).toBe('Trial');
    // a lapsed request no longer blocks a new one, and can be sent again
    const again = await O('POST', `/confirmations/${r.body.awaiting.id}/resend`);
    expect(again.body).toMatchObject({ status: 'Awaiting', delivery: 'Sent' });
    expect((await O('POST', `/confirmations/${r.body.awaiting.id}/cancel`)).body.status).toBe('Cancelled');
    expect((await t.confirmLast()).html).toContain('withdrawn');
    expect((await O('POST', `/confirmations/${r.body.awaiting.id}/cancel`)).body.error.code).toBe('already_decided');
  });

  it('onboards with its agreement and closes the sales lead it came from', async () => {
    const pdf = await uploadPdf();
    expect(pdf.status).toBe(201);
    expect(pdf.body.url).toMatch(/^http:\/\/api\.test\/files\/.+\.pdf$/);
    const lead = (await O('POST', '/leads', { society: 'Brigade Orchards', city: 'Bengaluru', plots: 120, value: 90000 })).body;
    const r = await O('POST', '/associations', {
      name: 'Brigade Orchards', city: 'Bengaluru', plan: 'Professional', state: 'Active', annualAmount: 90000, plots: 120, renewsAt: new Date(Date.now() + 365 * DAY).toISOString(),
      admin: { name: 'Meera Rao', email: 'meera@brigade.example' }, leadId: lead.id,
      documents: [{ kind: 'Agreement', name: 'Service agreement 2027', url: pdf.body.url, bytes: 30, validUntil: new Date(Date.now() + 365 * DAY).toISOString() }],
    });
    expect(r.status).toBe(202);
    expect(r.body.awaiting.summary).toContain('Documents: Service agreement 2027');
    expect((await O('GET', `/leads/${lead.id}`)).body.stage).toBe('approach'); // not until confirmed
    await t.confirmLast();
    const made = (await O('GET', '/associations')).body.find((a: { name: string }) => a.name === 'Brigade Orchards');
    expect(made).toMatchObject({ ownerId: opId });
    const detail = (await O('GET', `/associations/${made.id}`)).body;
    expect(detail.documents).toEqual([expect.objectContaining({ kind: 'Agreement', name: 'Service agreement 2027', uploadedBy: 'Ravi Kulkarni' })]);
    expect((await O('GET', `/leads/${lead.id}`)).body).toMatchObject({ stage: 'won', associationId: made.id });
  });

  it('reports a confirmation it can no longer apply', async () => {
    const body = { name: 'Twin Towers Test', city: 'Pune', plan: 'Starter', annualAmount: 0, plots: 10, renewsAt: new Date(Date.now() + 30 * DAY).toISOString(), admin: { name: 'A B', email: 'ab@twin.example' } };
    expect((await O('POST', '/associations', body)).status).toBe(202);
    // meanwhile someone else creates a society with the same name
    await t.db.update(associations).set({ name: 'Twin Towers Test' }).where(eq(associations.id, t.greenMeadows));
    const answer = await t.confirmLast();
    expect(answer.html).toContain('could not be applied');
    expect((await O('GET', '/confirmations')).body[0]).toMatchObject({ status: 'Failed', outcome: 'There is already an association with that name.' });
    await t.db.update(associations).set({ name: 'Green Meadows Villas' }).where(eq(associations.id, t.greenMeadows));
  });

  it('refuses a link that does not exist', async () => {
    expect((await t.app.inject({ method: 'GET', url: '/v1/confirm/not-a-real-token-at-all-xx' })).statusCode).toBe(404);
    expect((await t.app.inject({ method: 'POST', url: '/v1/confirm/not-a-real-token-at-all-xx/yes', headers: { 'content-type': 'application/x-www-form-urlencoded' }, payload: '' })).statusCode).toBe(404);
  });
});

describe('documents', () => {
  it('keeps a society’s papers, and only files that were uploaded here', async () => {
    const pdf = await uploadPdf('registration.pdf');
    expect((await O('POST', `/associations/${t.associationId}/documents`, { kind: 'Registration', name: 'Society registration', url: 'https://elsewhere.example/x.pdf' })).body.error.code).toBe('not_uploaded');
    const d = await O('POST', `/associations/${t.associationId}/documents`, { kind: 'Registration', name: 'Society registration', url: pdf.body.url, bytes: 30 });
    expect(d.status).toBe(201);
    expect((await O('GET', `/associations/${t.associationId}/documents`)).body.map((x: { name: string }) => x.name)).toContain('Society registration');
    expect((await O('DELETE', `/documents/${d.body.id}`)).status).toBe(204);
    expect((await O('GET', `/associations/${t.associationId}/documents`)).body.map((x: { name: string }) => x.name)).not.toContain('Society registration');
  });
});

describe('the escalation matrix', () => {
  it('starts with time limits and nobody named, and sets a new ticket’s response time', async () => {
    const m = (await O('GET', '/escalation')).body;
    expect(m.hours.High).toEqual({ sla: 8, toL2: 8, toL3: 8 });
    expect(m.levels.map((l: { userIds: string[] }) => l.userIds)).toEqual([[], [], []]);
    const admin = (await t.staffIn()).accessToken;
    const made = (await t.call('POST', `/v1/admin/${t.associationId}/support`, { token: admin, body: { category: 'Bug', title: 'Gate app freezes', details: 'The gate app freezes when a photo is taken.', priority: 'High' } })).body;
    expect(made.level).toBe(1);
    const [row] = await t.db.select().from(supportTickets).where(eq(supportTickets.id, made.id));
    expect(Math.round((row!.slaDueAt.getTime() - row!.createdAt.getTime()) / H)).toBe(8);
  });

  it('moves an unresolved ticket up a level when its time runs out, once, and emails who is named there', async () => {
    const [vpmUser] = await t.db.select({ id: staffRoles.userId }).from(staffRoles).where(eq(staffRoles.role, 'vpm')).limit(1);
    const m = (await O('GET', '/escalation')).body;
    // only operators can be named
    expect((await O('PUT', '/escalation', { ...m, levels: m.levels.map((l: object, i: number) => (i === 1 ? { ...l, userIds: [vpmUser!.id] } : l)) })).status).toBe(404);
    const saved = await O('PUT', '/escalation', { ...m, levels: m.levels.map((l: object, i: number) => (i === 1 ? { ...l, name: 'Support lead', userIds: [opId] } : l)), hours: { ...m.hours, Medium: { sla: 4, toL2: 6, toL3: 12 } } });
    expect(saved.status).toBe(200);
    // tickets that were already open start their clock when the matrix arrived, so nothing moves today
    expect(await runEscalations(t.db, t.messenger)).toBe(0);
    const open = (await O('GET', '/tickets')).body.filter((x: { status: string }) => x.status !== 'Resolved');
    const later = new Date(Date.now() + 9 * H); // past High's 8h and Medium's 6h at L1
    const sent = t.messenger.sent.length;
    const moved = await runEscalations(t.db, t.messenger, later);
    expect(moved).toBe(open.filter((x: { priority: string }) => x.priority !== 'Low').length);
    expect(await runEscalations(t.db, t.messenger, later)).toBe(0); // the same step never happens twice
    const mails = t.messenger.sent.slice(sent);
    expect(mails.length).toBe(moved);
    expect(mails[0]!.to).toBe(DEMO.operatorEmail);
    expect(mails[0]!.subject).toMatch(/^Escalated to L2: SUP-\d+/);
    const after = (await O('GET', '/tickets')).body.find((x: { id: string }) => x.id === open.find((o: { priority: string }) => o.priority === 'High').id);
    expect(after.level).toBe(2);
    expect((await O('GET', '/activity')).body[0].what).toMatch(/escalated SUP-\d+ to L2 · Support lead/);
  });

  it('escalates by hand, stops at L3, and starts again from L1 when the society reopens a resolved ticket', async () => {
    const tix = (await O('GET', '/tickets')).body;
    const one = tix.find((x: { status: string; level: number }) => x.status !== 'Resolved' && x.level === 2);
    expect((await O('POST', `/tickets/${one.id}/escalate`, { reason: 'Committee is upset' })).body.level).toBe(3);
    expect((await O('POST', `/tickets/${one.id}/escalate`, {})).body.error.code).toBe('cannot_escalate');
    await O('POST', `/tickets/${one.id}/reply`, { text: 'Fixed in today’s release.', resolve: true });
    const admin = (await t.staffIn()).accessToken;
    const [row] = await t.db.select().from(supportTickets).where(eq(supportTickets.id, one.id));
    await t.call('POST', `/v1/admin/${row!.associationId}/support/${one.id}/reply`, { token: admin, body: { text: 'Still happening on the guard phone.' } });
    const [reopened] = await t.db.select().from(supportTickets).where(eq(supportTickets.id, one.id));
    expect(reopened).toMatchObject({ status: 'In progress', level: 1 });
    expect(reopened!.slaDueAt.getTime()).toBeGreaterThan(Date.now());
  });
});

describe('roles and modules for the Trinize team', () => {
  let sales: string, salesId: string;
  it('adds a team member with only the sales pipeline, and holds them to it', async () => {
    const r = await O('POST', '/operators', { name: 'Kiran BD', email: 'kiran.bd@trinize.example', password: 'Sales@2026x', sections: ['pipeline', 'accounts'], duties: 'Brings in new societies in Bengaluru' });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ role: 'Sales (BD)', sections: ['pipeline', 'accounts'], duties: 'Brings in new societies in Bengaluru' });
    salesId = r.body.id;
    sales = (await t.staffIn('kiran.bd@trinize.example', 'Sales@2026x')).accessToken;
    // the dashboard reads are open; their own sections work
    expect((await O('GET', '/bootstrap', undefined, sales)).body.me).toMatchObject({ role: 'Sales (BD)', sections: ['pipeline', 'accounts'] });
    expect((await O('GET', '/leads', undefined, sales)).status).toBe(200);
    // everything else answers "not part of your role"
    const no = await O('PUT', `/associations/${t.associationId}/subscription`, { plan: 'Starter' }, sales);
    expect(no.status).toBe(403);
    expect(no.body.error).toMatchObject({ code: 'no_access', section: 'subscriptions' });
    expect((await O('GET', '/operators', undefined, sales)).status).toBe(200); // the team directory: every owner picker reads it
    expect((await O('GET', '/ai-usage?days=30', undefined, sales)).status).toBe(403);
    expect((await O('POST', '/invoices', { associationId: t.associationId, amount: 10, dueAt: new Date().toISOString() }, sales)).status).toBe(403);
    expect((await O('PUT', '/escalation', {}, sales)).status).toBe(403);
  });

  it('changes a role, but never your own, and never leaves the team without a super admin', async () => {
    const changed = await O('PUT', `/operators/${salesId}/access`, { sections: ['issues', 'managers'] });
    expect(changed.body.role).toBe('Support lead');
    expect((await O('GET', '/leads', undefined, sales)).status).toBe(403); // at once
    expect((await O('PUT', '/escalation', (await O('GET', '/escalation')).body, sales)).status).toBe(200);
    expect((await O('PUT', `/operators/${opId}/access`, { sections: ['issues'] })).body.error.code).toBe('not_yourself');
    expect((await O('PUT', `/operators/${opId}/access`, { sections: ['issues'] }, sales)).status).toBe(403); // team management is a section too
    expect((await O('PUT', `/operators/${salesId}/access`, { sections: [] })).status).toBe(400);
    // made a super admin, they may limit the first one — but not the last super admin
    await O('PUT', `/operators/${salesId}/access`, { sections: null });
    const k = (await t.staffIn('kiran.bd@trinize.example', 'Sales@2026x')).accessToken;
    expect((await O('PUT', `/operators/${opId}/access`, { sections: ['team', 'issues'] }, k)).body.role).toBe('Custom');
    expect((await O('PUT', `/operators/${salesId}/access`, { sections: ['issues'] }, op)).body.error.code).toBe('last_super_admin');
    await O('PUT', `/operators/${opId}/access`, { sections: null }, k);
  });
});

describe('the sales pipeline (BD SOP)', () => {
  it('walks a lead through the SOP, each step asking for what it needs', async () => {
    const vpmId = (await t.db.select({ id: staffRoles.userId }).from(staffRoles).where(eq(staffRoles.role, 'vpm')).limit(1))[0]!.id;
    const l = (await O('POST', '/leads', { society: 'Purva Riviera', city: 'Bengaluru', plots: 300, value: 150000, contactName: 'Anil', contactEmail: 'anil@purva.example' })).body;
    expect(l).toMatchObject({ stage: 'approach', stageName: 'Approach client', ownerId: opId, ownerName: 'Ravi Kulkarni' });
    const adv = (body?: object) => O('POST', `/leads/${l.id}/advance`, body ?? {});
    expect((await adv({ note: 'Met the committee' })).body.stage).toBe('status');
    expect((await adv()).body.error.code).toBe('need_status');
    expect((await adv({ temperature: 'Hot' })).body).toMatchObject({ stage: 'followup', temperature: 'Hot' });
    const due = new Date(Date.now() - H).toISOString();
    expect((await O('POST', `/leads/${l.id}/notes`, { kind: 'followup', text: 'Called — wants a demo for the treasurer', nextFollowUpAt: due })).body.followUpDue).toBe(true);
    expect((await adv()).body.stage).toBe('invoice');
    expect((await adv()).body.error.code).toBe('need_amount');
    const inv = (await adv({ amount: 150000 })).body;
    expect(inv).toMatchObject({ stage: 'welcome', invoiceAmount: 150000 });
    expect(inv.invoiceRef).toMatch(/^TRZ-PI-\d{4}-0001$/);
    expect((await O('POST', `/leads/${l.id}/paid`)).body.paidAt).toBeTruthy();
    expect((await adv()).body).toMatchObject({ stage: 'vpm' });
    expect((await adv()).body.error.code).toBe('need_vpm');
    expect((await adv({ vpmId: opId })).status).toBe(404); // must be a property manager
    expect((await adv({ vpmId })).body).toMatchObject({ stage: 'onboarding', vpmId });
    expect((await adv()).body.error.code).toBe('use_onboard');
    const full = (await O('GET', `/leads/${l.id}`)).body;
    expect(full.history.map((h: { kind: string }) => h.kind)).toEqual(['stage', 'stage', 'stage', 'followup', 'stage', 'stage', 'note', 'stage', 'stage']);
    expect((await O('POST', `/leads/${l.id}/back`)).body.stage).toBe('vpm');
  });

  it('marks a lead lost with a reason, and reopens it', async () => {
    const l = (await O('POST', '/leads', { society: 'Sky Villas' })).body;
    expect((await O('POST', `/leads/${l.id}/lost`, { reason: 'x' })).status).toBe(400);
    expect((await O('POST', `/leads/${l.id}/lost`, { reason: 'Went with another vendor' })).body).toMatchObject({ stage: 'lost', lostReason: 'Went with another vendor' });
    expect((await O('POST', `/leads/${l.id}/advance`, {})).body.error.code).toBe('closed');
    expect((await O('POST', `/leads/${l.id}/reopen`)).body.stage).toBe('followup');
    expect((await O('DELETE', `/leads/${l.id}`)).status).toBe(204);
  });
});
