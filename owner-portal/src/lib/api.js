/**
 * Client for the Trinize API (backend/). Set VITE_API_URL to use it, e.g. in owner-portal/.env.local:
 *   VITE_API_URL=http://localhost:4000
 * Left empty, the portal runs on its built-in demo data, as before.
 *
 * Signing in (QA S-01): nothing is kept in browser storage.
 *   - /v1/auth/* goes to this console's own address (Netlify forwards it to the API — public/_redirects; in development
 *     the Vite proxy does), so the session can be an HttpOnly cookie the page itself can never read
 *   - the access token lives only in this page's memory; after a reload, /v1/auth/refresh gets a new one from the cookie
 *   - everything else goes straight to the API with that access token
 */
export const API_URL = (import.meta.env.VITE_API_URL ?? '').replace(/\/+$/, '');
export const LIVE = API_URL !== '';
/** which console this is: the server keeps its sessions apart from the Society Admin console's */
const CONSOLE = 'ops';

/** An error the server explained: `code` is stable, `message` is ready to show. */
export class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

let access = null;
let lastRefresh = 0;
let onEnded = () => {};
let refreshing = null;

/** the auth provider hears when the server ends the session (idle, signed out elsewhere, password changed) */
export function onSessionEnded(f) { onEnded = f; }
export function setAccess(token) { access = token; if (token) lastRefresh = Date.now(); }

const isAuth = path => path.startsWith('/v1/auth/');
const raw = (method, path, body, auth = true) =>
  fetch((isAuth(path) ? '' : API_URL) + path, {
    method,
    credentials: 'same-origin',
    headers: {
      // a FormData body (a file) sets its own multipart content type
      ...(body !== undefined && !(body instanceof FormData) ? { 'content-type': 'application/json' } : {}),
      ...(isAuth(path) ? { 'x-trinize-console': CONSOLE } : {}),
      ...(auth && access ? { authorization: 'Bearer ' + access } : {}),
    },
    body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),
  });

/**
 * A new access token from the session cookie — on page load, when one expires, and while someone is active.
 * One at a time, however many requests ask. Resolves to the session, 'ended' (the server said so: 401), or
 * 'unavailable' (offline, restarting, busy) — only 'ended' signs anyone out.
 */
export function refresh() {
  refreshing ??= (async () => {
    try {
      const res = await raw('POST', '/v1/auth/refresh', undefined, false);
      const j = await res.json().catch(() => null);
      if (res.status === 401) {
        const had = access !== null;
        access = null;
        // a session that was open has ended: say why; no session at all (a first visit) is not news
        if (had || (j?.error?.code && j.error.code !== 'no_session')) onEnded(j?.error?.message ?? 'Your session has ended. Sign in again.');
        return 'ended';
      }
      // a restart (502), a busy minute (429): the session is still there — keep it, and try again later
      if (!res.ok || !j?.accessToken) return 'unavailable';
      setAccess(j.accessToken);
      return j;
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

/** reads already on their way: a second identical read at the same moment waits for the first instead of asking again */
const inflight = new Map();
export function api(method, path, body, opts = {}) {
  if (method !== 'GET' || body !== undefined) return send(method, path, body, opts);
  const key = (opts.auth ?? true ? 'a' : 'n') + path;
  const going = inflight.get(key);
  if (going) return going;
  const p = send(method, path, body, opts).finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

async function send(method, path, body, opts = {}) {
  const auth = opts.auth ?? true;
  let res;
  try {
    res = await raw(method, path, body, auth);
    if (res.status === 401 && auth && access && typeof (await refresh()) === 'object') res = await raw(method, path, body, auth);
  } catch {
    throw new ApiError(0, 'offline', 'Can’t reach the server. Check your connection and try again.');
  }
  if (res.status === 204) return undefined;
  const j = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, j?.error?.code ?? 'error', j?.error?.message ?? 'Something went wrong.');
  return j;
}
