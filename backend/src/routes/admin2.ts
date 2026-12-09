import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Deps } from '../app.js';
import {
  associations, events, eventSuggestions, gratitudes, moderationItems, moderationTemplates, pollOptions, polls, posts, refreshTokens, replies, rsvps, staffRoles, standings, unitMembers, units, users, votes,
  type StaffRole,
} from '../db/schema.js';
import { audit } from '../lib/audit.js';
import { DELETION, eraseAccount } from '../lib/erase.js';
import { forgetBlocked, staffOf, userIdFrom } from '../lib/auth.js';
import { notify, residentsOf } from '../lib/community.js';
import { conflict, notFound, parse } from '../lib/http.js';

const Aid = z.object({ aid: z.uuid() });
const AidId = Aid.extend({ id: z.uuid() });
const ACTIONS = ['Allowed', 'Warned author', 'Rewrite suggested', 'Hidden'] as const;

/** Society Admin, Phase 2: moderation, events and polls, event ideas, residents' standing. */
export const admin2Routes = ({ config, db }: Deps): FastifyPluginAsync => async app => {
  const staff = async (req: FastifyRequest, roles: StaffRole[] = ['admin', 'committee', 'moderator', 'operator']) => {
    const { aid } = parse(Aid, req.params);
    return { aid, s: await staffOf(db, await userIdFrom(req, config.JWT_SECRET), aid, roles) };
  };

  /* ---------- moderation ---------- */
  app.get('/:aid/moderation', async req => {
    const { aid } = await staff(req);
    const { state } = parse(z.object({ state: z.enum(['open', 'done']).default('open') }), req.query);
    const rows = await db.select({
      id: moderationItems.id, number: moderationItems.number, kind: moderationItems.kind, text: moderationItems.text, category: moderationItems.category,
      severity: moderationItems.severity, reason: moderationItems.reason, context: moderationItems.context, state: moderationItems.state,
      action: moderationItems.action, createdAt: moderationItems.createdAt, resolvedAt: moderationItems.resolvedAt, authorId: moderationItems.authorId, by: users.name,
      unit: sql<string | null>`(select u.code from unit_members m join units u on u.id = m.unit_id where m.user_id = ${moderationItems.authorId} limit 1)`,
    }).from(moderationItems).leftJoin(users, eq(users.id, moderationItems.authorId))
      .where(and(eq(moderationItems.associationId, aid), eq(moderationItems.state, state), sql`${moderationItems.kind} <> ${DELETION}`)).orderBy(desc(moderationItems.createdAt));
    return rows.map(({ number, ...m }) => ({ ...m, ref: 'MOD-' + number, by: m.by ?? 'Former resident' }));
  });

  /**
   * The whole discussion feed, as residents see it plus what is held or hidden (QA S-04: the committee could only see
   * flagged items, so an ordinary post couldn't be checked from the web). Newest first; `state` narrows it.
   */
  app.get('/:aid/posts', async req => {
    const { aid } = await staff(req);
    const { state } = parse(z.object({ state: z.enum(['all', 'published', 'held', 'hidden']).default('all') }), req.query);
    const rows = await db.select({
      id: posts.id, number: posts.number, title: posts.title, body: posts.body, state: posts.state, pinned: posts.pinned, createdAt: posts.createdAt, by: users.name,
      unit: sql<string | null>`(select u.code from unit_members m join units u on u.id = m.unit_id where m.user_id = ${posts.authorId} limit 1)`,
      replies: sql<number>`(select count(*)::int from replies r where r.post_id = ${posts.id})`,
      reactions: sql<number>`(select count(*)::int from reactions x where x.post_id = ${posts.id})`,
    }).from(posts).leftJoin(users, eq(users.id, posts.authorId))
      .where(and(eq(posts.associationId, aid), state === 'all' ? undefined : eq(posts.state, state))).orderBy(desc(posts.createdAt)).limit(200);
    return rows.map(({ number, ...p }) => ({ ...p, ref: 'D-' + number, by: p.by ?? 'Former resident' }));
  });

  /** Hide a post from the feed, or put a hidden one back — always with a reason, which goes to the audit log. */
  app.post('/:aid/posts/:ref/visibility', async req => {
    const { aid, s } = await staff(req, ['admin', 'moderator', 'operator']);
    const { ref } = parse(Aid.extend({ ref: z.string().regex(/^D-\d+$/) }), req.params);
    const b = parse(z.object({ visible: z.boolean(), reason: z.string().trim().min(3, 'Say why').max(300), message: z.string().trim().max(500).optional() }), req.body);
    const [p] = await db.select().from(posts).where(and(eq(posts.associationId, aid), eq(posts.number, Number(ref.slice(2)))));
    if (!p) throw notFound('Post');
    const to = b.visible ? 'published' : 'hidden';
    if (p.state === to) return { ref, state: to };
    await db.update(posts).set({ state: to }).where(eq(posts.id, p.id));
    await audit(db, aid, s.userId, s.name, `discussion ${ref} ${b.visible ? 'restored' : 'hidden'} · reason: “${b.reason}”`);
    if (p.authorId) {
      await notify(db, [p.authorId], { kind: 'discussions', title: 'Update on your discussion post',
        body: b.message || (b.visible ? 'A moderator reviewed your post and it’s visible again.' : 'A moderator removed your post under the community guidelines.'), href: '/profile/account' });
    }
    return { ref, state: to };
  });

  /**
   * Decide an item. Allowed publishes held content; Hidden removes it; Warned author / Rewrite suggested
   * keep it out of view, tell the author, and (for a warning) count against their standing.
   */
  app.post('/:aid/moderation/:id/action', async req => {
    const { aid, s } = await staff(req, ['admin', 'moderator', 'operator']);
    const { id } = parse(AidId, req.params);
    // `message`: what the author is told (the console's "Message to the resident", often from a template);
    // `reason`: the moderator's internal note — it goes to the audit log only, never to the resident
    const { action, message, reason } = parse(z.object({
      action: z.enum(ACTIONS), message: z.string().trim().max(500).optional(), reason: z.string().trim().max(300).optional(),
    }), req.body);
    return db.transaction(async tx => {
      const [m] = await tx.select().from(moderationItems).where(and(eq(moderationItems.id, id), eq(moderationItems.associationId, aid))).for('update');
      if (!m) throw notFound('Item');
      if (m.kind === DELETION) throw conflict('wrong_queue', 'Account deletion requests are decided under Residents.');
      if (m.state === 'done') throw conflict('already_decided', 'Someone has already decided this one.');
      const visible = action === 'Allowed';
      if (m.targetId) {
        const state = visible ? 'published' : 'hidden';
        if (m.targetType === 'post') await tx.update(posts).set({ state }).where(eq(posts.id, m.targetId));
        if (m.targetType === 'reply') await tx.update(replies).set({ state }).where(eq(replies.id, m.targetId));
        // an allowed gratitude note is delivered; anything else stays undelivered
        if (m.targetType === 'gratitude' && visible) await tx.update(gratitudes).set({ state: 'sent' }).where(eq(gratitudes.id, m.targetId));
      }
      if (action === 'Warned author' && m.authorId) {
        await tx.insert(standings).values({ userId: m.authorId, associationId: aid, status: 'Warned', warnings: 1 })
          .onConflictDoUpdate({ target: [standings.userId, standings.associationId], set: { warnings: sql`${standings.warnings} + 1`, status: sql`case when ${standings.status} = 'Active' then 'Warned' else ${standings.status} end` } });
      }
      await tx.update(moderationItems).set({ state: 'done', action, resolvedBy: s.userId, resolvedAt: new Date() }).where(eq(moderationItems.id, id));
      if (m.authorId && m.category === 'Needs approval' && m.targetType === 'post' && m.targetId) {
        // an ordinary post the property manager approved or turned down: the author was waiting to hear, so it is said plainly
        const [p] = await tx.select({ number: posts.number, title: posts.title }).from(posts).where(eq(posts.id, m.targetId));
        await notify(tx, [m.authorId], visible
          ? { kind: 'messages', title: 'Your post is live', body: `“${p?.title ?? 'Your post'}” was approved — your neighbours can see it now.`, href: p ? '/discussions/D-' + p.number : '/discussions' }
          : { kind: 'messages', title: 'Your post wasn’t approved', body: message || `“${p?.title ?? 'Your post'}” wasn’t approved for the community feed.`, href: '/discussions' });
      } else if (m.authorId && !m.kind.startsWith('Reported')) {
        const body = message || (action === 'Allowed' ? 'A moderator reviewed it and it’s now visible.'
          : action === 'Rewrite suggested' ? 'A moderator asked for it to be rephrased before it can be posted.'
          : action === 'Warned author' ? 'It wasn’t published. Please keep posts respectful — this counts as a warning.'
          : 'A moderator removed it under the community guidelines.');
        await notify(tx, [m.authorId], { kind: 'discussions', title: 'Update on your ' + m.kind.toLowerCase(), body, href: '/profile/account' });
      }
      await audit(tx, aid, s.userId, s.name, `moderation MOD-${m.number} · ${action}${reason ? ` · reason: “${reason}”` : ''}`);
      return { ref: 'MOD-' + m.number, state: 'done', action };
    });
  });

  /* ---------- suggestion templates: ready-made messages for moderation decisions ---------- */
  const TEMPLATE_DEFAULTS: { action: (typeof ACTIONS)[number]; title: string; body: string }[] = [
    { action: 'Allowed', title: 'Approved', body: 'Thanks for your patience — a moderator reviewed your post and it’s now visible to everyone.' },
    { action: 'Rewrite suggested', title: 'Please rephrase', body: 'Your point is welcome — could you rephrase it so it’s about the issue, not a person? Then post it again.' },
    { action: 'Warned author', title: 'Respectful language', body: 'This wasn’t published because of the language used. Please keep posts kind and respectful — this counts as a warning.' },
    { action: 'Hidden', title: 'Marketplace post', body: 'Buying and selling posts belong on the notice board — everything else is welcome here.' },
    { action: 'Hidden', title: 'Personal details', body: 'This was removed because it shared someone’s personal details. Please don’t post phone numbers or flat details of others.' },
  ];
  const Template = z.object({ action: z.enum(ACTIONS), title: z.string().trim().min(2).max(60), body: z.string().trim().min(5).max(500) });

  /** the society's templates; a society that has none yet starts with a sensible set it can edit */
  app.get('/:aid/moderation-templates', async req => {
    const { aid } = await staff(req);
    const list = () => db.select().from(moderationTemplates).where(eq(moderationTemplates.associationId, aid)).orderBy(moderationTemplates.action, moderationTemplates.position, moderationTemplates.createdAt);
    let rows = await list();
    if (!rows.length) {
      await db.insert(moderationTemplates).values(TEMPLATE_DEFAULTS.map((t, i) => ({ ...t, associationId: aid, position: i })));
      rows = await list();
    }
    return rows.map(({ associationId: _a, ...t }) => t);
  });
  app.post('/:aid/moderation-templates', async (req, reply) => {
    const { aid, s } = await staff(req, ['admin', 'moderator', 'operator']);
    const b = parse(Template, req.body);
    const [t] = await db.insert(moderationTemplates).values({ ...b, associationId: aid, position: 999 }).returning();
    await audit(db, aid, s.userId, s.name, `suggestion template added · ${b.action} · “${b.title}”`);
    return reply.status(201).send(t);
  });
  app.put('/:aid/moderation-templates/:id', async req => {
    const { aid, s } = await staff(req, ['admin', 'moderator', 'operator']);
    const { id } = parse(AidId, req.params);
    const b = parse(Template.partial(), req.body);
    const [t] = await db.update(moderationTemplates).set(b).where(and(eq(moderationTemplates.id, id), eq(moderationTemplates.associationId, aid))).returning();
    if (!t) throw notFound('Template');
    await audit(db, aid, s.userId, s.name, `suggestion template edited · “${t.title}”`);
    return t;
  });
  app.delete('/:aid/moderation-templates/:id', async (req, reply) => {
    const { aid, s } = await staff(req, ['admin', 'moderator', 'operator']);
    const { id } = parse(AidId, req.params);
    const [t] = await db.delete(moderationTemplates).where(and(eq(moderationTemplates.id, id), eq(moderationTemplates.associationId, aid))).returning();
    if (!t) throw notFound('Template');
    await audit(db, aid, s.userId, s.name, `suggestion template removed · “${t.title}”`);
    return reply.status(204).send();
  });

  app.put('/:aid/moderation-threshold', async req => {
    const { aid, s } = await staff(req, ['admin', 'operator']);
    const { threshold } = parse(z.object({ threshold: z.enum(['Lenient', 'Standard', 'Strict']) }), req.body);
    await db.update(associations).set({ moderationThreshold: threshold }).where(eq(associations.id, aid));
    await audit(db, aid, s.userId, s.name, `abuse-guard threshold set to ${threshold}`);
    return { threshold };
  });

  /* ---------- events & polls ---------- */
  app.get('/:aid/events', async req => {
    const { aid } = await staff(req);
    return db.select({
      id: events.id, title: events.title, description: events.description, location: events.location, startsAt: events.startsAt, minutes: events.minutes, capacity: events.capacity,
      // counted from the RSVPs only: events.base_going was demo padding (374 RSVPs from 7 residents, QA S-03)
      going: sql<number>`(select count(*)::int from rsvps v where v.event_id = ${events.id} and v.status = 'Going')`,
      waitlist: sql<number>`(select count(*)::int from rsvps v where v.event_id = ${events.id} and v.status = 'Waitlist')`,
    }).from(events).where(and(eq(events.associationId, aid), sql`${events.startsAt} + make_interval(mins => ${events.minutes}) >= now()`)).orderBy(events.startsAt);
  });

  app.get('/:aid/polls', async req => {
    const { aid } = await staff(req);
    const list = await db.select().from(polls).where(eq(polls.associationId, aid)).orderBy(desc(polls.createdAt));
    const opts = await db.select({
      pollId: pollOptions.pollId, label: pollOptions.label, position: pollOptions.position,
      votes: sql<number>`(select count(*)::int from votes v where v.option_id = ${pollOptions.id})`, // cast votes only (QA S-03)
    }).from(pollOptions).innerJoin(polls, eq(polls.id, pollOptions.pollId)).where(eq(polls.associationId, aid)).orderBy(pollOptions.position);
    return list.map(p => ({
      id: p.id, question: p.question, eligibility: p.eligibility, closesAt: p.closesAt, closed: !!p.closedAt || p.closesAt.getTime() < Date.now(),
      options: opts.filter(o => o.pollId === p.id).map(o => ({ label: o.label, votes: o.votes })),
    }));
  });

  app.post('/:aid/events', async (req, reply) => {
    const { aid, s } = await staff(req, ['admin', 'committee', 'operator']);
    const b = parse(z.object({
      title: z.string().trim().min(3).max(80), description: z.string().trim().max(600).default(''), location: z.string().trim().min(2).max(80),
      startsAt: z.iso.datetime({ offset: true }), minutes: z.number().int().min(15).max(1440), capacity: z.number().int().min(1).max(100000), icon: z.string().max(40).optional(),
    }), req.body);
    const [e] = await db.insert(events).values({ ...b, startsAt: new Date(b.startsAt), associationId: aid }).returning();
    await notify(db, await residentsOf(db, aid), { kind: 'events', title: 'New event: ' + b.title, body: b.location, href: '/events' });
    await audit(db, aid, s.userId, s.name, `event published · ${b.title}`);
    return reply.status(201).send(e);
  });

  app.post('/:aid/polls', async (req, reply) => {
    const { aid, s } = await staff(req, ['admin', 'committee', 'operator']);
    const b = parse(z.object({
      question: z.string().trim().min(5).max(200), options: z.array(z.string().trim().min(1).max(80)).min(2).max(6),
      eligibility: z.enum(['all', 'owners']).default('all'), closesAt: z.iso.datetime({ offset: true }),
    }), req.body);
    if (new Date(b.closesAt).getTime() <= Date.now()) throw conflict('closes_in_past', 'The closing time must be in the future.');
    const poll = await db.transaction(async tx => {
      const [p] = await tx.insert(polls).values({ associationId: aid, question: b.question, eligibility: b.eligibility, closesAt: new Date(b.closesAt) }).returning();
      await tx.insert(pollOptions).values(b.options.map((label, position) => ({ pollId: p!.id, label, position })));
      return p!;
    });
    await notify(db, await residentsOf(db, aid), { kind: 'polls', title: 'New poll: ' + b.question, body: 'Voting is open', href: '/polls' });
    await audit(db, aid, s.userId, s.name, `poll opened · ${b.question}`);
    return reply.status(201).send(poll);
  });

  app.post('/:aid/polls/:id/close', async req => {
    const { aid, s } = await staff(req, ['admin', 'committee', 'operator']);
    const { id } = parse(AidId, req.params);
    const done = await db.update(polls).set({ closedAt: new Date() }).where(and(eq(polls.id, id), eq(polls.associationId, aid), sql`${polls.closedAt} is null`)).returning();
    if (!done.length) throw notFound('Open poll');
    await audit(db, aid, s.userId, s.name, `poll closed · ${done[0]!.question}`);
    return { closed: true };
  });

  /** votes on a poll: the ones cast in the app (QA S-03 — no seeded "votes counted before" any more) */
  const votesOn = async (pollId: string) => {
    const [cast] = (await db.select({ n: sql<number>`count(*)::int` }).from(votes).where(eq(votes.pollId, pollId))) as [{ n: number }];
    return cast.n;
  };

  /**
   * Correct a poll. Before anyone has voted, everything can change. Once votes are in, the question
   * and options are fixed (changing them would change what people voted for) and only the closing
   * time can move. A closed poll is final.
   */
  app.put('/:aid/polls/:id', async req => {
    const { aid, s } = await staff(req, ['admin', 'committee', 'operator']);
    const { id } = parse(AidId, req.params);
    const b = parse(z.object({
      question: z.string().trim().min(5).max(200), options: z.array(z.string().trim().min(1).max(80)).min(2).max(6),
      eligibility: z.enum(['all', 'owners']), closesAt: z.iso.datetime({ offset: true }),
    }).partial(), req.body);
    const [p] = await db.select().from(polls).where(and(eq(polls.id, id), eq(polls.associationId, aid)));
    if (!p) throw notFound('Poll');
    if (p.closedAt || p.closesAt.getTime() < Date.now()) throw conflict('poll_closed', 'This poll is closed and its result is final. Open a new poll instead.');
    if (b.closesAt && new Date(b.closesAt).getTime() <= Date.now()) throw conflict('closes_in_past', 'The closing time must be in the future.');
    if (b.options && new Set(b.options.map(o => o.toLowerCase())).size !== b.options.length) throw conflict('same_options', 'Two options are the same.');
    const was = await db.select().from(pollOptions).where(eq(pollOptions.pollId, id)).orderBy(pollOptions.position);
    const wording = (b.question !== undefined && b.question !== p.question) || (b.eligibility !== undefined && b.eligibility !== p.eligibility)
      || (b.options !== undefined && (b.options.length !== was.length || b.options.some((o, i) => o !== was[i]!.label)));
    const cast = await votesOn(id);
    if (wording && cast > 0) throw conflict('has_votes', `${cast} vote${cast === 1 ? ' has' : 's have'} been cast, so the question, options and who can vote are fixed. You can still change the closing time, or delete this poll and open a new one.`);
    await db.transaction(async tx => {
      await tx.update(polls).set({ ...(b.question ? { question: b.question } : {}), ...(b.eligibility ? { eligibility: b.eligibility } : {}), ...(b.closesAt ? { closesAt: new Date(b.closesAt) } : {}) }).where(eq(polls.id, id));
      if (wording && b.options) {
        await tx.delete(pollOptions).where(eq(pollOptions.pollId, id));
        await tx.insert(pollOptions).values(b.options.map((label, position) => ({ pollId: id, label, position })));
      }
      await audit(tx, aid, s.userId, s.name, `poll edited · ${b.question ?? p.question}`);
    });
    return { ok: true };
  });

  /** Remove a poll and every vote on it. */
  app.delete('/:aid/polls/:id', async (req, reply) => {
    const { aid, s } = await staff(req, ['admin', 'committee', 'operator']);
    const { id } = parse(AidId, req.params);
    const [p] = await db.select().from(polls).where(and(eq(polls.id, id), eq(polls.associationId, aid)));
    if (!p) throw notFound('Poll');
    const cast = await votesOn(id);
    await db.delete(polls).where(eq(polls.id, id));
    await audit(db, aid, s.userId, s.name, `poll deleted · ${p.question} · ${cast} vote${cast === 1 ? '' : 's'} discarded`);
    return reply.status(204).send();
  });

  /** who has said they are coming (or is waiting for a seat) — the people to tell when an event changes */
  const attendees = async (eventId: string) => (await db.select({ userId: rsvps.userId, status: rsvps.status }).from(rsvps).where(eq(rsvps.eventId, eventId)));

  /** Correct an event. People who have RSVP'd are told when the time or place moves. */
  app.put('/:aid/events/:id', async req => {
    const { aid, s } = await staff(req, ['admin', 'committee', 'operator']);
    const { id } = parse(AidId, req.params);
    const b = parse(z.object({
      title: z.string().trim().min(3).max(80), description: z.string().trim().max(600), location: z.string().trim().min(2).max(80),
      startsAt: z.iso.datetime({ offset: true }), minutes: z.number().int().min(15).max(1440), capacity: z.number().int().min(1).max(100000),
    }).partial(), req.body);
    const [e] = await db.select().from(events).where(and(eq(events.id, id), eq(events.associationId, aid)));
    if (!e) throw notFound('Event');
    const moved = (b.startsAt !== undefined && new Date(b.startsAt).getTime() !== e.startsAt.getTime()) || (b.location !== undefined && b.location !== e.location);
    if (b.startsAt && moved && new Date(b.startsAt).getTime() <= Date.now()) throw conflict('starts_in_past', 'The start time must be in the future.');
    const people = await attendees(id), going = people.filter(p => p.status === 'Going').length;
    if (b.capacity !== undefined && b.capacity < going) throw conflict('below_going', `${going} ${going === 1 ? 'person is' : 'people are'} already going, so the capacity can’t be lower than that.`);
    const { startsAt, ...rest } = b;
    const [now] = await db.update(events).set({ ...rest, ...(startsAt ? { startsAt: new Date(startsAt) } : {}) }).where(eq(events.id, id)).returning();
    if (moved) await notify(db, people.map(p => p.userId), { kind: 'events', title: 'Event changed: ' + now!.title, body: `Now ${now!.startsAt.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })} at ${now!.location}`, href: '/events' });
    await audit(db, aid, s.userId, s.name, `event edited · ${now!.title}`);
    return now;
  });

  /** Cancel an event: it disappears from the app and everyone who RSVP'd is told. */
  app.delete('/:aid/events/:id', async (req, reply) => {
    const { aid, s } = await staff(req, ['admin', 'committee', 'operator']);
    const { id } = parse(AidId, req.params);
    const [e] = await db.select().from(events).where(and(eq(events.id, id), eq(events.associationId, aid)));
    if (!e) throw notFound('Event');
    const people = await attendees(id);
    await db.delete(events).where(eq(events.id, id));
    if (e.startsAt.getTime() > Date.now()) await notify(db, people.map(p => p.userId), { kind: 'events', title: 'Event cancelled: ' + e.title, body: 'The society office has cancelled this event.', href: '/events' });
    await audit(db, aid, s.userId, s.name, `event deleted · ${e.title} · ${people.length} RSVP${people.length === 1 ? '' : 's'}`);
    return reply.status(204).send();
  });

  /* ---------- residents' event ideas ---------- */
  app.get('/:aid/event-suggestions', async req => {
    const { aid } = await staff(req);
    return db.select({ id: eventSuggestions.id, title: eventSuggestions.title, when: eventSuggestions.whenText, where: eventSuggestions.location, note: eventSuggestions.note, status: eventSuggestions.status, by: users.name, createdAt: eventSuggestions.createdAt })
      .from(eventSuggestions).leftJoin(users, eq(users.id, eventSuggestions.userId)).where(eq(eventSuggestions.associationId, aid)).orderBy(desc(eventSuggestions.createdAt));
  });

  app.post('/:aid/event-suggestions/:id/decision', async req => {
    const { aid, s } = await staff(req, ['admin', 'committee', 'operator']);
    const { id } = parse(AidId, req.params);
    const { decision } = parse(z.object({ decision: z.enum(['approved', 'declined']) }), req.body);
    const [sg] = await db.update(eventSuggestions).set({ status: decision }).where(and(eq(eventSuggestions.id, id), eq(eventSuggestions.associationId, aid), eq(eventSuggestions.status, 'pending'))).returning();
    if (!sg) throw notFound('Pending suggestion');
    if (sg.userId) await notify(db, [sg.userId], { kind: 'events', title: `Your event idea was ${decision}`, body: sg.title, href: '/events' });
    await audit(db, aid, s.userId, s.name, `event suggestion ${decision} · ${sg.title}`);
    return { status: decision };
  });

  /** counts for the dashboard that no list carries: gratitude notes delivered (the notes themselves stay private to their recipients) */
  app.get('/:aid/stats', async req => {
    const { aid } = await staff(req);
    const [g] = await db.select({ n: sql<number>`count(*)::int` }).from(gratitudes).where(and(eq(gratitudes.associationId, aid), eq(gratitudes.state, 'sent')));
    return { gratitudes: g?.n ?? 0 };
  });

  /**
   * Community health, for the console's Community page. Read-only and computed from what is already stored:
   * there is no sentiment score, so "positive" is the share of posts, replies and gratitude notes that passed
   * the safety check (nothing the check flagged; resident reports are counted separately). Days are IST days.
   */
  app.get('/:aid/community-insights', async req => {
    const { aid } = await staff(req);
    const q = async <T>(query: ReturnType<typeof sql>) => ((await db.execute(query)) as unknown as { rows: T[] }).rows;
    const today = sql`(now() at time zone 'Asia/Kolkata')::date`;
    const day = (col: string) => sql.raw(`(${col} at time zone 'Asia/Kolkata')::date`);

    const [members] = await q<{ total: number; active: number; prev: number }>(sql`
      with m as (select distinct m.user_id from unit_members m join units u on u.id = m.unit_id join users us on us.id = m.user_id
                 where u.association_id = ${aid} and m.status = 'active' and us.deleted_at is null)
      select (select count(*) from m)::int as total,
             (select count(distinct a.user_id) from active_days a join m on m.user_id = a.user_id where a.day > ${today} - 30)::int as active,
             (select count(distinct a.user_id) from active_days a join m on m.user_id = a.user_id where a.day > ${today} - 60 and a.day <= ${today} - 30)::int as prev`);

    // everything residents wrote, one row per piece, with the IST day it was written
    const content = sql`(
      select ${day('p.created_at')} as d from posts p where p.association_id = ${aid}
      union all select ${day('r.created_at')} from replies r join posts p on p.id = r.post_id where p.association_id = ${aid}
      union all select ${day('g.created_at')} from gratitudes g where g.association_id = ${aid})`;
    // what the safety check flagged (resident reports are not a verdict on tone)
    const flagged = sql`(select ${day('m.created_at')} as d from moderation_items m where m.association_id = ${aid} and m.category not in ('Reported by a resident', 'Needs approval', ${DELETION}))`;

    const [writing] = await q<{ today: number; yesterday: number; total30: number; flagged30: number; totalPrev: number; flaggedPrev: number }>(sql`
      select (select count(*) from posts p where p.association_id = ${aid} and ${day('p.created_at')} = ${today})::int
           + (select count(*) from replies r join posts p on p.id = r.post_id where p.association_id = ${aid} and ${day('r.created_at')} = ${today})::int as today,
             (select count(*) from posts p where p.association_id = ${aid} and ${day('p.created_at')} = ${today} - 1)::int
           + (select count(*) from replies r join posts p on p.id = r.post_id where p.association_id = ${aid} and ${day('r.created_at')} = ${today} - 1)::int as yesterday,
             (select count(*) from ${content} c where c.d > ${today} - 30)::int as total30,
             (select count(*) from ${flagged} f where f.d > ${today} - 30)::int as flagged30,
             (select count(*) from ${content} c where c.d > ${today} - 60 and c.d <= ${today} - 30)::int as "totalPrev",
             (select count(*) from ${flagged} f where f.d > ${today} - 60 and f.d <= ${today} - 30)::int as "flaggedPrev"`);

    const [held] = await q<{ now: number; prev: number }>(sql`
      with h as (
        select ${day('p.created_at')} as d from posts p where p.association_id = ${aid} and p.state <> 'published'
          -- an ordinary post waiting for (or turned down at) the property manager's approval was never held by the safety check
          and not exists (select 1 from moderation_items m where m.target_id = p.id and m.category = 'Needs approval')
        union all select ${day('r.created_at')} from replies r join posts p on p.id = r.post_id where p.association_id = ${aid} and r.state <> 'published'
        union all select ${day('g.created_at')} from gratitudes g where g.association_id = ${aid} and g.state = 'held')
      select count(*) filter (where d > ${today} - 30)::int as now, count(*) filter (where d > ${today} - 60 and d <= ${today} - 30)::int as prev from h`);

    // last 7 months, oldest first — share of writing that passed the safety check
    const trend = await q<{ month: string; total: number; flagged: number }>(sql`
      with months as (select generate_series(date_trunc('month', ${today}) - interval '6 months', date_trunc('month', ${today}), interval '1 month')::date as m)
      select to_char(months.m, 'Mon') as month,
             (select count(*) from ${content} c where date_trunc('month', c.d) = months.m)::int as total,
             (select count(*) from ${flagged} f where date_trunc('month', f.d) = months.m)::int as flagged
      from months order by months.m`);

    // last 7 days, oldest first — new flags and reports against decisions made
    const week = await q<{ day: string; reported: number; resolved: number }>(sql`
      with days as (select generate_series(${today} - 6, ${today}, interval '1 day')::date as d)
      select to_char(days.d, 'Dy') as day,
             (select count(*) from moderation_items m where m.association_id = ${aid} and ${day('m.created_at')} = days.d)::int as reported,
             (select count(*) from moderation_items m where m.association_id = ${aid} and m.resolved_at is not null and ${day('m.resolved_at')} = days.d)::int as resolved
      from days order by days.d`);

    const alerts = await db.select({ id: moderationItems.id, number: moderationItems.number, kind: moderationItems.kind, category: moderationItems.category,
      severity: moderationItems.severity, state: moderationItems.state, createdAt: moderationItems.createdAt, by: users.name })
      .from(moderationItems).leftJoin(users, eq(users.id, moderationItems.authorId))
      .where(eq(moderationItems.associationId, aid)).orderBy(desc(moderationItems.createdAt)).limit(4);

    // who sends the most thanks — counts only, never the notes themselves (they are private to the recipient)
    const givers = await q<{ id: string | null; name: string; n: number }>(sql`
      select g.from_id as id, coalesce(u.name, 'Former resident') as name, count(*)::int as n from gratitudes g left join users u on u.id = g.from_id
      where g.association_id = ${aid} and g.state = 'sent' and ${day('g.created_at')} > ${today} - 30
      group by g.from_id, u.name order by n desc, name limit 5`);

    // which tones residents asked the assistant to rewrite in — last 30 days, most used first
    const tones = await q<{ tone: string; n: number }>(sql`
      select tone, count(*)::int as n from tone_uses where association_id = ${aid} and ${day('created_at')} > ${today} - 30
      group by tone order by n desc, tone`);

    const share = (total: number, bad: number) => (total ? Math.round(((total - Math.min(bad, total)) / total) * 100) : null);
    return {
      members: { total: members?.total ?? 0, active: members?.active ?? 0, prev: members?.prev ?? 0 },
      posts: { today: writing?.today ?? 0, yesterday: writing?.yesterday ?? 0 },
      positive: { now: share(writing?.total30 ?? 0, writing?.flagged30 ?? 0), prev: share(writing?.totalPrev ?? 0, writing?.flaggedPrev ?? 0), written: writing?.total30 ?? 0 },
      held: { now: held?.now ?? 0, prev: held?.prev ?? 0 },
      trend: trend.map(t => ({ month: t.month, total: t.total, positive: share(t.total, t.flagged) })),
      week,
      alerts: alerts.map(({ number, ...a }) => ({ ...a, ref: 'MOD-' + number, by: a.by ?? 'Former resident' })),
      givers,
      tones,
    };
  });

  /* ---------- people ---------- */
  app.get('/:aid/users', async req => {
    const { aid } = await staff(req);
    return db.select({
      userId: users.id, name: users.name, unit: units.code, role: unitMembers.role, memberStatus: unitMembers.status, memberId: unitMembers.id,
      status: sql<string>`coalesce(${standings.status}, 'Active')`, warnings: sql<number>`coalesce(${standings.warnings}, 0)`,
      // signed in to the app at least once (a session was ever opened), as against registered by the office and not yet in
      appActive: sql<boolean>`exists(select 1 from refresh_tokens r where r.user_id = ${users.id})`,
    }).from(unitMembers).innerJoin(units, eq(units.id, unitMembers.unitId)).innerJoin(users, eq(users.id, unitMembers.userId))
      .leftJoin(standings, and(eq(standings.userId, users.id), eq(standings.associationId, aid)))
      .where(eq(units.associationId, aid)).orderBy(units.code, users.name);
  });

  app.put('/:aid/users/:id/standing', async req => {
    const { aid, s } = await staff(req, ['admin', 'operator']);
    const { id } = parse(AidId, req.params);
    // a block shuts someone out of the app altogether, so the office says why — kept in the audit log
    const { status, reason } = parse(z.object({ status: z.enum(['Active', 'Warned', 'Restricted', 'Suspended', 'Blocked']), reason: z.string().trim().max(300).optional() })
      .refine(b => b.status !== 'Blocked' || (b.reason ?? '').length >= 3, { message: 'Give a reason for blocking this resident.', path: ['reason'] }), req.body);
    if (status === 'Blocked' && id === s.userId) throw conflict('own_account', 'You can’t block your own account.');
    const [m] = await db.select({ name: users.name }).from(unitMembers).innerJoin(units, eq(units.id, unitMembers.unitId)).innerJoin(users, eq(users.id, unitMembers.userId))
      .where(and(eq(unitMembers.userId, id), eq(units.associationId, aid)));
    if (!m) throw notFound('Resident');
    await db.insert(standings).values({ userId: id, associationId: aid, status }).onConflictDoUpdate({ target: [standings.userId, standings.associationId], set: { status } });
    forgetBlocked(db, id); // a block, or an unblock, counts from this request on
    // blocked means out of the app now, not when their session next runs out
    if (status === 'Blocked') await db.update(refreshTokens).set({ revokedAt: new Date() }).where(and(eq(refreshTokens.userId, id), isNull(refreshTokens.revokedAt)));
    await audit(db, aid, s.userId, s.name, status === 'Blocked' ? `blocked ${m.name} from the app · reason: “${reason}”` : `standing of ${m.name} set to ${status}${reason ? ` · reason: “${reason}”` : ''}`);
    return { status };
  });

  /**
   * Delete a resident for good: their account, sign-in, posts and private data are erased, and they leave every flat.
   * The issues they raised stay as anonymous records. There is no undo, so this is the society admin's alone, and it
   * refuses anyone who is also on the console team (their console sign-in would go with it) or lives in another society too.
   */
  /** who may be erased from this society's console: a resident here only, not the admin, not on a team, not living elsewhere too */
  const erasable = async (aid: string, id: string, adminId: string) => {
    if (id === adminId) throw conflict('own_account', 'You can’t delete your own account.');
    const homes = await db.select({ name: users.name, unit: units.code, associationId: units.associationId }).from(unitMembers)
      .innerJoin(units, eq(units.id, unitMembers.unitId)).innerJoin(users, eq(users.id, unitMembers.userId)).where(eq(unitMembers.userId, id));
    const here = homes.filter(h => h.associationId === aid);
    if (!here.length) throw notFound('Resident');
    if (homes.length > here.length) throw conflict('lives_elsewhere', 'This person is also registered in another society, so their account can’t be deleted from here. Remove them from the flat instead.');
    const [onTeam] = await db.select({ id: staffRoles.id }).from(staffRoles).where(eq(staffRoles.userId, id)).limit(1);
    if (onTeam) throw conflict('on_team', 'This person also signs in to a console or the gate. Remove them under Team & access (or Gate → Guards) first.');
    return here;
  };

  app.delete('/:aid/users/:id', async (req, reply) => {
    const { aid, s } = await staff(req, ['admin']);
    const { id } = parse(AidId, req.params);
    const here = await erasable(aid, id, s.userId);
    await db.transaction(async tx => {
      await eraseAccount(tx, id);
      await audit(tx, aid, s.userId, s.name, `resident deleted permanently · ${here[0]!.name} (${here.map(h => h.unit).join(', ')})`);
    });
    return reply.status(204).send();
  });

  /* ---------- residents' requests to delete their account ---------- */
  /** waiting ones first, then the last 30 days' decisions */
  app.get('/:aid/deletion-requests', async req => {
    const { aid } = await staff(req, ['admin']);
    const rows = await db.select({
      id: moderationItems.id, userId: moderationItems.authorId, reason: moderationItems.text, unit: moderationItems.context, state: moderationItems.state,
      action: moderationItems.action, createdAt: moderationItems.createdAt, resolvedAt: moderationItems.resolvedAt, name: users.name, phone: users.phone,
    }).from(moderationItems).leftJoin(users, eq(users.id, moderationItems.authorId))
      .where(and(eq(moderationItems.associationId, aid), eq(moderationItems.kind, DELETION),
        sql`(${moderationItems.state} = 'open' or ${moderationItems.resolvedAt} > now() - interval '30 days')`))
      .orderBy(desc(sql`${moderationItems.state} = 'open'`), desc(moderationItems.createdAt));
    return rows.map(({ action, ...r }) => ({ ...r, decision: r.state === 'open' ? null : action === 'Allowed' ? 'approved' : 'declined' }));
  });

  /** approve (the account is erased, as with Delete permanently) or decline (the resident is told why) */
  app.post('/:aid/deletion-requests/:id', async req => {
    const { aid, s } = await staff(req, ['admin']);
    const { id } = parse(AidId, req.params);
    const b = parse(z.object({ approve: z.boolean(), message: z.string().trim().max(300).optional() }), req.body);
    const [m] = await db.select().from(moderationItems).where(and(eq(moderationItems.id, id), eq(moderationItems.associationId, aid), eq(moderationItems.kind, DELETION)));
    if (!m) throw notFound('Request');
    if (m.state === 'done') throw conflict('already_decided', 'Someone has already decided this one.');
    if (!m.authorId) throw conflict('gone', 'This account no longer exists.');
    if (b.approve) {
      const here = await erasable(aid, m.authorId, s.userId);
      await db.transaction(async tx => {
        await eraseAccount(tx, m.authorId!);
        await tx.update(moderationItems).set({ state: 'done', action: 'Allowed', resolvedBy: s.userId, resolvedAt: new Date() }).where(eq(moderationItems.id, m.id));
        await audit(tx, aid, s.userId, s.name, `account deletion request approved · account erased · ${here[0]!.name} (${here.map(h => h.unit).join(', ')})`);
      });
      return { state: 'approved' };
    }
    // the answer is kept with the request, so the resident sees it in the app as well as in the alert
    await db.update(moderationItems).set({ state: 'done', action: 'Hidden', resolvedBy: s.userId, resolvedAt: new Date(), reason: b.message ? 'Declined: ' + b.message : m.reason })
      .where(eq(moderationItems.id, m.id));
    await audit(db, aid, s.userId, s.name, `account deletion request declined · ${m.context}${b.message ? ` · “${b.message}”` : ''}`);
    await notify(db, [m.authorId], { kind: 'messages', title: 'Your account wasn’t deleted', body: b.message || 'The society office declined your request to delete your account. Contact them from the Directory if you have questions.', href: '/profile/account' });
    return { state: 'declined' };
  });

  /** verify a household member an owner added — they can sign in from then on */
  app.post('/:aid/members/:id/verify', async req => {
    const { aid, s } = await staff(req, ['admin', 'operator']);
    const { id } = parse(AidId, req.params);
    const [m] = await db.select({ id: unitMembers.id, userId: unitMembers.userId, unit: units.code, name: users.name }).from(unitMembers)
      .innerJoin(units, eq(units.id, unitMembers.unitId)).innerJoin(users, eq(users.id, unitMembers.userId))
      .where(and(eq(unitMembers.id, id), eq(units.associationId, aid), eq(unitMembers.status, 'pending')));
    if (!m) throw notFound('Pending member');
    await db.update(unitMembers).set({ status: 'active' }).where(eq(unitMembers.id, id));
    await audit(db, aid, s.userId, s.name, `member verified · ${m.name} → ${m.unit}`);
    return { status: 'active' };
  });
};
