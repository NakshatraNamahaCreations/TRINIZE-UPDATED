import { index, integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { associations, users } from './schema.js';

/*
 * The operator portal's second round: a society's papers, the society contact's say on big account
 * changes, and the sales pipeline that ends in an onboarding.
 */

const id = () => uuid('id').primaryKey().defaultRandom();
const at = (name = 'created_at') => timestamp(name, { withTimezone: true }).defaultNow().notNull();
const when = (name: string) => timestamp(name, { withTimezone: true });

/** papers kept against a society: its agreement with Trinize, registration, KYC and the like */
export const associationDocuments = pgTable('association_documents', {
  id: id(),
  associationId: uuid('association_id').notNull().references(() => associations.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull(), // Agreement, Registration, KYC, Bank proof, Other
  name: text('name').notNull(),
  url: text('url').notNull(),
  bytes: integer('bytes').notNull().default(0),
  /** an agreement's end date, if it has one */
  validUntil: when('valid_until'),
  uploadedBy: text('uploaded_by').notNull(),
  uploadedById: uuid('uploaded_by_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: at(),
}, t => [index().on(t.associationId)]);

/**
 * Onboard, renew, convert, reactivate and remove wait for the society's contact to agree by email.
 * The link carries a random token; only its hash is kept. Held for 72 hours, then it lapses.
 */
export const accountConfirmations = pgTable('account_confirmations', {
  id: id(),
  action: text('action').$type<'onboard' | 'renew' | 'convert' | 'reactivate' | 'remove'>().notNull(),
  /** null for an onboarding (the society does not exist yet), and once a removal has gone through */
  associationId: uuid('association_id').references(() => associations.id, { onDelete: 'set null' }),
  society: text('society').notNull(),
  /** what is applied on confirmation — never a password, only its hash */
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
  /** the change in words, as the email and the portal show it */
  summary: jsonb('summary').$type<string[]>().notNull(),
  email: text('email').notNull(),
  contactName: text('contact_name').notNull().default(''),
  tokenHash: text('token_hash').notNull().unique(),
  status: text('status').$type<'Awaiting' | 'Confirmed' | 'Declined' | 'Cancelled' | 'Failed'>().notNull().default('Awaiting'),
  requestedBy: text('requested_by').notNull(),
  requestedById: uuid('requested_by_id').references(() => users.id, { onDelete: 'set null' }),
  /** how the email went: Sent, Failed, Skipped */
  delivery: text('delivery').notNull().default(''),
  createdAt: at(),
  expiresAt: when('expires_at').notNull(),
  decidedAt: when('decided_at'),
  /** what happened when it was decided, or why it could not be applied */
  outcome: text('outcome').notNull().default(''),
}, t => [index().on(t.status), index().on(t.associationId)]);

/** a society the sales team is working towards onboarding, through the SOP's stages */
export const leads = pgTable('leads', {
  id: id(),
  society: text('society').notNull(),
  city: text('city').notNull().default(''),
  kind: text('kind').notNull().default('Apartment'),
  plots: integer('plots').notNull().default(0),
  contactName: text('contact_name').notNull().default(''),
  contactRole: text('contact_role').notNull().default(''),
  contactPhone: text('contact_phone').notNull().default(''),
  contactEmail: text('contact_email').notNull().default(''),
  source: text('source').notNull().default(''),
  plan: text('plan').notNull().default('Professional'),
  /** expected annual value, ₹ */
  value: integer('value').notNull().default(0),
  /** approach · status · followup · invoice · welcome · vpm · onboarding · won · lost */
  stage: text('stage').notNull().default('approach'),
  /** how the conversation stands: Hot, Warm, Cold */
  temperature: text('temperature').notNull().default('Warm'),
  nextFollowUpAt: when('next_follow_up_at'),
  ownerId: uuid('owner_id').references(() => users.id, { onDelete: 'set null' }),
  vpmId: uuid('vpm_id').references(() => users.id, { onDelete: 'set null' }),
  /** the proforma invoice: the society does not exist yet, so it lives here rather than in invoices */
  invoiceRef: text('invoice_ref'),
  invoiceAmount: integer('invoice_amount'),
  invoicedAt: when('invoiced_at'),
  paidAt: when('paid_at'),
  welcomeKitAt: when('welcome_kit_at'),
  associationId: uuid('association_id').references(() => associations.id, { onDelete: 'set null' }),
  lostReason: text('lost_reason').notNull().default(''),
  notes: text('notes').notNull().default(''),
  createdAt: at(),
  updatedAt: at('updated_at'),
}, t => [index().on(t.stage)]);

/** the lead's history: every follow-up, note and stage move */
export const leadEvents = pgTable('lead_events', {
  id: id(),
  leadId: uuid('lead_id').notNull().references(() => leads.id, { onDelete: 'cascade' }),
  kind: text('kind').$type<'note' | 'followup' | 'stage'>().notNull(),
  text: text('text').notNull(),
  by: text('by').notNull(),
  createdAt: at(),
}, t => [index().on(t.leadId)]);
