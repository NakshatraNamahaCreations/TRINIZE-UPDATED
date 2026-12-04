import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router';
import { api, ApiError, keepAlive, LIVE, onSessionEnded, refresh, setAccess, type SessionInfo } from '../lib/api';

/** the session behind the cookie, if any; a server that is restarting or busy is asked again a few times before giving up */
async function restore(): Promise<SessionInfo | null> {
  for (let i = 0; i < 4; i++) {
    const r = await refresh();
    if (typeof r === 'object') return r;
    if (r === 'ended') return null;
    await new Promise(res => setTimeout(res, 1500 * (i + 1)));
  }
  return null;
}
import { setAssociation } from '../lib/live';
import { ADMIN } from '../store/data';
import { AuthCtx, DEMO_ACCOUNT, useAuth, type Session, type SignInResult, type TwoStepSetup } from './auth-context';

/*
 * Signed in to the API (QA S-01), the console keeps nothing secret in the browser: the session is an HttpOnly cookie
 * and the access token lives in memory (lib/api.ts). After a reload, the session is restored from the cookie.
 * It ends after 30 minutes without activity — in every tab at once — and the server enforces the same.
 * The demo build (no API) still keeps its pretend session in browser storage; it holds no token.
 */
const KEY = 'trinize-society-admin:session';
/** shared by this console's tabs; times only, nothing secret */
const ACTIVE = 'trinize-society-admin:active';
const ENDED = 'trinize-society-admin:ended';
const STARTED = 'trinize-society-admin:started';

// where earlier versions kept the API tokens: cleared for good
if (LIVE) { try { localStorage.removeItem(KEY); sessionStorage.removeItem(KEY); } catch { /* storage blocked */ } }

function readDemo(): Session | null {
  try {
    const raw = localStorage.getItem(KEY) ?? sessionStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Session) : null;
  } catch {
    return null;
  }
}
function writeDemo(s: Session | null, remember?: boolean) {
  try {
    localStorage.removeItem(KEY); sessionStorage.removeItem(KEY);
    if (s) (remember ? localStorage : sessionStorage).setItem(KEY, JSON.stringify(s));
  } catch { /* storage blocked — session lives in memory only */ }
}
const say = (key: string) => { try { localStorage.setItem(key, String(Date.now())); } catch { /* storage blocked: other tabs simply don't hear */ } };

const initials = (name: string) => name.split(' ').map(w => w[0]).slice(0, 2).join('').toUpperCase();
const NOT_SOCIETY = 'This account doesn’t manage a society. Operators sign in to the Operator console.';

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<Session | null>(() => (LIVE ? null : readDemo()));
  // connected: is there a session behind the cookie? until we know, nothing redirects to the sign-in page
  const [restoring, setRestoring] = useState(LIVE);
  /** why the last session ended, shown on the sign-in page */
  const [notice, setNotice] = useState<string | null>(null);
  const idleMinutes = useRef(30);

  const adopt = useCallback((j: SessionInfo) => {
    const role = j.roles.find(r => r.associationId);
    if (!role?.associationId) return false;
    setAssociation(role.associationId);
    if (j.idleMinutes) idleMinutes.current = j.idleMinutes;
    setAccess(j.accessToken);
    setUser({ name: j.user.name, email: j.user.email, role: role.title ?? role.role, initials: initials(j.user.name) });
    return true;
  }, []);
  const drop = useCallback((why: string | null) => { setAccess(null); setUser(null); setNotice(why); }, []);

  // on load: restore from the cookie; and follow the other tabs signing in and out
  useEffect(() => {
    if (!LIVE) return;
    onSessionEnded(why => drop(why));
    let on = true;
    void restore().then(j => { if (on && j) adopt(j); }).finally(() => { if (on) setRestoring(false); });
    const onStorage = (e: StorageEvent) => {
      if (e.key === ENDED && e.newValue) drop('You signed out in another tab.');
      if (e.key === STARTED && e.newValue) void restore().then(j => { if (j) { adopt(j); setNotice(null); } });
    };
    window.addEventListener('storage', onStorage);
    return () => { on = false; window.removeEventListener('storage', onStorage); };
  }, [adopt, drop]);

  const signOut = useCallback((why?: string) => {
    if (LIVE) {
      api('POST', '/v1/auth/logout', undefined, { auth: false }).catch(() => {}); // ends it on the server and clears the cookie
      say(ENDED);
    } else writeDemo(null);
    setAccess(null);
    setUser(null);
    setNotice(why ?? null);
  }, []);

  // 30 minutes without a click, key or scroll in any tab: signed out
  useEffect(() => {
    if (!LIVE || !user) return;
    let mine = 0;
    const mark = () => {
      const now = Date.now();
      if (now - mine < 15_000) return;
      mine = now;
      try { localStorage.setItem(ACTIVE, String(now)); } catch { /* this tab's own clock still counts */ }
      keepAlive(); // the server's idle clock only moves when it is asked for a token
    };
    mark();
    const events = ['pointerdown', 'keydown', 'wheel', 'touchstart', 'mousemove'] as const;
    for (const e of events) window.addEventListener(e, mark, { passive: true });
    const timer = setInterval(() => {
      let last = mine;
      try { last = Math.max(last, Number(localStorage.getItem(ACTIVE)) || 0); } catch { /* own clock */ }
      if (Date.now() - last > idleMinutes.current * 60_000) signOut(`You were signed out after ${idleMinutes.current} minutes without activity.`);
    }, 30_000);
    return () => { for (const e of events) window.removeEventListener(e, mark); clearInterval(timer); };
  }, [user, signOut]);

  const signIn = useCallback(async (email: string, password: string, remember: boolean): Promise<SignInResult> => {
    if (!LIVE) {
      await new Promise(r => setTimeout(r, 650)); // feels like a network round-trip
      if (email.trim().toLowerCase() !== DEMO_ACCOUNT.email || password !== DEMO_ACCOUNT.password) {
        return { ok: false, error: 'That email and password don’t match an admin account for this society.' };
      }
      const s: Session = { name: ADMIN.name, email: DEMO_ACCOUNT.email, role: ADMIN.role, initials: 'SR' };
      writeDemo(s, remember);
      setUser(s);
      return { ok: true };
    }
    try {
      const res = await api<SessionInfo | { mfaRequired: true; mfaToken: string } | ({ mfaSetupRequired: true } & TwoStepSetup)>('POST', '/v1/auth/staff/login', { email: email.trim(), password }, { auth: false });
      // admins and the committee must use two-step sign-in: the sign-in page walks them through setting it up
      if ('mfaSetupRequired' in res) return { ok: false, error: '', setup: { setupToken: res.setupToken, secret: res.secret, otpauthUrl: res.otpauthUrl } };
      // two-step sign-in is on for this account: the sign-in page asks for the authenticator code
      if ('mfaRequired' in res) return { ok: false, error: '', code: { mfaToken: res.mfaToken } };
      if (!adopt(res)) return { ok: false, error: NOT_SOCIETY };
      setNotice(null);
      say(STARTED); // other open tabs pick the session up
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e instanceof ApiError ? e.message : 'Sign-in failed. Please try again.' };
    }
  }, [adopt]);

  const finishSetup = useCallback(async (setupToken: string, code: string): Promise<SignInResult> => {
    try {
      const res = await api<SessionInfo>('POST', '/v1/auth/staff/mfa/enrol', { setupToken, code: code.trim() }, { auth: false });
      if (!adopt(res)) return { ok: false, error: NOT_SOCIETY };
      setNotice(null);
      say(STARTED);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e instanceof ApiError ? e.message : 'That didn’t work. Please try again.' };
    }
  }, [adopt]);

  const started = useCallback((res: SessionInfo): SignInResult => {
    if (!adopt(res)) return { ok: false, error: NOT_SOCIETY };
    setNotice(null);
    say(STARTED);
    return { ok: true };
  }, [adopt]);
  const failed = (e: unknown): { ok: false; error: string } => ({ ok: false, error: e instanceof ApiError ? e.message : 'That didn’t work. Please try again.' });
  const finishCode = useCallback(async (mfaToken: string, code: string): Promise<SignInResult> => {
    try { return started(await api<SessionInfo>('POST', '/v1/auth/staff/mfa', { mfaToken, code: code.trim() }, { auth: false })); } catch (e) { return failed(e); }
  }, [started]);
  const recoverStart = useCallback(async (mfaToken: string) => {
    try { const r = await api<{ to: string }>('POST', '/v1/auth/staff/mfa/recover/start', { mfaToken }, { auth: false }); return { ok: true as const, to: r.to }; } catch (e) { return failed(e); }
  }, []);
  const recoverFinish = useCallback(async (mfaToken: string, code: string): Promise<SignInResult> => {
    try {
      const res = await api<SessionInfo | ({ mfaSetupRequired: true } & TwoStepSetup)>('POST', '/v1/auth/staff/mfa/recover/finish', { mfaToken, code: code.trim() }, { auth: false });
      if ('mfaSetupRequired' in res) return { ok: false, error: '', setup: { setupToken: res.setupToken, secret: res.secret, otpauthUrl: res.otpauthUrl } };
      return started(res);
    } catch (e) { return failed(e); }
  }, [started]);

  const value = useMemo(() => ({ user, restoring, notice, signIn, signOut, finishSetup, finishCode, recoverStart, recoverFinish }), [user, restoring, notice, signIn, signOut, finishSetup, finishCode, recoverStart, recoverFinish]);
  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}

/** Route guard: signed-out visitors go to /login and come back where they were heading. */
export function RequireAuth() {
  const { user, restoring } = useAuth();
  const loc = useLocation();
  if (restoring) return <div role="status" style={{ display: 'grid', placeItems: 'center', minHeight: '100vh', color: 'var(--ink3)', fontSize: 14 }}>Opening your console…</div>;
  if (!user) return <Navigate to="/login" replace state={{ from: loc.pathname + loc.search }} />;
  return <Outlet />;
}
