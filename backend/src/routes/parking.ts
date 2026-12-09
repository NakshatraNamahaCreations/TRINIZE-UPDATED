import { and, desc, eq, gte, ilike, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Deps } from '../app.js';
import { notifications, parkingLog, staffRoles, unitMembers, units, users, vehicles } from '../db/schema.js';
import { audit } from '../lib/audit.js';
import { residentOf, staffOf, userIdFrom } from '../lib/auth.js';
import { notify } from '../lib/community.js';
import { badRequest, conflict, forbidden, notFound, parse } from '../lib/http.js';
import { likeOf } from '../lib/paging.js';

/** a car number as stored: capitals and digits only — "ka 01 ab 1234" and "KA-01-AB-1234" are the same car */
export const tidyPlate = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');
const plateOk = (p: string) => p.length >= 4 && p.length <= 12 && /\d/.test(p) && /[A-Z]/.test(p);
/** KA01AB1234 → KA 01 AB 1234, for people to read; anything else as it is */
export const showPlate = (p: string) => p.match(/^([A-Z]{2})(\d{1,2})([A-Z]{0,3})(\d{1,4})$/)?.slice(1).filter(Boolean).join(' ') ?? p;
const hm = (d: Date) => d.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' });
/** a guard who tapped the wrong button can take it back this long afterwards */
const UNDO_MS = 2 * 60_000;
const isOpenTwice = (e: unknown) => {
  const c = (e as { code?: string; cause?: { code?: string } }) ?? {};
  return c.code === '23505' || c.cause?.code === '23505';
};

/**
 * Residents' cars at the parking gate.
 *   /v1/gate/parking/*        the guard: find a flat or a car, tap IN / OUT, take back a wrong tap
 *   /v1/parking               the resident: their flat's cars and when they came and went
 *   /v1/admin/:aid/parking*   the office: inside now, the log, and fixing or removing a car
 */
export const parkingRoutes = ({ config, db }: Deps): FastifyPluginAsync => async app => {
  const uid = (req: FastifyRequest) => userIdFrom(req, config.JWT_SECRET);

  const guardOf = async (req: FastifyRequest) => {
    const userId = await uid(req);
    const [g] = await db.select({ userId: users.id, name: users.name, associationId: staffRoles.associationId, gate: staffRoles.title })
      .from(staffRoles).innerJoin(users, eq(users.id, staffRoles.userId))
      .where(and(eq(staffRoles.userId, userId), eq(staffRoles.role, 'guard'), isNull(users.deletedAt)));
    if (!g?.associationId) throw forbidden('This number isn’t set up as a security guard.');
    return { userId: g.userId, name: g.name, associationId: g.associationId, gate: g.gate ?? 'Main gate' };
  };

  /** each car with whether it is inside now, and since when (in, or last out) */
  const carsOf = async (where: ReturnType<typeof and>) => {
    const rows = await db.select({ id: vehicles.id, unitId: vehicles.unitId, number: vehicles.number, unit: units.code, unitLabel: units.label }).from(vehicles)
      .innerJoin(units, eq(units.id, vehicles.unitId)).where(and(eq(vehicles.active, true), where)).orderBy(units.code, vehicles.number);
    if (!rows.length) return [];
    const last = await db.selectDistinctOn([parkingLog.vehicleId], { vehicleId: parkingLog.vehicleId, logId: parkingLog.id, inAt: parkingLog.inAt, outAt: parkingLog.outAt })
      .from(parkingLog).where(inArray(parkingLog.vehicleId, rows.map(r => r.id))).orderBy(parkingLog.vehicleId, desc(parkingLog.inAt));
    return rows.map(r => {
      const l = last.find(x => x.vehicleId === r.id);
      return { ...r, inside: !!l && !l.outAt, since: l ? (l.outAt ?? l.inAt) : null, logId: l?.logId ?? null };
    });
  };
  const membersOf = async (unitId: string) =>
    (await db.select({ userId: unitMembers.userId }).from(unitMembers).where(and(eq(unitMembers.unitId, unitId), eq(unitMembers.status, 'active')))).map(m => m.userId);
  const titleOf = (number: string, went: 'in' | 'out') => (went === 'in' ? `Your car ${showPlate(number)} came in` : `Your car ${showPlate(number)} went out`);
  const tell = async (unitId: string, number: string, went: 'in' | 'out', gate: string, at: Date) =>
    notify(db, await membersOf(unitId), { kind: 'parking', title: titleOf(number, went), body: `${gate} · ${hm(at)}`, href: '/gate/cars' });
  /** a tap taken back: the flat's note about it goes too, so their list doesn't say the car came or went when it didn't */
  const untell = async (unitId: string, number: string, went: 'in' | 'out', at: Date) => {
    const to = await membersOf(unitId);
    if (!to.length) return;
    // only the newest such note for each person: an earlier, real "came in" stays
    const last = await db.selectDistinctOn([notifications.userId], { id: notifications.id }).from(notifications)
      .where(and(inArray(notifications.userId, to), eq(notifications.kind, 'parking'), eq(notifications.title, titleOf(number, went)),
        gte(notifications.createdAt, new Date(at.getTime() - 5000))))
      .orderBy(notifications.userId, desc(notifications.createdAt));
    if (last.length) await db.delete(notifications).where(inArray(notifications.id, last.map(x => x.id)));
  };

  /* ======================= the guard ======================= */

  /** a flat number, part of a car number, or a resident's name: the flats that match, each with its cars */
  app.get('/gate/parking/find', async req => {
    const g = await guardOf(req);
    const { q } = parse(z.object({ q: z.string().trim().min(1).max(40) }), req.query);
    const like = likeOf(q), plate = tidyPlate(q);
    const hits = await db.selectDistinct({ id: units.id, code: units.code, label: units.label }).from(units)
      .leftJoin(vehicles, and(eq(vehicles.unitId, units.id), eq(vehicles.active, true)))
      .leftJoin(unitMembers, and(eq(unitMembers.unitId, units.id), eq(unitMembers.status, 'active')))
      .leftJoin(users, eq(users.id, unitMembers.userId))
      .where(and(eq(units.associationId, g.associationId), or(ilike(units.code, like), ilike(units.label, like), ilike(users.name, like),
        plate.length >= 2 ? ilike(vehicles.number, likeOf(plate)) : undefined)))
      .orderBy(units.code).limit(10);
    if (!hits.length) return [];
    const ids = hits.map(h => h.id);
    const [people, cars] = await Promise.all([
      db.select({ unitId: unitMembers.unitId, name: users.name }).from(unitMembers).innerJoin(users, eq(users.id, unitMembers.userId))
        .where(and(inArray(unitMembers.unitId, ids), eq(unitMembers.status, 'active'), isNull(users.deletedAt))),
      carsOf(inArray(vehicles.unitId, ids)),
    ]);
    // names only — a guard has no need for residents' phone numbers
    return hits.map(h => ({ ...h, residents: people.filter(p => p.unitId === h.id).map(p => p.name), cars: cars.filter(c => c.unitId === h.id) }));
  });

  /** every resident car inside now, newest in first */
  app.get('/gate/parking/inside', async req => {
    const g = await guardOf(req);
    return insideOf(g.associationId);
  });
  const insideOf = (associationId: string) => db.select({ id: vehicles.id, logId: parkingLog.id, number: vehicles.number, unit: units.code, inAt: parkingLog.inAt, inGuardName: parkingLog.inGuardName })
    .from(parkingLog).innerJoin(vehicles, eq(vehicles.id, parkingLog.vehicleId)).leftJoin(units, eq(units.id, vehicles.unitId))
    .where(and(eq(parkingLog.associationId, associationId), isNull(parkingLog.outAt))).orderBy(desc(parkingLog.inAt)).limit(500);

  /** IN: a car already listed (vehicleId), or a flat's car the gate is seeing for the first time (unitId + number) */
  app.post('/gate/parking/in', async (req, reply) => {
    const g = await guardOf(req);
    const b = parse(z.union([z.object({ vehicleId: z.uuid() }), z.object({ unitId: z.uuid(), number: z.string().max(20) })]), req.body);
    let car: { id: string; unitId: string; number: string };
    if ('vehicleId' in b) {
      const [v] = await db.select().from(vehicles).where(and(eq(vehicles.id, b.vehicleId), eq(vehicles.associationId, g.associationId), eq(vehicles.active, true)));
      if (!v) throw notFound('That car');
      car = v;
    } else {
      const number = tidyPlate(b.number);
      if (!plateOk(number)) throw badRequest('bad_number', 'Type the full car number, e.g. KA01AB1234.');
      const [u] = await db.select({ id: units.id }).from(units).where(and(eq(units.id, b.unitId), eq(units.associationId, g.associationId)));
      if (!u) throw notFound('That flat');
      const [had] = await db.select({ v: vehicles, unit: units.code }).from(vehicles).innerJoin(units, eq(units.id, vehicles.unitId))
        .where(and(eq(vehicles.associationId, g.associationId), eq(vehicles.number, number)));
      if (had?.v.active && had.v.unitId !== u.id) throw conflict('other_flat', `${showPlate(number)} is listed under flat ${had.unit}. Ask the office to move it if it has changed hands.`);
      if (had) {
        // the office had removed it: the flat it is arriving for now takes it back
        if (!had.v.active) await db.update(vehicles).set({ active: true, unitId: u.id }).where(eq(vehicles.id, had.v.id));
        car = { id: had.v.id, unitId: u.id, number };
      } else {
        const [v] = await db.insert(vehicles).values({ associationId: g.associationId, unitId: u.id, number, addedBy: g.userId, addedByName: g.name }).returning();
        car = v!;
      }
    }
    let row;
    try {
      [row] = await db.insert(parkingLog).values({ associationId: g.associationId, vehicleId: car.id, unitId: car.unitId, number: car.number, gate: g.gate, inGuardId: g.userId, inGuardName: g.name }).returning();
    } catch (e) {
      if (isOpenTwice(e)) throw conflict('already_in', `${showPlate(car.number)} is already inside.`);
      throw e;
    }
    await tell(car.unitId, car.number, 'in', g.gate, row!.inAt);
    return reply.status(201).send({ logId: row!.id, vehicleId: car.id, number: car.number, inAt: row!.inAt });
  });

  app.post('/gate/parking/out', async req => {
    const g = await guardOf(req);
    const { vehicleId } = parse(z.object({ vehicleId: z.uuid() }), req.body);
    const now = new Date();
    const [row] = await db.update(parkingLog).set({ outAt: now, outGuardId: g.userId, outGuardName: g.name })
      .where(and(eq(parkingLog.vehicleId, vehicleId), eq(parkingLog.associationId, g.associationId), isNull(parkingLog.outAt))).returning();
    if (!row) {
      const [v] = await db.select({ number: vehicles.number }).from(vehicles).where(and(eq(vehicles.id, vehicleId), eq(vehicles.associationId, g.associationId)));
      if (!v) throw notFound('That car');
      throw conflict('not_inside', `${showPlate(v.number)} is not inside.`);
    }
    // the flat and number the car has now (the office may have moved or corrected it while it was parked)
    const [v] = await db.select({ unitId: vehicles.unitId, number: vehicles.number }).from(vehicles).where(eq(vehicles.id, vehicleId));
    const flat = v?.unitId ?? row.unitId;
    if (flat) await tell(flat, v?.number ?? row.number, 'out', g.gate, now);
    return { logId: row.id, vehicleId, number: row.number, outAt: now };
  });

  /** a wrong tap, taken back by the guard who made it, within two minutes */
  app.post('/gate/parking/undo', async req => {
    const g = await guardOf(req);
    const b = parse(z.object({ logId: z.uuid(), action: z.enum(['in', 'out']) }), req.body);
    const [l] = await db.select().from(parkingLog).where(and(eq(parkingLog.id, b.logId), eq(parkingLog.associationId, g.associationId)));
    if (!l) throw notFound('That entry');
    const at = b.action === 'in' ? l.inAt : l.outAt;
    const by = b.action === 'in' ? l.inGuardId : l.outGuardId;
    const matches = b.action === 'in' ? !l.outAt : !!l.outAt;
    if (!matches || !at || by !== g.userId || Date.now() - at.getTime() > UNDO_MS) throw conflict('too_late', 'This can no longer be undone. Tap IN or OUT again instead.');
    if (b.action === 'in') await db.delete(parkingLog).where(eq(parkingLog.id, l.id));
    else {
      try { await db.update(parkingLog).set({ outAt: null, outGuardId: null, outGuardName: null }).where(eq(parkingLog.id, l.id)); }
      catch (e) { if (isOpenTwice(e)) throw conflict('too_late', 'This car has already come back in.'); throw e; }
    }
    // the note went to the flat and number the car had when it was tapped — the same as now, this soon afterwards
    const [v] = await db.select({ unitId: vehicles.unitId, number: vehicles.number }).from(vehicles).where(eq(vehicles.id, l.vehicleId));
    const flat = v?.unitId ?? l.unitId;
    if (flat) await untell(flat, v?.number ?? l.number, b.action, at);
    return { undone: true };
  });

  /* ======================= the resident ======================= */
  app.get('/parking', async req => {
    const r = await residentOf(db, await uid(req));
    const since = new Date(Date.now() - 30 * 864e5);
    const [cars, log] = await Promise.all([
      carsOf(eq(vehicles.unitId, r.unitId)),
      db.select({ id: parkingLog.id, number: parkingLog.number, gate: parkingLog.gate, inAt: parkingLog.inAt, outAt: parkingLog.outAt }).from(parkingLog)
        .where(and(eq(parkingLog.unitId, r.unitId), gte(parkingLog.inAt, since))).orderBy(desc(parkingLog.inAt)).limit(100),
    ]);
    return { cars: cars.map(({ unitId: _u, unitLabel: _l, logId: _i, ...c }) => c), log };
  });

  /* ======================= the society office ======================= */
  const office = async (req: FastifyRequest) => {
    const { aid } = parse(z.object({ aid: z.uuid() }), req.params);
    return { aid, staff: await staffOf(db, await uid(req), aid, ['admin', 'committee']) };
  };

  /** inside now, and every car the gate knows (with whether it is inside) */
  app.get('/admin/:aid/parking', async req => {
    const { aid } = await office(req);
    const [inside, cars, removed] = await Promise.all([
      insideOf(aid),
      carsOf(eq(vehicles.associationId, aid)),
      db.select({ id: vehicles.id, number: vehicles.number, unit: units.code }).from(vehicles).innerJoin(units, eq(units.id, vehicles.unitId))
        .where(and(eq(vehicles.associationId, aid), eq(vehicles.active, false))).orderBy(vehicles.number),
    ]);
    return { inside, cars, removed };
  });

  /** the log: newest first, up to 500 rows; by dates, and a flat or car number */
  app.get('/admin/:aid/parking/log', async req => {
    const { aid } = await office(req);
    const f = parse(z.object({ from: z.iso.date().optional(), to: z.iso.date().optional(), q: z.string().trim().max(40).optional() }), req.query);
    const plate = f.q ? tidyPlate(f.q) : '';
    return db.select({ id: parkingLog.id, number: parkingLog.number, unit: units.code, gate: parkingLog.gate, inAt: parkingLog.inAt, inGuardName: parkingLog.inGuardName, outAt: parkingLog.outAt, outGuardName: parkingLog.outGuardName })
      .from(parkingLog).leftJoin(units, eq(units.id, parkingLog.unitId))
      .where(and(eq(parkingLog.associationId, aid),
        f.from ? gte(parkingLog.inAt, new Date(f.from + 'T00:00:00+05:30')) : undefined,
        f.to ? lte(parkingLog.inAt, new Date(f.to + 'T23:59:59+05:30')) : undefined,
        f.q ? or(ilike(units.code, likeOf(f.q)), plate ? ilike(parkingLog.number, likeOf(plate)) : undefined) : undefined))
      .orderBy(desc(parkingLog.inAt)).limit(500);
  });

  /** fix a number, move a car to another flat, or remove it (its history stays) */
  app.put('/admin/:aid/vehicles/:id', async req => {
    const { aid, staff } = await office(req);
    const { id } = parse(z.object({ aid: z.uuid(), id: z.uuid() }), req.params);
    const b = parse(z.object({ number: z.string().max(20).optional(), unitId: z.uuid().optional(), active: z.boolean().optional() }), req.body);
    const [v] = await db.select().from(vehicles).where(and(eq(vehicles.id, id), eq(vehicles.associationId, aid)));
    if (!v) throw notFound('That car');
    const set: Partial<typeof vehicles.$inferInsert> = {};
    if (b.number !== undefined) {
      const number = tidyPlate(b.number);
      if (!plateOk(number)) throw badRequest('bad_number', 'Type the full car number, e.g. KA01AB1234.');
      const [dup] = await db.select({ id: vehicles.id }).from(vehicles).where(and(eq(vehicles.associationId, aid), eq(vehicles.number, number)));
      if (dup && dup.id !== id) throw conflict('number_taken', `${showPlate(number)} is already listed.`);
      set.number = number;
    }
    if (b.unitId !== undefined) {
      const [u] = await db.select({ id: units.id }).from(units).where(and(eq(units.id, b.unitId), eq(units.associationId, aid)));
      if (!u) throw notFound('That flat');
      set.unitId = u.id;
    }
    if (b.active !== undefined) set.active = b.active;
    if (!Object.keys(set).length) return v;
    const [n] = await db.update(vehicles).set(set).where(eq(vehicles.id, id)).returning();
    const [flat] = await db.select({ code: units.code }).from(units).where(eq(units.id, n!.unitId));
    await audit(db, aid, staff.userId, staff.name, b.active === false ? `car removed · ${showPlate(v.number)}`
      : `car updated · ${showPlate(n!.number)} · flat ${flat?.code ?? ''}${b.active === true ? ' · restored' : ''}`);
    return n;
  });
};
