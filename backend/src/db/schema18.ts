import { index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { users } from './schema.js';

/*
 * Sign-in sessions of the two web consoles (QA S-01). The browser holds only an HttpOnly cookie with a random
 * token; this table holds its hash, so a session can be ended from the server at any time — on sign-out, after
 * 30 minutes without activity, 12 hours after sign-in, or when the password changes.
 *
 * Kept apart from `refresh_tokens` (the resident app's sessions), so nothing the phone app does reads this table.
 *
 *   scope       'admin' = the Society Admin console, 'ops' = the Operator console; a session of one never opens the other
 *   token_hash  sha256 of the cookie's current token; it changes on every refresh (rotation)
 *   prev_hash   the token it replaced: seen again shortly after, it's another tab racing the refresh; seen later, it was copied
 */
export const staffSessions = pgTable('staff_sessions', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  scope: text('scope').$type<'admin' | 'ops' | 'vpm'>().notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  prevHash: text('prev_hash'),
  rotatedAt: timestamp('rotated_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  lastUsedAt: timestamp('last_used_at', { withTimezone: true }).defaultNow().notNull(),
  /** the hard end: sign in again after this, however active */
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  /** why it ended: signed_out, idle, password_changed, reused, revoked */
  endedBy: text('ended_by'),
}, t => [index().on(t.userId), index().on(t.prevHash)]);
