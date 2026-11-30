import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DEMO_LOGIN, setOperator } from '../data/portal';
import { api, ApiError, keepAlive, LIVE, onSessionEnded, refresh, setAccess } from '../lib/api';
import { AuthCtx } from './context';

/** the session behind the cookie, if any; a server that is restarting or busy is asked again a few times before giving up */
async function restore() {
  for (let i = 0; i < 4; i++) {
    const r = await refresh();
    if (r && typeof r === 'object') return r;
    if (r === 'ended') return null;
    await new Promise(res => setTimeout(res, 1500 * (i + 1)));
  }
  return null;
}

/* Two modes. Without VITE_API_URL: a demo-only session, no server, the fictional operator's credentials (kept in
   browser storage; it holds no token). With it (QA S-01): a real staff sign-in, operators only, with two-step sign-in
   when it is on — and nothing secret in the browser: the session is an HttpOnly cookie, the access token lives in
   memory (lib/api.js), and after a reload the session is restored from the cookie. It ends after 30 minutes without
   activity, in every tab at once, and the server enforces the same. */
const KEY = 'trinize.owner.session';
/** shared by this console's tabs; times only, nothing secret */
const ACTIVE = 'trinize.owner.active';
const ENDED = 'trinize.owner.ended';
const STARTED = 'trinize.owner.started';

// where earlier versions kept the API tokens: cleared for good
if (LIVE) { try { localStorage.removeItem(KEY); sessionStorage.removeItem(KEY); } catch { /* storage blocked */ } }

function readDemo() {
  try {
    const raw = localStorage.getItem(KEY) ?? sessionStorage.getItem(KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}
function writeDemo(s, remember) {
  try {
    localStorage.removeItem(KEY);
    sessionStorage.removeItem(KEY);
    if (s) (remember ? localStorage : sessionStorage).setItem(KEY, JSON.stringify(s));
  } catch {
    // storage blocked (private mode) — still signed in for this page
  }
}
const say = key => { try { localStorage.setItem(key, String(Date.now())); } catch { /* other tabs simply don't hear */ } };

const wait = ms => new Promise(r => setTimeout(r, ms));
const NOT_OPERATOR = 'That login isn’t a Trinize operator account. Society admins sign in at the society console.';

export function AuthProvider({ children }) {
  const [session, setSession] = useState(() => (LIVE ? null : readDemo()));
  // connected: is there a session behind the cookie? until we know, nothing redirects to the sign-in page
  const [restoring, setRestoring] = useState(LIVE);
  /** why the last session ended, shown on the sign-in page */
  const [notice, setNotice] = useState(null);
  const idleMinutes = useRef(30);

  /** a session answer from the server → the portal's session; null if it isn't an operator */
  const adopt = useCallback(j => {
    if (!j.roles.some(r => r.role === 'operator')) return false;
    if (j.idleMinutes) idleMinutes.current = j.idleMinutes;
    setAccess(j.accessToken);
    setOperator(j.user.name, j.user.email);
    setSession(cur => (cur && cur.email === j.user.email ? cur : { email: j.user.email, name: j.user.name, at: Date.now() }));
    return true;
  }, []);
  const drop = useCallback(why => { setAccess(null); setSession(null); setNotice(why); }, []);

  // on load: restore from the cookie; and follow the other tabs signing in and out
  useEffect(() => {
    if (!LIVE) return undefined;
    onSessionEnded(why => drop(why));
    let on = true;
    void restore().then(j => { if (on && j) adopt(j); }).finally(() => { if (on) setRestoring(false); });
    const onStorage = e => {
      if (e.key === ENDED && e.newValue) drop('You signed out in another tab.');
      if (e.key === STARTED && e.newValue) void restore().then(j => { if (j) { adopt(j); setNotice(null); } });
    };
    window.addEventListener('storage', onStorage);
    return () => { on = false; window.removeEventListener('storage', onStorage); };
  }, [adopt, drop]);

  const signOut = useCallback(why => {
    if (LIVE) {
      api('POST', '/v1/auth/logout', undefined, { auth: false }).catch(() => {}); // ends it on the server and clears the cookie
      say(ENDED);
    } else writeDemo(null);
    setAccess(null);
    setSession(null);
    setNotice(typeof why === 'string' ? why : null);
  }, []);

  // 30 minutes without a click, key or scroll in any tab: signed out
  useEffect(() => {
    if (!LIVE || !session) return undefined;
    let mine = 0;
    const mark = () => {
      const now = Date.now();
      if (now - mine < 15_000) return;
      mine = now;
      try { localStorage.setItem(ACTIVE, String(now)); } catch { /* this tab's own clock still counts */ }
      keepAlive(); // the server's idle clock only moves when it is asked for a token
    };
    mark();
    const events = ['pointerdown', 'keydown', 'wheel', 'touchstart', 'mousemove'];
    for (const e of events) window.addEventListener(e, mark, { passive: true });
    const timer = setInterval(() => {
      let last = mine;
      try { last = Math.max(last, Number(localStorage.getItem(ACTIVE)) || 0); } catch { /* own clock */ }
      if (Date.now() - last > idleMinutes.current * 60_000) signOut(`You were signed out after ${idleMinutes.current} minutes without activity.`);
    }, 30_000);
    return () => { for (const e of events) window.removeEventListener(e, mark); clearInterval(timer); };
  }, [session, signOut]);

  const finish = useCallback(j => {
    if (!adopt(j)) return NOT_OPERATOR;
    setNotice(null);
    say(STARTED); // other open tabs pick the session up
    return null;
  }, [adopt]);

  /** resolves to null on success, an error message, or { mfaToken } when a second step is needed */
  const signIn = useCallback(async (email, password, remember) => {
    if (!LIVE) {
      await wait(700); // feels like a round-trip
      if (email.trim().toLowerCase() !== DEMO_LOGIN.email || password !== DEMO_LOGIN.password) {
        return 'That email and password don’t match an operator account.';
      }
      const s = { email: DEMO_LOGIN.email, at: Date.now() };
      writeDemo(s, remember);
      setSession(s);
      return null;
    }
    try {
      const j = await api('POST', '/v1/auth/staff/login', { email: email.trim(), password }, { auth: false });
      if (j.mfaRequired) return { mfaToken: j.mfaToken };
      return finish(j);
    } catch (e) {
      return e instanceof ApiError ? e.message : 'Something went wrong. Try again.';
    }
  }, [finish]);

  /** second step: the 6-digit code from the authenticator app */
  const verifyMfa = useCallback(async (mfaToken, code) => {
    try {
      return finish(await api('POST', '/v1/auth/staff/mfa', { mfaToken, code }, { auth: false }));
    } catch (e) {
      return e instanceof ApiError ? e.message : 'Something went wrong. Try again.';
    }
  }, [finish]);

  const value = useMemo(() => ({ session, restoring, notice, signIn, verifyMfa, signOut }), [session, restoring, notice, signIn, verifyMfa, signOut]);
  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}
