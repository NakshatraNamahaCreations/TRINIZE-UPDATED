import { date, index, integer, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { associations, users } from './schema.js';

/* Community hub additions: which tones residents rewrite in, each person's daily AI allowance, the society's
   ready-made moderation messages, and residents' ratings of the assistant's answers. */

const id = () => uuid('id').primaryKey().defaultRandom();
const at = (name = 'created_at') => timestamp(name, { withTimezone: true }).defaultNow().notNull();

/** one row each time a resident asks for a rewrite in a tone — the Community hub's "message tone usage" */
export const toneUses = pgTable('tone_uses', {
  id: id(),
  associationId: uuid('association_id').notNull().references(() => associations.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
  tone: text('tone').notNull(),
  createdAt: at(),
}, t => [index().on(t.associationId, t.createdAt)]);

/** how many AI uses a person has had today (India day), per kind — so the daily cap survives a server restart */
export const aiAllowance = pgTable('ai_allowance', {
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  bucket: text('bucket').notNull(), // chat | rewrite | staff
  day: date('day').notNull(),
  count: integer('count').notNull().default(0),
}, t => [primaryKey({ columns: [t.userId, t.bucket, t.day] }), index().on(t.day)]);

export type TemplateAction = 'Allowed' | 'Warned author' | 'Rewrite suggested' | 'Hidden';
/** ready-made messages a moderator can send the author with a decision ("suggestion templates") */
export const moderationTemplates = pgTable('moderation_templates', {
  id: id(),
  associationId: uuid('association_id').notNull().references(() => associations.id, { onDelete: 'cascade' }),
  action: text('action').$type<TemplateAction>().notNull(),
  title: text('title').notNull(),
  body: text('body').notNull(),
  position: integer('position').notNull().default(0),
  createdAt: at(),
}, t => [index().on(t.associationId, t.action)]);

/** a resident's 👍/👎 on one of the assistant's answers — shown to the office without the resident's name */
export const answerFeedback = pgTable('answer_feedback', {
  id: id(),
  associationId: uuid('association_id').notNull().references(() => associations.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
  question: text('question').notNull(),
  answer: text('answer').notNull(),
  source: text('source'),
  rating: text('rating').$type<'up' | 'down'>().notNull(),
  createdAt: at(),
}, t => [index().on(t.associationId, t.createdAt)]);
