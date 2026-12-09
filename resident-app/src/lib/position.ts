import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { Location } from './native';
import type { Fix, SiteSpot } from './vpm';

/** the server refuses a reading less sure than this (metres) — the same limit as backend/src/lib/geo.ts */
export const MAX_ACCURACY_M = 100;

/** metres between two points on the earth (haversine) */
export function metresBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 6_371_000, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}
/** "40 m" / "1.4 km" */
export const metres = (m: number) => (m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`);

export type Where =
  | { kind: 'idle' }
  /** the society admin hasn't set the society's location yet */
  | { kind: 'noSite' }
  /** an app build from before location: it needs updating */
  | { kind: 'noModule' }
  | { kind: 'denied'; canAsk: boolean }
  /** only "approximate" location allowed — kilometres out, too rough to tell whether they're at the society */
  | { kind: 'coarse' }
  | { kind: 'servicesOff' }
  | { kind: 'finding' }
  | { kind: 'fix'; fix: Fix; distance: number; radius: number; near: boolean; rough: boolean };

const read = (p: { coords: { latitude: number; longitude: number; accuracy: number | null } }, site: SiteSpot): Where => {
  const fix: Fix = { lat: p.coords.latitude, lng: p.coords.longitude, ...(p.coords.accuracy != null ? { accuracy: Math.round(p.coords.accuracy) } : {}) };
  const distance = metresBetween(fix, site);
  const rough = (fix.accuracy ?? 0) > MAX_ACCURACY_M;
  return { kind: 'fix', fix, distance, radius: site.radius, near: distance <= site.radius && !rough, rough };
};

/**
 * Where the phone is, against the society's location, while `active` (only in the foreground: nothing is
 * tracked in the background). `fixNow` takes a fresh reading for the check-in / check-out itself.
 */
export function useSitePosition(site: SiteSpot | null | undefined, active: boolean) {
  // what the phone reported last; the states known without asking it are worked out below
  const [seen, setWhere] = useState<Where>({ kind: 'finding' });
  // bumped to look again: back from the phone's settings, or after "Allow location"
  const [tries, setTries] = useState(0);
  // ask for permission on the first look and when the manager taps "Allow" — not every time the app comes back
  const mayAsk = useRef(true);
  const last = useRef<Fix | null>(null);
  const kind = useRef<Where['kind']>('idle');
  const lat = site?.lat, lng = site?.lng, radius = site?.radius;
  const where: Where = !active ? { kind: 'idle' } : lat == null || lng == null || radius == null ? { kind: 'noSite' } : !Location ? { kind: 'noModule' } : seen;
  useEffect(() => { kind.current = where.kind; }, [where.kind]);

  useEffect(() => {
    const L = Location;
    if (!active || lat == null || lng == null || radius == null || !L) return;
    const spot = { lat, lng, radius };
    let gone = false;
    let sub: { remove: () => void } | null = null;
    (async () => {
      let perm = await L.getForegroundPermissionsAsync();
      if (!perm.granted && perm.canAskAgain && mayAsk.current) { mayAsk.current = false; perm = await L.requestForegroundPermissionsAsync(); }
      if (gone) return;
      if (!perm.granted) { setWhere({ kind: 'denied', canAsk: perm.canAskAgain }); return; }
      if (perm.android?.accuracy === 'coarse' || perm.ios?.accuracy === 'reduced') { setWhere({ kind: 'coarse' }); return; }
      if (!(await L.hasServicesEnabledAsync())) { if (!gone) setWhere({ kind: 'servicesOff' }); return; }
      const s = await L.watchPositionAsync({ accuracy: L.Accuracy.High, distanceInterval: 5, timeInterval: 4000 }, p => {
        if (gone) return;
        const w = read(p, spot);
        if (w.kind === 'fix') last.current = w.fix;
        setWhere(w);
      });
      if (gone) s.remove(); else sub = s;
    })().catch(() => { if (!gone) setWhere({ kind: 'servicesOff' }); });
    return () => { gone = true; sub?.remove(); };
  }, [active, lat, lng, radius, tries]);

  // back from the phone's settings (location turned on, or permission given there): look again
  useEffect(() => {
    const s = AppState.addEventListener('change', st => { if (st === 'active' && (kind.current === 'denied' || kind.current === 'coarse' || kind.current === 'servicesOff')) setTries(n => n + 1); });
    return () => s.remove();
  }, []);

  const retry = useCallback(() => { mayAsk.current = true; setTries(n => n + 1); }, []);

  /** a fresh, accurate reading for the check-in itself; the last one from the watch when the GPS is slow */
  const fixNow = useCallback(async (): Promise<Fix | null> => {
    const L = Location;
    if (!L) return null;
    try {
      const p = await Promise.race([
        L.getCurrentPositionAsync({ accuracy: L.Accuracy.Highest }),
        new Promise<null>(r => setTimeout(() => r(null), 12_000)),
      ]);
      if (p) return { lat: p.coords.latitude, lng: p.coords.longitude, ...(p.coords.accuracy != null ? { accuracy: Math.round(p.coords.accuracy) } : {}) };
    } catch { /* fall back to the watch */ }
    return last.current;
  }, []);

  return { where, retry, fixNow };
}
