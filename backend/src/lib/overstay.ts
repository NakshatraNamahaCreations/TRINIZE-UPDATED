import { and, eq, gte, inArray, isNotNull, isNull, lt } from 'drizzle-orm';
import type { DB } from '../db/client.js';
import { associations, staffRoles, unitMembers, units, users, visitAlerts, visits } from '../db/schema.js';
import { audit } from './audit.js';
import { notify } from './community.js';
import { visitChanged } from './gate-live.js';
import { staffOfSociety } from './maintenance.js';
import type { Messenger } from './messenger.js';

/**
 * A delivery person is let in to drop a parcel at a flat and come back out. One still inside five minutes after
 * the gate let them in is worth a look: the society's managers (its property manager and its office) are alerted,
 * and so is the delivery person — by text to the number the gate took, and on their own check-in screen if they
 * checked themselves in with the gate's QR. The guard's list marks them as overdue the whole time.
 *
 * Each delivery is alerted once. Coming out ("Left") ends it; nothing is sent for anyone who left in time.
 */
export const DELIVERY_OVERSTAY_MS = 5 * 60_000;
/** an entry older than this is a forgotten exit, not someone still inside — no alert for it (and none on the first run after deploying) */
const LOOK_BACK_MS = 3 * 60 * 60_000;

/** a delivery inside past its five minutes: the guard's list, the office and the visitor's screen all show it */
export const deliveryOverdue = (v: { kind: string; status: string; enteredAt: Date | null }, now = Date.now()) =>
  v.kind === 'delivery' && v.status === 'Inside' && !!v.enteredAt && now - v.enteredAt.getTime() >= DELIVERY_OVERSTAY_MS;

const mins = (ms: number) => Math.max(5, Math.floor(ms / 60_000));

/** Find every delivery past its five minutes that hasn't been alerted yet, and alert it. Returns how many were alerted. */
export async function alertOverstays(db: DB, messenger: Messenger, now = new Date()) {
  const due = await db.select({ v: visits, unit: units.code, society: associations.name })
    .from(visits)
    .leftJoin(units, eq(units.id, visits.unitId))
    .innerJoin(associations, eq(associations.id, visits.associationId))
    .leftJoin(visitAlerts, eq(visitAlerts.visitId, visits.id))
    .where(and(
      eq(visits.kind, 'delivery'), eq(visits.status, 'Inside'), isNull(visitAlerts.visitId),
      lt(visits.enteredAt, new Date(now.getTime() - DELIVERY_OVERSTAY_MS)), gte(visits.enteredAt, new Date(now.getTime() - LOOK_BACK_MS)),
    ))
    .limit(50);

  let sent = 0;
  for (const { v, unit, society } of due) {
    // claim it first: only the run that writes the row tells anyone, so two servers (or two ticks) never alert twice
    const [claimed] = await db.insert(visitAlerts).values({ visitId: v.id, associationId: v.associationId, kind: 'overstay' }).onConflictDoNothing().returning({ visitId: visitAlerts.visitId });
    if (!claimed) continue;

    const who = `${v.partner || v.name}${v.deliveryType ? ' (' + v.deliveryType.toLowerCase() + ')' : ''}`;
    const inside = mins(now.getTime() - v.enteredAt!.getTime());
    const where = unit ? `to ${unit}` : 'into the society';
    const told: string[] = [];

    // the managers: in the app, and a text to each property manager's phone
    const managers = await staffOfSociety(db, v.associationId, ['admin']);
    if (managers.length) {
      await notify(db, managers, {
        kind: 'visitors', title: `Delivery not back at the gate: ${who}`,
        body: `Let in ${where} at ${v.gate ?? 'the gate'} ${inside} minutes ago and hasn’t come back out.${v.phone ? ' Phone ' + v.phone + '.' : ''}`,
        // the manager app's home, where the delivery is listed (with a button to call the rider) until it comes back out
        href: '/manage',
      });
      told.push(`manager ×${managers.length}`);
      const vpmPhones = await db.select({ phone: users.phone }).from(staffRoles).innerJoin(users, eq(users.id, staffRoles.userId))
        .where(and(eq(staffRoles.associationId, v.associationId), eq(staffRoles.role, 'vpm'), inArray(staffRoles.userId, managers), isNull(users.deletedAt)));
      for (const p of vpmPhones) {
        if (!p.phone) continue;
        await messenger.send('sms', p.phone, { subject: 'Delivery not back at the gate', body: `${society}: ${who}, let in ${where} ${inside} min ago, hasn't come back out. Please check with security.` })
          .catch(() => undefined);
      }
    }

    // the delivery person: a text, when the gate took a number (their check-in screen hears through visitChanged below)
    if (v.phone) {
      const r = await messenger.send('sms', v.phone, { subject: 'Please return to the gate', body: `${society}: you were let in ${where} ${inside} min ago. Please finish your delivery and come back to ${v.gate ?? 'the gate'} to check out.` })
        .catch(() => null);
      told.push(`delivery person (sms${r ? ' · ' + r.status.toLowerCase() : ' · failed'})`);
    }

    await db.update(visitAlerts).set({ sentTo: told.join(' · ') }).where(eq(visitAlerts.visitId, v.id));
    await audit(db, v.associationId, null, 'System (gate)', `${who} still inside ${inside} min after entering ${where} — alerted ${told.join(', ') || 'nobody (no manager on file)'}`);
    visitChanged(v); // the guard's list and the visitor's own screen re-read and show it as overdue
    sent++;
  }
  return sent;
}

/*
 * A parcel the guard kept at the gate is collected with a code; until then it sits there (QA S-06: an Amazon parcel was
 * "At gate" for two days and nobody was reminded). After four hours the flat is reminded, then once a day; from the
 * second day the society's managers are told as well. Collecting it ("Collected") ends the reminders, and so do five
 * days: by then it is the office's to sort out in person, and a parcel already that old on the day this ships is left alone.
 * One visit_alerts row per parcel (kind "parcel"): its sent_at is the last reminder, and moving it forward is the claim,
 * so two servers never remind twice.
 */
export const PARCEL_FIRST_MS = 4 * 3600_000;
const DAY_MS = 24 * 3600_000;
export const PARCEL_LAST_MS = 5 * DAY_MS;

export async function remindParcels(db: DB, now = new Date()) {
  const due = await db.select({ v: visits, unit: units.code, last: visitAlerts.sentAt, kind: visitAlerts.kind })
    .from(visits)
    .leftJoin(units, eq(units.id, visits.unitId))
    .leftJoin(visitAlerts, eq(visitAlerts.visitId, visits.id))
    .where(and(eq(visits.kind, 'delivery'), eq(visits.status, 'AtGate'), isNotNull(visits.keptAt), lt(visits.keptAt, new Date(now.getTime() - PARCEL_FIRST_MS)), gte(visits.keptAt, new Date(now.getTime() - PARCEL_LAST_MS))))
    .limit(100);

  let sent = 0;
  for (const { v, unit, last, kind } of due) {
    if (kind && kind !== 'parcel') continue; // this visit's one alert row is about something else
    if (last && now.getTime() - last.getTime() < DAY_MS) continue;
    // claim: the first reminder writes the row, each later one moves its time forward — only the run that did it sends
    const [claimed] = last
      ? await db.update(visitAlerts).set({ sentAt: now }).where(and(eq(visitAlerts.visitId, v.id), eq(visitAlerts.kind, 'parcel'), lt(visitAlerts.sentAt, new Date(now.getTime() - DAY_MS)))).returning({ visitId: visitAlerts.visitId })
      : await db.insert(visitAlerts).values({ visitId: v.id, associationId: v.associationId, kind: 'parcel', sentAt: now }).onConflictDoNothing().returning({ visitId: visitAlerts.visitId });
    if (!claimed) continue;

    const days = Math.floor((now.getTime() - v.keptAt!.getTime()) / DAY_MS);
    const since = days >= 1 ? `${days} day${days === 1 ? '' : 's'}` : `${Math.floor((now.getTime() - v.keptAt!.getTime()) / 3600_000)} hours`;
    const what = `${v.partner || v.name}${v.deliveryType ? ' ' + v.deliveryType.toLowerCase() : ''} parcel`;
    const told: string[] = [];
    if (v.unitId) {
      const flat = (await db.select({ userId: unitMembers.userId }).from(unitMembers).where(and(eq(unitMembers.unitId, v.unitId), eq(unitMembers.status, 'active')))).map(m => m.userId);
      if (flat.length) {
        await notify(db, flat, { kind: 'visitors', title: `Your ${what} is still at ${v.gate ?? 'the gate'}`,
          body: `Kept there for ${since}.${v.collectCode ? ` Show code ${v.collectCode} to collect it.` : ''}`, href: '/gate/' + v.id });
        told.push(`flat ×${flat.length}`);
      }
    }
    if (days >= 2) {
      const managers = await staffOfSociety(db, v.associationId, ['admin']);
      if (managers.length) {
        await notify(db, managers, { kind: 'visitors', title: `Parcel uncollected for ${since}: ${unit ?? 'no flat'}`,
          body: `${what} kept at ${v.gate ?? 'the gate'} for ${unit ?? 'a flat'} since ${v.keptAt!.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })}. The flat has been reminded.`, href: '/gate' });
        told.push(`manager ×${managers.length}`);
      }
    }
    await db.update(visitAlerts).set({ sentTo: told.join(' · ') }).where(eq(visitAlerts.visitId, v.id));
    await audit(db, v.associationId, null, 'System (gate)', `${what} for ${unit ?? 'no flat'} at the gate for ${since} — reminded ${told.join(', ') || 'nobody'}`);
    sent++;
  }
  return sent;
}
