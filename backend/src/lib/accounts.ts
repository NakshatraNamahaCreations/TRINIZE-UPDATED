import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { DB } from '../db/client.js';
import {
  associationDocuments, associations, contacts, knowledgeDocs, leadEvents, leads, opsActivity, refreshTokens, staffRoles, subscriptions, users,
} from '../db/schema.js';
import { defaultContacts } from '../routes/directory.js';
import { factDocs, FACTS, type FactKey } from './facts.js';
import { conflict, notFound } from './http.js';
import { forgetPlans } from './plans.js';

/*
 * What happens to a society's account — onboarding it, changing its subscription, removing it — written once,
 * so the portal's request and the society contact's email confirmation (lib/confirm.ts) do exactly the same thing.
 */

type Tx = Parameters<Parameters<DB['transaction']>[0]>[0];
type Db = DB | Tx;

export const DOC_KINDS = ['Agreement', 'Registration', 'KYC', 'Bank proof', 'Other'] as const;
export const Doc = z.object({
  kind: z.enum(DOC_KINDS), name: z.string().trim().min(1).max(120), url: z.url().max(500), bytes: z.number().int().min(0).max(50_000_000).default(0),
  validUntil: z.iso.datetime({ offset: true }).optional(),
});

export const OnboardBody = z.object({
  name: z.string().trim().min(3).max(80), short: z.string().trim().min(2).max(40).optional(), city: z.string().trim().min(2).max(60),
  kind: z.enum(['Apartment', 'Villa', 'Plotted', 'Mixed']).default('Apartment'), plan: z.enum(['Starter', 'Professional', 'Enterprise']),
  billing: z.enum(['monthly', 'yearly']).default('yearly'), state: z.enum(['Active', 'Trial', 'Pending']).default('Trial'),
  annualAmount: z.number().int().min(0), renewsAt: z.iso.datetime({ offset: true }), plots: z.number().int().min(1).max(100000),
  registration: z.string().trim().max(60).default(''), address: z.string().trim().max(200).default(''),
  admin: z.object({ name: z.string().trim().min(2).max(80), role: z.string().trim().max(40).default('Secretary'), phone: z.string().trim().max(20).default(''), email: z.email() }),
  /** set to give that person a login to the society console */
  adminPassword: z.string().min(8).max(100).optional(),
  /** timings and rules noted while onboarding — the assistant answers residents from these from day one */
  facts: z.object(Object.fromEntries(FACTS.map(f => [f.key, z.string().trim().max(f.key === 'other' ? 2000 : 300).optional()])) as Record<FactKey, z.ZodOptional<z.ZodString>>).default({}),
  /** the property manager to assign from day one (the form suggests one from the same city) */
  vpmId: z.uuid().optional(),
  /** where the society is, if known now — its admin can set it later in the console */
  lat: z.number().min(-90).max(90).optional(), lng: z.number().min(-180).max(180).optional(),
  /** the agreement and other papers, already uploaded (/v1/uploads) */
  documents: z.array(Doc).max(10).default([]),
  /** the sales lead this onboarding closes */
  leadId: z.uuid().optional(),
});
/** what is held until the contact confirms: the password only as its hash */
export type Onboard = Omit<z.infer<typeof OnboardBody>, 'adminPassword'> & { adminPasswordHash?: string };

/** the checks an onboarding must pass — when asked, and again when the contact confirms */
export async function checkOnboard(tx: Db, b: Onboard) {
  const email = b.admin.email.toLowerCase();
  const [dup] = await tx.select({ id: associations.id }).from(associations).where(sql`lower(${associations.name}) = ${b.name.toLowerCase()}`);
  if (dup) throw conflict('name_taken', 'There is already an association with that name.');
  if (b.adminPasswordHash) {
    const [taken] = await tx.select({ id: users.id }).from(users).where(eq(users.email, email));
    if (taken) throw conflict('email_taken', 'That email already has a login. Use a different one for this admin.');
  }
  const vpm = b.vpmId ? (await tx.select({ name: users.name }).from(staffRoles).innerJoin(users, eq(users.id, staffRoles.userId))
    .where(and(eq(staffRoles.userId, b.vpmId), eq(staffRoles.role, 'vpm'))).limit(1))[0] : undefined;
  if (b.vpmId && !vpm) throw notFound('That property manager');
  if (b.leadId) {
    const [l] = await tx.select({ id: leads.id }).from(leads).where(eq(leads.id, b.leadId));
    if (!l) throw notFound('That lead');
  }
  return { vpm };
}

/** Onboard a society: the association, its subscription, its papers and (optionally) the first console login. Answers its id. */
export async function onboardSociety(db: DB, b: Onboard, by: { name: string; userId: string | null }) {
  return db.transaction(async tx => {
    const { vpm } = await checkOnboard(tx, b);
    const email = b.admin.email.toLowerCase();
    const located = b.lat !== undefined && b.lng !== undefined;
    const [a] = await tx.insert(associations).values({ name: b.name, short: b.short ?? b.name.split(' ').slice(0, 2).join(' '), city: b.city, ...(located ? { lat: b.lat, lng: b.lng } : {}) }).returning();
    // whoever asked for it looks after it, until someone else is named — if they are still on the team
    const [owner] = by.userId ? await tx.select({ id: staffRoles.userId }).from(staffRoles).where(and(eq(staffRoles.userId, by.userId), eq(staffRoles.role, 'operator'))).limit(1) : [];
    await tx.insert(subscriptions).values({
      associationId: a!.id, kind: b.kind, plan: b.plan, billing: b.billing, state: b.state, annualAmount: b.annualAmount, renewsAt: new Date(b.renewsAt), plots: b.plots, owners: 0,
      adminName: b.admin.name, adminRole: b.admin.role, adminPhone: b.admin.phone, adminEmail: email, registration: b.registration, address: b.address,
      ownerId: owner?.id ?? null,
    });
    if (b.vpmId) await tx.insert(staffRoles).values({ userId: b.vpmId, associationId: a!.id, role: 'vpm', title: 'Property Manager' });
    if (b.adminPasswordHash) {
      const [u] = await tx.insert(users).values({ name: b.admin.name, email, passwordHash: b.adminPasswordHash }).returning();
      await tx.insert(staffRoles).values({ userId: u!.id, associationId: a!.id, role: 'admin', title: b.admin.role });
    }
    await tx.insert(contacts).values(defaultContacts(a!.id));
    const docs = factDocs(a!.id, b.facts);
    if (docs.length) await tx.insert(knowledgeDocs).values(docs);
    if (b.documents.length) {
      await tx.insert(associationDocuments).values(b.documents.map(d => ({ associationId: a!.id, kind: d.kind, name: d.name, url: d.url, bytes: d.bytes, validUntil: d.validUntil ? new Date(d.validUntil) : null, uploadedBy: by.name, uploadedById: by.userId })));
    }
    if (b.leadId) {
      await tx.update(leads).set({ stage: 'won', associationId: a!.id, updatedAt: new Date() }).where(eq(leads.id, b.leadId));
      await tx.insert(leadEvents).values({ leadId: b.leadId, kind: 'stage', text: `Onboarded as ${b.name}`, by: by.name });
    }
    await tx.insert(opsActivity).values({ who: by.name, what: `onboarded ${b.name} · ${b.plots} plots · ${b.plan}${b.state === 'Trial' ? ' trial' : ''}${vpm ? ` · property manager ${vpm.name}` : ''}${b.documents.length ? ` · ${b.documents.length} document${b.documents.length === 1 ? '' : 's'}` : ''}` });
    return a!.id;
  });
}

/* ---------- the subscription ---------- */
export const SubscriptionPatch = z.object({
  plan: z.enum(['Starter', 'Professional', 'Enterprise']), state: z.enum(['Active', 'Trial', 'Pending', 'Suspended']), billing: z.enum(['monthly', 'yearly']), annualAmount: z.number().int().min(0),
  renewsAt: z.iso.datetime({ offset: true }), /** why — kept in the activity log */ note: z.string().trim().max(300),
  /** the Trinize team member who looks after the account; null: nobody */ ownerId: z.uuid().nullable(),
}).partial();
export type SubPatch = z.infer<typeof SubscriptionPatch>;

const day = (d: Date) => d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
const nameOfOperator = async (db: Db, uid: string | null) => !uid ? 'nobody' : (await db.select({ name: users.name }).from(staffRoles).innerJoin(users, eq(users.id, staffRoles.userId))
  .where(and(eq(staffRoles.userId, uid), eq(staffRoles.role, 'operator'))).limit(1))[0]?.name;

/** which of the account's big moves a change is — these wait for the society contact's email confirmation */
export function lifecycleOf(was: { state: string; renewsAt: Date }, p: SubPatch): 'reactivate' | 'convert' | 'renew' | null {
  if (was.state === 'Suspended' && p.state && p.state !== 'Suspended') return 'reactivate';
  if (was.state === 'Trial' && p.state === 'Active') return 'convert';
  if (p.renewsAt && day(new Date(p.renewsAt)) !== day(was.renewsAt) && new Date(p.renewsAt) > was.renewsAt) return 'renew';
  return null;
}

/** check a change and say it in words ("plan Starter → Professional"), without applying it */
export async function describeSubscription(db: Db, id: string, p: SubPatch) {
  const { note: _note, ...b } = p;
  const [was] = await db.select().from(subscriptions).where(eq(subscriptions.associationId, id));
  if (!was) throw notFound('Association');
  if (!Object.keys(b).length) throw conflict('nothing_to_change', 'Nothing was changed.');
  const newOwner = b.ownerId !== undefined ? await nameOfOperator(db, b.ownerId) : undefined;
  if (b.ownerId && !newOwner) throw notFound('That team member');
  const rupees = (n: number) => '₹' + n.toLocaleString('en-IN');
  const moved = [
    b.plan && b.plan !== was.plan ? `plan ${was.plan} → ${b.plan}` : '', b.state && b.state !== was.state ? `${was.state} → ${b.state}` : '',
    b.annualAmount !== undefined && b.annualAmount !== was.annualAmount ? `annual value ${rupees(was.annualAmount)} → ${rupees(b.annualAmount)}` : '',
    b.renewsAt && day(new Date(b.renewsAt)) !== day(was.renewsAt) ? `${(b.state ?? was.state) === 'Trial' ? 'trial ends' : 'renewal'} ${day(was.renewsAt)} → ${day(new Date(b.renewsAt))}` : '', b.billing && b.billing !== was.billing ? `billing ${was.billing} → ${b.billing}` : '',
    b.ownerId !== undefined && b.ownerId !== was.ownerId ? `account owner ${(await nameOfOperator(db, was.ownerId)) ?? 'a former team member'} → ${newOwner}` : '',
  ].filter(Boolean);
  return { was, moved };
}

export async function applySubscription(db: DB, id: string, p: SubPatch, by: string, via = '') {
  const { note, ...b } = p;
  const { moved } = await describeSubscription(db, id, p);
  const [s] = await db.update(subscriptions).set({ ...b, renewsAt: b.renewsAt ? new Date(b.renewsAt) : undefined }).where(eq(subscriptions.associationId, id)).returning();
  const [a] = await db.select({ name: associations.name }).from(associations).where(eq(associations.id, id));
  forgetPlans(db, id);
  await db.insert(opsActivity).values({ who: by, what: `updated the subscription · ${a?.name} · ${moved.join(', ') || 'no change'}${note ? ` · “${note}”` : ''}${via}` });
  return s!;
}

/* ---------- removal ---------- */
/** Remove a society and everything recorded under it. Logins that only ever served it are closed. */
export async function removeSociety(db: DB, id: string, by: string, via = '') {
  const [a] = await db.select().from(associations).where(eq(associations.id, id));
  if (!a) throw notFound('Association');
  await db.transaction(async tx => {
    const staff = (await tx.select({ userId: staffRoles.userId }).from(staffRoles).where(eq(staffRoles.associationId, id))).map(s => s.userId);
    await tx.delete(associations).where(eq(associations.id, id));
    // someone whose only job was this society's console has nothing left to sign in to
    if (staff.length) {
      const still = new Set((await tx.select({ userId: staffRoles.userId }).from(staffRoles).where(inArray(staffRoles.userId, staff))).map(s => s.userId));
      const gone = staff.filter(u => !still.has(u));
      if (gone.length) await tx.update(refreshTokens).set({ revokedAt: new Date() }).where(and(inArray(refreshTokens.userId, gone), isNull(refreshTokens.revokedAt)));
    }
    await tx.insert(opsActivity).values({ who: by, what: `removed ${a.name} and all of its records${via}` });
  });
  forgetPlans(db, id);
  return a;
}
