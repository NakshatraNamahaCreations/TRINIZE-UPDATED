import { and, eq, isNull } from 'drizzle-orm';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { DB } from '../db/client.js';
import { staffRoles, users } from '../db/schema.js';
import { userIdFrom } from './auth.js';

/*
 * Roles and modules for the Trinize team (the operator portal).
 * An operator whose staff_roles.permissions is null is a super admin: everything. Anyone else holds a list of
 * the portal's sections, and every other section's actions answer "not part of your role". Reading the
 * dashboard is open to the whole team; changing anything, and the AI usage and pipeline pages, are not (the team list itself is readable by all; only changing it needs the team module).
 * (Operators' permissions are never read by the society console: lib/access.ts treats an operator as unlimited there.)
 */

export const OPS_SECTIONS = [
  { key: 'renewals', name: 'Renewals & risk' },
  { key: 'collections', name: 'Collections' },
  { key: 'accounts', name: 'Associations, onboarding & documents' },
  { key: 'subscriptions', name: 'Subscriptions' },
  { key: 'issues', name: 'Support issues & escalation' },
  { key: 'managers', name: 'Property managers' },
  { key: 'plans', name: 'Modules & plans' },
  { key: 'pipeline', name: 'Sales pipeline' },
  { key: 'team', name: 'Team & roles' },
  { key: 'aiusage', name: 'AI usage' },
] as const;
export type OpsSection = (typeof OPS_SECTIONS)[number]['key'];
export const OPS_SECTION_KEYS = OPS_SECTIONS.map(s => s.key) as [OpsSection, ...OpsSection[]];

/** ready-made roles the Team page offers; anything else is shown as "Custom" */
export const OPS_ROLES: { name: string; sections: OpsSection[] | null; about: string }[] = [
  { name: 'Super admin', sections: null, about: 'Everything, including the team and their roles.' },
  { name: 'Account manager', sections: ['renewals', 'accounts', 'subscriptions', 'collections'], about: 'Looks after societies: renewals, subscriptions, documents and dues.' },
  { name: 'Finance', sections: ['collections', 'subscriptions', 'renewals'], about: 'Invoices, payments and renewals.' },
  { name: 'Support lead', sections: ['issues', 'managers'], about: 'Support tickets, the escalation matrix and property managers.' },
  { name: 'Sales (BD)', sections: ['pipeline', 'accounts'], about: 'The sales pipeline, from first approach to onboarding.' },
];
export const roleName = (sections: string[] | null) => {
  if (sections === null) return 'Super admin';
  const same = (a: readonly string[]) => a.length === sections.length && a.every(k => sections.includes(k));
  return OPS_ROLES.find(r => r.sections && same(r.sections))?.name ?? 'Custom';
};

/** the routes under /v1/ops/ and the section each belongs to. Reads (GET) are open unless `reads` says otherwise. First match wins. */
const ROUTES: [RegExp, OpsSection[], { reads?: boolean }?][] = [
  [/^(operators|team)\b/, ['team']], // reading the list is open: it is the team directory every owner picker uses
  [/^(ai-usage|ai-budgets|ai-person-limits)\b/, ['aiusage'], { reads: true }],
  [/^leads\b/, ['pipeline'], { reads: true }],
  [/^associations\/[^/]+\/subscription\b/, ['subscriptions']],
  [/^associations\/[^/]+\/renewal-notice\b/, ['renewals', 'accounts']],
  [/^associations\/[^/]+\/documents\b/, ['accounts']],
  [/^documents\b/, ['accounts']],
  [/^confirmations\b/, ['accounts', 'subscriptions']],
  [/^associations\b/, ['accounts']],
  [/^invoices\b/, ['collections']],
  [/^(tickets|escalation)\b/, ['issues']],
  [/^vpms\b/, ['managers']],
  [/^plans\b/, ['plans']],
];
/** open to the whole team: the dashboard's reads, the assistant, "who am I" */
const OPEN = /^(bootstrap|summary|activity|facts|modules|me|assistant|copilot)\b/;

const memory = new WeakMap<object, Map<string, { at: number; sections: string[] | null | undefined }>>();
const mem = (db: object) => memory.get(db) ?? memory.set(db, new Map()).get(db)!;
export const forgetOpsAccess = (db: object) => mem(db).clear();

/** an operator's sections: null for everything, undefined when they are not an operator at all */
export async function opsSectionsOf(db: Pick<DB, 'select'>, userId: string): Promise<OpsSection[] | null | undefined> {
  const hit = mem(db).get(userId);
  if (hit && Date.now() - hit.at < 10_000) return hit.sections as OpsSection[] | null | undefined;
  const [row] = await db.select({ permissions: staffRoles.permissions }).from(staffRoles).innerJoin(users, eq(users.id, staffRoles.userId))
    .where(and(eq(staffRoles.userId, userId), eq(staffRoles.role, 'operator'), isNull(users.deletedAt))).limit(1);
  const sections = !row ? undefined : row.permissions === null ? null : row.permissions.filter((k): k is OpsSection => (OPS_SECTION_KEYS as string[]).includes(k));
  mem(db).set(userId, { at: Date.now(), sections });
  return sections;
}

const OPS = /^\/v1\/ops\/([^?]*)/;
/** Runs before every operator-portal route. Only takes access away; each route still checks that the caller is an operator. */
export const opsGuard = (db: Pick<DB, 'select'>, secret: string) => async (req: FastifyRequest, reply: FastifyReply) => {
  const m = OPS.exec(req.url);
  if (!m || !req.headers.authorization) return;
  const rest = m[1]!;
  if (OPEN.test(rest)) return;
  const rule = ROUTES.find(([re]) => re.test(rest));
  if (req.method === 'GET' && !rule?.[2]?.reads) return;
  let userId: string;
  try { userId = await userIdFrom(req, secret); } catch { return; } // the route answers 401
  const mine = await opsSectionsOf(db, userId);
  if (mine === null || mine === undefined) return; // a super admin, or not an operator (the route answers 403)
  const needs = rule?.[1];
  if (!needs?.some(k => mine.includes(k))) {
    const name = needs ? OPS_SECTIONS.find(s => s.key === needs[0])!.name : 'This part of the portal';
    return reply.status(403).send({ error: { code: 'no_access', message: `${name} isn’t part of your role. Ask a super admin to add it on the Team page.`, section: needs?.[0] ?? null } });
  }
};
