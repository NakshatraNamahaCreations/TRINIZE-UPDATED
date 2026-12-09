import { boolean, index, pgTable, text, timestamp, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { associations, units, users } from './schema.js';

/*
 * Residents' cars at the parking gate. The guard types a flat's car number once; after that the car is listed
 * under its flat and the guard only taps IN or OUT. A car is inside while it has a parking_log row with no out_at.
 */

const id = () => uuid('id').primaryKey().defaultRandom();
const at = (name = 'created_at') => timestamp(name, { withTimezone: true }).defaultNow().notNull();
const assoc = () => uuid('association_id').notNull().references(() => associations.id, { onDelete: 'cascade' });

export const vehicles = pgTable('vehicles', {
  id: id(),
  associationId: assoc(),
  unitId: uuid('unit_id').notNull().references(() => units.id, { onDelete: 'cascade' }),
  /** the plate as stored: capitals and digits only, e.g. KA01AB1234 */
  number: text('number').notNull(),
  /** a car the office removed: its history stays, the guard no longer sees it */
  active: boolean('active').notNull().default(true),
  addedBy: uuid('added_by').references(() => users.id, { onDelete: 'set null' }),
  addedByName: text('added_by_name').notNull().default(''),
  createdAt: at(),
}, t => [unique().on(t.associationId, t.number), index().on(t.unitId)]);

export const parkingLog = pgTable('parking_log', {
  id: id(),
  associationId: assoc(),
  vehicleId: uuid('vehicle_id').notNull().references(() => vehicles.id, { onDelete: 'cascade' }),
  /** the flat at the time, kept so the log still reads right if the car is later moved to another flat */
  unitId: uuid('unit_id').references(() => units.id, { onDelete: 'set null' }),
  number: text('number').notNull(),
  gate: text('gate'),
  inAt: at('in_at'),
  inGuardId: uuid('in_guard_id').references(() => users.id, { onDelete: 'set null' }),
  inGuardName: text('in_guard_name').notNull().default(''),
  outAt: timestamp('out_at', { withTimezone: true }),
  outGuardId: uuid('out_guard_id').references(() => users.id, { onDelete: 'set null' }),
  outGuardName: text('out_guard_name'),
}, t => [
  index().on(t.associationId, t.inAt), index().on(t.unitId, t.inAt),
  // at most one open stay per car: a double tap or two guards at once cannot check the same car in twice
  uniqueIndex('parking_log_one_open').on(t.vehicleId).where(sql`${t.outAt} is null`),
]);
