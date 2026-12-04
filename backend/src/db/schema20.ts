import { index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { associations } from './schema.js';
import { visits } from './schema5.js';

/*
 * Alerts the gate has raised about one visit — today only "overstay": a delivery let in that has not come back
 * out within five minutes. One row per visit and kind, written before anyone is told, so each alert goes out once
 * however many times the check runs (and on however many servers).
 *
 * Kept apart from `visits`: every gate screen reads the whole visits row, and a new column there would break
 * them all on a server whose database has not been migrated yet.
 */
export const visitAlerts = pgTable('visit_alerts', {
  visitId: uuid('visit_id').primaryKey().references(() => visits.id, { onDelete: 'cascade' }),
  associationId: uuid('association_id').notNull().references(() => associations.id, { onDelete: 'cascade' }),
  kind: text('kind').$type<'overstay' | 'parcel'>().notNull(),
  /** who was told, for the record: "manager ×2 · delivery person (sms)" */
  sentTo: text('sent_to').notNull().default(''),
  sentAt: timestamp('sent_at', { withTimezone: true }).defaultNow().notNull(),
}, t => [index().on(t.associationId, t.sentAt)]);
