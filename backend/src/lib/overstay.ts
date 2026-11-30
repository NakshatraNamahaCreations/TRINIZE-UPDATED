import { and, eq, gte, inArray, isNull, lt } from 'drizzle-orm';
import type { DB } from '../db/client.js';
import { associations, staffRoles, units, users, visitAlerts, visits } from '../db/schema.js';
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
