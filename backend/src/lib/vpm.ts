import { and, asc, eq, inArray, isNull, ne } from 'drizzle-orm';
import type { DB } from '../db/client.js';
import { associations, primaryVpms as chosenVpms, staffRoles, users, vpmManagers } from '../db/schema.js';
import { conflict } from './http.js';

type Reader = Pick<DB, 'select'>;

/**
 * The property manager residents see for each society: the one the operator marked primary, while they are
 * still assigned there; otherwise the longest-standing manager (first account created). Societies with no
 * manager are left out.
 */
export async function primaryVpms(db: Reader, associationIds?: string[]): Promise<Map<string, string>> {
  const links = await db.select({ aid: staffRoles.associationId, userId: users.id }).from(staffRoles)
    .innerJoin(users, eq(users.id, staffRoles.userId))
    .where(and(eq(staffRoles.role, 'vpm'), isNull(users.deletedAt), associationIds ? inArray(staffRoles.associationId, associationIds) : undefined))
    .orderBy(asc(users.createdAt), asc(users.id));
  const aids = [...new Set(links.map(l => l.aid).filter((x): x is string => !!x))];
  // who the operator picked; before the migration has run there is no such table, and nobody has been picked
  let chosen: { id: string; primary: string }[] = [];
  try { chosen = aids.length ? await db.select({ id: chosenVpms.associationId, primary: chosenVpms.userId }).from(chosenVpms).where(inArray(chosenVpms.associationId, aids)) : []; } catch { chosen = []; }
  const out = new Map<string, string>();
  for (const aid of aids) {
    const here = links.filter(l => l.aid === aid).map(l => l.userId);
    const pick = chosen.find(c => c.id === aid)?.primary;
    out.set(aid, pick && here.includes(pick) ? pick : here[0]!);
  }
  return out;
}

/** every property manager assigned to a society — who approves its residents' new discussion posts */
export async function managersOf(db: Reader, associationId: string): Promise<string[]> {
  const rows = await db.select({ userId: users.id }).from(staffRoles).innerJoin(users, eq(users.id, staffRoles.userId))
    .where(and(eq(staffRoles.role, 'vpm'), eq(staffRoles.associationId, associationId), isNull(users.deletedAt)));
  return [...new Set(rows.map(r => r.userId))];
}

type Tx = Pick<DB, 'select' | 'delete'>;
/**
 * One society, one property manager. Giving `want` to `userId` moves each of those societies from whoever looked
 * after it before; their access there ends. Refused when a manager would be left with no society at all, since a
 * manager exists only through the societies they run: give them another first, or remove them.
 */
export async function takeSocieties(tx: Tx, userId: string, want: string[]): Promise<{ society: string; from: string }[]> {
  if (!want.length) return [];
  const others = await tx.select({ userId: staffRoles.userId, aid: staffRoles.associationId, name: users.name, society: associations.name })
    .from(staffRoles).innerJoin(users, eq(users.id, staffRoles.userId)).innerJoin(associations, eq(associations.id, staffRoles.associationId))
    .where(and(eq(staffRoles.role, 'vpm'), ne(staffRoles.userId, userId), isNull(users.deletedAt)));
  const moving = others.filter(o => o.aid && want.includes(o.aid));
  for (const who of new Set(moving.map(m => m.userId))) {
    if (others.some(o => o.userId === who && o.aid && !want.includes(o.aid))) continue;
    const theirs = moving.filter(m => m.userId === who), name = theirs[0]!.name;
    throw conflict('last_society', `${theirs.map(t => t.society).join(' and ')} ${theirs.length === 1 ? 'is the only society' : 'are the only societies'} ${name} looks after. Give ${name} another society first, or remove ${name}.`);
  }
  await tx.delete(staffRoles).where(and(eq(staffRoles.role, 'vpm'), ne(staffRoles.userId, userId), inArray(staffRoles.associationId, want)));
  // residents now see the one manager left there
  try { await tx.delete(chosenVpms).where(and(inArray(chosenVpms.associationId, want), ne(chosenVpms.userId, userId))); } catch { /* not migrated yet */ }
  return moving.map(m => ({ society: m.society, from: m.name }));
}

/* ---------- who a property manager reports to (db/schema26.ts) ---------- */
/** how many property managers one Trinize manager looks after, at most */
export const TEAM_MAX = 3;
/** how many societies one property manager looks after, at most */
export const SOCIETIES_MAX = 4;
/** refuses a property manager more societies than one person can look after */
export function withinSocietyLimit(name: string, count: number) {
  if (count > SOCIETIES_MAX) throw conflict('too_many_societies', `${name} would look after ${count} societies. One property manager can have ${SOCIETIES_MAX} at most. Give the others to another property manager.`);
}
type Boss = { id: string; name: string; email: string | null };

/** each property manager's manager, when one is named and is still on the Trinize team; {} before the migration */
export async function vpmManagersOf(db: Reader, vpmIds?: string[]): Promise<Map<string, Boss>> {
  if (vpmIds && !vpmIds.length) return new Map();
  try {
    const rows = await db.select({ vpmId: vpmManagers.vpmId, id: users.id, name: users.name, email: users.email }).from(vpmManagers)
      .innerJoin(users, eq(users.id, vpmManagers.managerId))
      .innerJoin(staffRoles, and(eq(staffRoles.userId, users.id), eq(staffRoles.role, 'operator')))
      .where(and(isNull(users.deletedAt), vpmIds ? inArray(vpmManagers.vpmId, vpmIds) : undefined));
    return new Map(rows.map(r => [r.vpmId, { id: r.id, name: r.name, email: r.email }]));
  } catch { return new Map(); /* not migrated yet */ }
}
/** the manager of the property manager who runs this society, or null (no property manager, or nobody named above them) */
export async function societyBoss(db: Reader, associationId: string): Promise<Boss | null> {
  const vpm = (await primaryVpms(db, [associationId])).get(associationId);
  return vpm ? (await vpmManagersOf(db, [vpm])).get(vpm) ?? null : null;
}
