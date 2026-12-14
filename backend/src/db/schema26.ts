import { pgTable, timestamp, uuid } from 'drizzle-orm/pg-core';
import { users } from './schema.js';

/*
 * Who each property manager reports to: a Trinize team member (an operator) who looks after up to TEAM_MAX of them.
 * Their visit reports and the complaints that climb to Level 2 on the TAT ladder go to this manager; with nobody named,
 * the Level 2 people on the Complaints TAT page get them, as before. A table of its own, so that before the migration
 * runs the link is simply off.
 */
export const vpmManagers = pgTable('vpm_managers', {
  vpmId: uuid('vpm_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  managerId: uuid('manager_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
