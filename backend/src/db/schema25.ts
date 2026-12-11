import { integer, pgTable, timestamp, uuid } from 'drizzle-orm/pg-core';
import { issues } from './schema.js';

/*
 * The complaint TAT ladder (lib/tat.ts): L1 property manager → L2 manager → L3 COO, by time since a complaint came in.
 * A table of its own on purpose: every read of `issues` names all its columns, so a new column there would break every
 * complaint screen until the migration runs. Missing, this table only turns the ladder off. No row = still at Level 1,
 * nobody has acted yet.
 *
 *   action_at     when action got underway (a vendor, work started, on a visit, fixed or closed) — the ladder stops there
 *   level         the highest level it reached; 3 = SLA breached
 *   level_at      when it reached that level
 */
export const issueTat = pgTable('issue_tat', {
  issueId: uuid('issue_id').primaryKey().references(() => issues.id, { onDelete: 'cascade' }),
  actionAt: timestamp('action_at', { withTimezone: true }),
  level: integer('level').notNull().default(1),
  levelAt: timestamp('level_at', { withTimezone: true }),
});
