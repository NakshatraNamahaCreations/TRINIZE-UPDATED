import { and, eq, isNull, ne } from 'drizzle-orm';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { DB } from '../db/client.js';
import { refreshTokens, staffSessions } from '../db/schema.js';
import { signAccess } from './auth.js';
import { opaqueToken, sha256 } from './crypto.js';
import { HttpError } from './http.js';

/*
 * Console sign-in sessions (QA S-01). The Society Admin and Operator consoles keep no token in browser storage:
 *
 *   - the session token lives in an HttpOnly, SameSite=Strict cookie that page scripts can't read, sent only to /v1/auth
 *   - the access token (15 minutes) lives in the page's memory; on a reload the console asks /v1/auth/refresh for a new one
 *   - every refresh swaps the cookie's token for a new one (rotation); an old token seen again later means it was copied,
 *     and the session ends
 *   - the server ends a session after 30 minutes without activity, 12 hours after sign-in, on sign-out, and when the
 *     password changes; an access token carries its session id, so an ended session stops working at once
 *   - the two consoles have separate sessions (scope): a Society Admin session never opens the Operator console
 *
 * The resident app's sign-in (refresh_tokens, token in the request body) is not changed by any of this.
 */

/** admin: Society Admin · ops: the Operator console · vpm: the property managers' web portal (signs in with a phone code) */
export type Scope = 'admin' | 'ops' | 'vpm';
export const IDLE_MINUTES = 30;
export const MAX_HOURS = 12;
/** two tabs refreshing at the same moment both send the old token; the second, within this window, is let through */
export const RACE_GRACE_S = 60;
const COOKIE_PATH = '/v1/auth';

export const cookieName = (s: Scope) => `trz_${s}`;
/** the console a request comes from — only these requests use the cookie */
export function consoleOf(req: FastifyRequest): Scope | null {
  const v = req.headers['x-trinize-console'];
  return v === 'admin' || v === 'ops' || v === 'vpm' ? v : null;
}
export function readCookie(req: FastifyRequest, name: string): string | null {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim()) || null;
  }
  return null;
}
/** a session cookie (no Max-Age): it also ends when the browser closes */
export function setSessionCookie(reply: FastifyReply, scope: Scope, token: string, secure: boolean) {
  reply.header('set-cookie', `${cookieName(scope)}=${encodeURIComponent(token)}; Path=${COOKIE_PATH}; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`);
}
export function clearSessionCookie(reply: FastifyReply, scope: Scope, secure: boolean) {
  reply.header('set-cookie', `${cookieName(scope)}=; Path=${COOKIE_PATH}; HttpOnly; SameSite=Strict; Max-Age=0${secure ? '; Secure' : ''}`);
}

const ended = (code: string, message: string) => new HttpError(401, code, message);
const ENDED = 'Your session has ended. Sign in again.';

export async function startStaffSession(db: DB, secret: string, userId: string, scope: Scope) {
  const token = opaqueToken();
  const [row] = await db.insert(staffSessions).values({ userId, scope, tokenHash: sha256(token), expiresAt: new Date(Date.now() + MAX_HOURS * 3600e3) })
    .returning({ id: staffSessions.id });
  return { token, accessToken: await signAccess(secret, userId, { sid: row!.id, scp: scope }), expiresIn: 15 * 60, userId };
}

/**
 * A new access token for the session behind this cookie token, and the token that replaces it.
 * `token: null` means another tab already rotated it a moment ago — its response set the cookie; keep that one.
 */
export async function refreshStaffSession(db: DB, secret: string, token: string, scope: Scope): Promise<{ token: string | null; accessToken: string; expiresIn: number; userId: string }> {
  const hash = sha256(token);
  const now = Date.now();
  const access = (userId: string, sid: string) => signAccess(secret, userId, { sid, scp: scope });
  const [row] = await db.select().from(staffSessions).where(eq(staffSessions.tokenHash, hash));
  if (!row) {
    const [old] = await db.select().from(staffSessions).where(eq(staffSessions.prevHash, hash));
    if (old && !old.revokedAt && old.scope === scope) {
      if (old.rotatedAt && now - old.rotatedAt.getTime() < RACE_GRACE_S * 1000) return { token: null, accessToken: await access(old.userId, old.id), expiresIn: 15 * 60, userId: old.userId };
      // an old token, long after it was replaced: someone has a copy of it
      await endSession(db, old.id, 'reused');
      throw ended('session_reused', 'This sign-in was used somewhere else, so it was ended. Sign in again.');
    }
    throw ended('session_ended', ENDED);
  }
  if (row.scope !== scope || row.revokedAt) throw ended('session_ended', ENDED);
  if (row.expiresAt.getTime() < now) {
    await endSession(db, row.id, 'expired');
    throw ended('session_expired', `You have been signed in for ${MAX_HOURS} hours. Sign in again.`);
  }
  if (now - row.lastUsedAt.getTime() > IDLE_MINUTES * 60_000) {
    await endSession(db, row.id, 'idle');
    throw ended('session_idle', `You were signed out after ${IDLE_MINUTES} minutes without activity. Sign in again.`);
  }
  const next = opaqueToken();
  const swapped = await db.update(staffSessions).set({ tokenHash: sha256(next), prevHash: hash, rotatedAt: new Date(now), lastUsedAt: new Date(now) })
    .where(and(eq(staffSessions.id, row.id), eq(staffSessions.tokenHash, hash))).returning({ id: staffSessions.id });
  // lost the race to another tab's refresh of the same token: use its cookie
  if (!swapped.length) return { token: null, accessToken: await access(row.userId, row.id), expiresIn: 15 * 60, userId: row.userId };
  return { token: next, accessToken: await access(row.userId, row.id), expiresIn: 15 * 60, userId: row.userId };
}

/* ---------- ending sessions ---------- */
/** sessions known to be live a moment ago, so every request doesn't ask the database; cleared whenever one ends */
const liveMemory = new WeakMap<object, Map<string, number>>();
const forgetAll = (db: object) => { liveMemory.get(db)?.clear(); };

async function endSession(db: DB, id: string, why: string) {
  await db.update(staffSessions).set({ revokedAt: new Date(), endedBy: why }).where(and(eq(staffSessions.id, id), isNull(staffSessions.revokedAt)));
  forgetAll(db);
}

/** sign-out: the session behind this cookie token */
export async function endStaffSessionByToken(db: DB, token: string, why = 'signed_out') {
  const ended = await db.update(staffSessions).set({ revokedAt: new Date(), endedBy: why })
    .where(and(eq(staffSessions.tokenHash, sha256(token)), isNull(staffSessions.revokedAt))).returning({ id: staffSessions.id });
  forgetAll(db);
  return ended.length > 0;
}

/**
 * Every sign-in this person has — console sessions and the phone app's — ends, except the one making the change.
 * Used when a password changes or is reset.
 */
export async function endAllSignIns(db: DB, userId: string, why: string, keepSession: string | null = null) {
  await db.update(refreshTokens).set({ revokedAt: new Date() }).where(and(eq(refreshTokens.userId, userId), isNull(refreshTokens.revokedAt)));
  try {
    await db.update(staffSessions).set({ revokedAt: new Date(), endedBy: why })
      .where(and(eq(staffSessions.userId, userId), isNull(staffSessions.revokedAt), ...(keepSession ? [ne(staffSessions.id, keepSession)] : [])));
  } catch { /* before the staff_sessions migration there are none to end */ }
  forgetAll(db);
}

/** is the session behind an access token still on? (a 5-second memory; ending a session clears it) */
export async function sessionLive(db: DB, sid: string) {
  const mem = liveMemory.get(db) ?? liveMemory.set(db, new Map()).get(db)!;
  const at = mem.get(sid);
  if (at && Date.now() - at < 5000) return true;
  try {
    const [s] = await db.select({ revokedAt: staffSessions.revokedAt, expiresAt: staffSessions.expiresAt }).from(staffSessions).where(eq(staffSessions.id, sid));
    const live = !!s && !s.revokedAt && s.expiresAt.getTime() > Date.now();
    if (live) mem.set(sid, Date.now());
    return live;
  } catch {
    return false;
  }
}
