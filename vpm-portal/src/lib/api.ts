/**
 * Client for the Trinize API (backend/). Set VITE_API_URL, e.g. in vpm-portal/.env.local:
 *   VITE_API_URL=http://localhost:4000
 * The portal has no demo data: without it, the sign-in page says the API is not set.
 *
 * Signing in (QA S-01): nothing is kept in browser storage.
 *   - /v1/auth/* goes to this console's own address (Netlify forwards it to the API — public/_redirects; in development
 *     the Vite proxy does), so the session can be an HttpOnly cookie the page itself can never read
 *   - the access token lives only in this page's memory; after a reload, /v1/auth/refresh gets a new one from the cookie
 *   - everything else goes straight to the API with that access token
 */
export const API_URL = ((import.meta.env.VITE_API_URL as string | undefined) ?? '').replace(/\/+$/, '');
export const LIVE = API_URL !== '';
/** which console this is: the property managers' portal, kept apart from the other consoles' sessions */
const CONSOLE = 'vpm';

/** An error the server explained: `code` is stable, `message` is ready to show. */
export class ApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export type SessionInfo = { accessToken: string; idleMinutes?: number; user: { id: string; name: string; email: string }; roles: { role: string; associationId: string | null; title: string | null }[] };

let access: string | null = null;
let lastRefresh = 0;
let onEnded: (why: string) => void = () => {};
/** a session, 'ended' (the server said so: 401), or 'unavailable' (offline, restarting, busy) — only 'ended' signs anyone out */
export type RefreshOutcome = SessionInfo | 'ended' | 'unavailable';
let refreshing: Promise<RefreshOutcome> | null = null;

/** the auth provider hears when the server ends the session (idle, signed out elsewhere, password changed) */
export function onSessionEnded(f: (why: string) => void) { onEnded = f; }
export function setAccess(token: string | null) { access = token; if (token) lastRefresh = Date.now(); }

const isAuth = (path: string) => path.startsWith('/v1/auth/');
const raw = (method: string, path: string, body?: unknown, auth = true) =>
  fetch((isAuth(path) ? '' : API_URL) + path, {
    method,
    credentials: 'same-origin',
    headers: {
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(isAuth(path) ? { 'x-trinize-console': CONSOLE } : {}),
      ...(auth && access ? { authorization: 'Bearer ' + access } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

/**
 * A new access token from the session cookie — on page load, when one expires, and while someone is active.
 * One at a time, however many requests ask.
 */
export function refresh(): Promise<RefreshOutcome> {
  refreshing ??= (async () => {
    try {
      const res = await raw('POST', '/v1/auth/refresh', undefined, false);
      const j = await res.json().catch(() => null);
      // 401, or another definite no (400, 403…): asking again won't change it — only 408/429 and 5xx are worth a retry
      if (res.status === 401 || (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429)) {
        const had = access !== null;
        access = null;
        // a session that was open has ended: say why; no session at all (a first visit) is not news
        if (had || (res.status === 401 && j?.error?.code && j.error.code !== 'no_session')) onEnded(j?.error?.message ?? 'Your session has ended. Sign in again.');
        return 'ended';
      }
      // a restart (502), a busy minute (429): the session is still there — keep it, and try again later
      if (!res.ok || !j?.accessToken) return 'unavailable';
      setAccess(j.accessToken);
      return j as SessionInfo;
    } catch {
      return 'unavailable'; // offline: keep what we have, and let the caller report it
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}
/** while someone is active, keep the server's 30-minute idle clock close to the real last activity, even on a page that makes no calls */
export function keepAlive(everyMs = 2 * 60_000) {
  if (access && Date.now() - lastRefresh > everyMs) void refresh();
}

/** reads already on their way: a second identical read at the same moment waits for the first instead of asking again (S-07) */
const inflight = new Map<string, Promise<unknown>>();
export function api<T = unknown>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown, opts: { auth?: boolean } = {}): Promise<T> {
  if (method !== 'GET' || body !== undefined) return send<T>(method, path, body, opts);
  const key = ((opts.auth ?? true) ? 'a' : 'n') + path;
  const going = inflight.get(key);
  if (going) return going as Promise<T>;
  const p = send<T>(method, path, body, opts).finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

async function send<T>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown, opts: { auth?: boolean } = {}): Promise<T> {
  const auth = opts.auth ?? true;
  let res: Response;
  try {
    res = await raw(method, path, body, auth);
    if (res.status === 401 && auth && access && typeof (await refresh()) === 'object') res = await raw(method, path, body, auth);
  } catch {
    throw new ApiError(0, 'offline', 'Can’t reach the server. Check your connection and try again.');
  }
  if (res.status === 204) return undefined as T;
  const j = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, j?.error?.code ?? 'error', j?.error?.message ?? 'Something went wrong.');
  return j as T;
}

/** Upload a photo or PDF (message attachments); answers with its address on the server. */
export async function upload(file: File): Promise<string> {
  // a cheap authenticated call first, so an expired token is refreshed before the upload
  await api('GET', '/v1/notifications');
  const form = new FormData();
  form.append('file', file);
  const res = await fetch(API_URL + '/v1/uploads', { method: 'POST', headers: { authorization: 'Bearer ' + (access ?? '') }, body: form }).catch(() => null);
  const j = res ? await res.json().catch(() => null) : null;
  if (!res?.ok) throw new ApiError(res?.status ?? 0, j?.error?.code ?? 'upload_failed', j?.error?.message ?? 'The file couldn’t be uploaded. Try again.');
  return j.url as string;
}

/** for downloads, which the browser fetches outside api() */
export const accessToken = () => access ?? '';
