import { useCallback, useEffect, useRef, useState } from 'react';
import type { Society } from './vpm';

/*
 * Reads are kept for a short while and shared between pages, so moving around the portal across several
 * societies doesn't ask the server the same thing again and again (it allows 300 requests a minute per person).
 * A change invalidates the keys it touches, and every page showing them reads again.
 */
type Entry = { at: number; p: Promise<unknown> };
const store = new Map<string, Entry>();
const listeners = new Set<(key: string) => void>();
const TTL = 30_000;

export function cached<T>(key: string, fn: () => Promise<T>, ttl = TTL): Promise<T> {
  const hit = store.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.p as Promise<T>;
  const p = fn();
  store.set(key, { at: Date.now(), p });
  p.catch(() => { if (store.get(key)?.p === p) store.delete(key); });
  return p;
}
/** forget every key that starts with one of these, and tell the pages showing them */
export function invalidate(...prefixes: string[]) {
  for (const k of [...store.keys()]) if (prefixes.some(p => k.startsWith(p))) store.delete(k);
  for (const p of prefixes) for (const l of listeners) l(p);
}
export const clearCache = () => store.clear();

/** a read for a page: what came back, the error, and whether it is still loading; reads again when its keys are invalidated */
export function useData<T>(key: string | null, fn: () => Promise<T>) {
  const [state, setState] = useState<{ key: string | null; data: T | undefined; error: string | null }>({ key: null, data: undefined, error: null });
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!key) return;
    let on = true;
    cached(key, () => fnRef.current()).then(
      data => { if (on) setState({ key, data, error: null }); },
      (e: Error) => { if (on) setState(s => ({ key, data: s.key === key ? s.data : undefined, error: e.message || 'Something went wrong.' })); },
    );
    return () => { on = false; };
  }, [key, tick]);
  useEffect(() => {
    if (!key) return;
    const l = (prefix: string) => { if (key.startsWith(prefix) || prefix.startsWith(key)) setTick(t => t + 1); };
    listeners.add(l);
    return () => { listeners.delete(l); };
  }, [key]);
  const reload = useCallback(() => { if (key) { store.delete(key); setTick(t => t + 1); } }, [key]);
  const fresh = state.key === key;
  return { data: fresh ? state.data : undefined, error: fresh ? state.error : null, loading: !!key && (!fresh || (state.data === undefined && !state.error)), reload };
}

/** one read per society, together, each row marked with its society */
export type In<T> = T & { aid: string; society: string };
export async function across<T>(socs: Society[], key: string, fn: (aid: string) => Promise<T[]>): Promise<In<T>[]> {
  const parts = await Promise.all(socs.map(s => cached(`${key}:${s.id}`, () => fn(s.id)).then(rows => rows.map(r => ({ ...r, aid: s.id, society: s.name })))));
  return parts.flat();
}
/** the key for a read across the societies being looked at */
/** "@", not ":" — with one society the key must still differ from that society's own key, or the read would wait on itself */
export const scopeKey = (key: string, socs: Society[]) => `${key}@${socs.map(s => s.id).join(',')}`;
