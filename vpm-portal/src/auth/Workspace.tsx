import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, ApiError, keepAlive, LIVE, onSessionEnded, refresh, setAccess, type SessionInfo } from '../lib/api';
import { clearCache, invalidate, useData } from '../lib/cache';
import { vpmMe, type Society } from '../lib/vpm';

/*
 * Signing in: the manager's mobile number and the code texted to it, as in the phone app. The session is an HttpOnly
 * cookie the page can't read (the server's 'vpm' console scope); the access token lives in memory only (lib/api.ts).
 * It ends after 30 minutes without activity in every tab, as the other consoles do.
 */
export type Me = Awaited<ReturnType<typeof vpmMe>>;
type Ws = {
  /** null while signed out; undefined while finding out */
  user: { name: string; phone: string | null } | null | undefined;
  me: Me | null;
  meError: string | null;
  /** 'all', or the society being looked at */
  pick: string;
  setPick: (aid: string) => void;
  /** the societies the pages show: all of them, or the one picked */
  scope: Society[];
  societies: Society[];
  nameOf: (aid: string) => string;
  reloadMe: () => void;
  notice: string | null;
  requestCode: (phone: string) => Promise<{ resendIn: number }>;
  verifyCode: (phone: string, code: string) => Promise<void>;
  signOut: (why?: string) => void;
};
const Ctx = createContext<Ws | null>(null);
export const useWs = () => { const c = useContext(Ctx); if (!c) throw new Error('outside the workspace'); return c; };

const ACTIVE = 'trinize-pm:active';
const ENDED = 'trinize-pm:ended';
const STARTED = 'trinize-pm:started';
const PICK = 'trinize-pm:society';
const say = (key: string) => { try { localStorage.setItem(key, String(Date.now())); } catch { /* storage blocked */ } };

async function restore(): Promise<SessionInfo | null> {
  for (let i = 0; i < 4; i++) {
    const r = await refresh();
    if (typeof r === 'object') return r;
    if (r === 'ended') return null;
    await new Promise(res => setTimeout(res, 1500 * (i + 1)));
  }
  return null;
}

export function Workspace({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<Ws['user']>(LIVE ? undefined : null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pick, setPickState] = useState<string>(() => { try { return localStorage.getItem(PICK) ?? 'all'; } catch { return 'all'; } });
  const idle = useRef(30);

  const adopt = useCallback((j: SessionInfo & { phone?: string | null }) => {
    if (!j.roles.some(r => r.role === 'vpm')) return false;
    if (j.idleMinutes) idle.current = j.idleMinutes;
    setAccess(j.accessToken);
    setUser({ name: j.user.name, phone: j.phone ?? null });
    return true;
  }, []);
  const drop = useCallback((why: string | null) => { setAccess(null); setUser(null); clearCache(); setNotice(why); }, []);

  useEffect(() => {
    if (!LIVE) return;
    onSessionEnded(why => drop(why));
    let on = true;
    void restore().then(j => { if (!on) return; if (!j || !adopt(j)) setUser(null); });
    const onStorage = (e: StorageEvent) => {
      if (e.key === ENDED && e.newValue) drop('You signed out in another tab.');
      if (e.key === STARTED && e.newValue) void restore().then(j => { if (j && adopt(j)) setNotice(null); });
    };
    window.addEventListener('storage', onStorage);
    return () => { on = false; window.removeEventListener('storage', onStorage); };
  }, [adopt, drop]);

  // the manager's societies and what is waiting in each — read again after any change (invalidate('me')) and every minute
  const meRead = useData(user ? 'me' : null, vpmMe);
  const me = meRead.data ?? null;
  const meError = meRead.error;
  const reloadMe = useCallback(() => invalidate('me'), []);
  useEffect(() => {
    if (!user) return;
    const t = setInterval(() => invalidate('me'), 60_000);
    return () => clearInterval(t);
  }, [user]);

  const signOut = useCallback((why?: string) => {
    api('POST', '/v1/auth/logout', undefined, { auth: false }).catch(() => {});
    say(ENDED);
    drop(why ?? null);
  }, [drop]);

  // 30 minutes without a click, key or scroll in any tab: signed out
  useEffect(() => {
    if (!user) return;
    let mine = 0;
    const mark = () => {
      const now = Date.now();
      if (now - mine < 15_000) return;
      mine = now;
      try { localStorage.setItem(ACTIVE, String(now)); } catch { /* own clock */ }
      keepAlive();
    };
    mark();
    const events = ['pointerdown', 'keydown', 'wheel', 'touchstart', 'mousemove'] as const;
    for (const e of events) window.addEventListener(e, mark, { passive: true });
    const timer = setInterval(() => {
      let last = mine;
      try { last = Math.max(last, Number(localStorage.getItem(ACTIVE)) || 0); } catch { /* own clock */ }
      if (Date.now() - last > idle.current * 60_000) signOut(`You were signed out after ${idle.current} minutes without activity.`);
    }, 30_000);
    return () => { for (const e of events) window.removeEventListener(e, mark); clearInterval(timer); };
  }, [user, signOut]);

  const requestCode = useCallback(async (phone: string) => {
    const r = await api<{ resendIn: number }>('POST', '/v1/auth/otp/request', { phone }, { auth: false });
    return { resendIn: r.resendIn ?? 30 };
  }, []);
  const verifyCode = useCallback(async (phone: string, code: string) => {
    const j = await api<SessionInfo & { phone?: string | null }>('POST', '/v1/auth/otp/verify', { phone, code }, { auth: false });
    if (!adopt(j)) {
      api('POST', '/v1/auth/logout', undefined, { auth: false }).catch(() => {});
      throw new ApiError(403, 'not_vpm', 'This number isn’t set up as a property manager.');
    }
    setNotice(null);
    say(STARTED);
  }, [adopt]);

  const setPick = useCallback((aid: string) => { setPickState(aid); try { localStorage.setItem(PICK, aid); } catch { /* fine */ } }, []);
  const societies = useMemo(() => me?.societies ?? [], [me]);
  const scope = useMemo(() => {
    const one = societies.find(s => s.id === pick);
    return one ? [one] : societies;
  }, [societies, pick]);
  const nameOf = useCallback((aid: string) => societies.find(s => s.id === aid)?.name ?? '', [societies]);
  const value = useMemo<Ws>(() => ({
    user, me, meError, pick: societies.some(s => s.id === pick) ? pick : 'all', setPick, scope, societies, nameOf, reloadMe, notice, requestCode, verifyCode, signOut,
  }), [user, me, meError, pick, setPick, scope, societies, nameOf, reloadMe, notice, requestCode, verifyCode, signOut]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
