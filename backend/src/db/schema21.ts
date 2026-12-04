import { index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { users } from './schema.js';

/*
 * The phones a person is signed in on, as Expo push tokens — where a notification is pushed to, beside the in-app list
 * (QA A-02: "no push arrived"). One row per phone; signing in on it again moves the token to whoever signed in, and
 * signing out removes it. A token Expo reports as no longer registered is deleted on the next send.
 *
 * Its own table: nothing that reads `users` should change shape for this, and a server whose database hasn't been
 * migrated yet simply has no phones to push to (lib/push.ts treats a missing table as "nobody to tell").
 */
export const pushTokens = pgTable('push_tokens', {
  token: text('token').primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  platform: text('platform').$type<'android' | 'ios'>().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  seenAt: timestamp('seen_at', { withTimezone: true }).defaultNow().notNull(),
}, t => [index().on(t.userId)]);
