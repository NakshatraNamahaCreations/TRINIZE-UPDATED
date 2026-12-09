import { integer, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { associations } from './schema.js';

/*
 * Renewal reminders already sent: one row per society, renewal date and notice (60, 30 or 7 days before).
 * Keyed on the renewal date, so a renewed subscription (a new date) starts its reminders afresh.
 */
export const renewalNotices = pgTable('renewal_notices', {
  associationId: uuid('association_id').notNull().references(() => associations.id, { onDelete: 'cascade' }),
  renewsAt: timestamp('renews_at', { withTimezone: true }).notNull(),
  /** days before the renewal: 60, 30 or 7 — or 0 for the latest one an operator sent by hand */
  threshold: integer('threshold').notNull(),
  sentAt: timestamp('sent_at', { withTimezone: true }).defaultNow().notNull(),
  /** who was told, e.g. "vpm ×1 · owner email" — or "skipped" for a wider notice passed over on the first run */
  sentTo: text('sent_to').notNull().default(''),
}, t => [primaryKey({ columns: [t.associationId, t.renewsAt, t.threshold] })]);
