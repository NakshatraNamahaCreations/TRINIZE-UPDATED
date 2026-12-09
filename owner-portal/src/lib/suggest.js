import { ASSOC } from '../data/portal';

/* Which property manager should look after a new society. */

/** "12.9716, 77.5946" (as copied from Google Maps) → [lat, lng], or null */
export function parseLatLng(v) {
  const m = /^\s*(-?\d{1,2}(?:\.\d+)?)\s*[, ]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/.exec(v ?? '');
  if (!m) return null;
  const lat = Number(m[1]), lng = Number(m[2]);
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? [lat, lng] : null;
}
const km = ([a, b], [c, d]) => {
  const r = x => (x * Math.PI) / 180, h = Math.sin(r(c - a) / 2) ** 2 + Math.cos(r(a)) * Math.cos(r(c)) * Math.sin(r(d - b) / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(h));
};
/** how many societies one property manager looks after at most: those with room are offered first */
export const VPM_CAPACITY = 4;

/** a property manager matches a search by name, phone, email, or a society (or city) they already look after */
export const vpmMatches = (v, q) => {
  const t = q.trim().toLowerCase();
  if (!t) return true;
  const digits = t.replace(/\D/g, '');
  return [v.name, v.email, ...(v.societies ?? []).flatMap(s => [s.name, s.city])].some(x => (x ?? '').toLowerCase().includes(t))
    || (digits.length >= 3 && (v.phone ?? '').replace(/\D/g, '').includes(digits));
};

export const plural = (n, w) => `${n} ${n === 1 ? w : w.endsWith('y') ? w.slice(0, -1) + 'ies' : w + 's'}`;

/**
 * Property managers for a new society, best first. Anyone with room (fewer than VPM_CAPACITY societies) comes before
 * anyone full; then those who already manage a society nearby (by distance when the location is given and their
 * societies have one set, else in the same city), then the lightest load.
 */
export function suggestVpms(vpms, city, at) {
  const c = city.trim().toLowerCase();
  return vpms.map(v => {
    const soc = v.societies ?? [];
    const sameCity = c ? soc.filter(s => (s.city ?? '').trim().toLowerCase() === c).length : 0;
    const placed = at ? soc.map(s => ASSOC.find(a => a.id === s.id)).filter(a => a?.lat != null && a?.lng != null) : [];
    const nearest = placed.length ? Math.min(...placed.map(a => km(at, [a.lat, a.lng]))) : null;
    const open = (v.openIssues ?? 0) + (v.openShared ?? 0);
    const why = [
      nearest !== null ? `nearest society ${nearest < 1 ? '<1' : Math.round(nearest)} km away` : '',
      sameCity ? `manages ${plural(sameCity, 'society')} in ${city.trim()}` : '',
      `${plural(soc.length, 'society')} in all · ${plural(open, 'open request')}`,
    ].filter(Boolean).join(' · ');
    // nearby first (within 15 km counts as nearby), then the same city, then whoever has least on their plate
    const near = nearest !== null && nearest <= 15 ? 0 : 1;
    const full = soc.length >= VPM_CAPACITY;
    return { v, near, nearest: nearest ?? Infinity, sameCity, total: soc.length, free: Math.max(0, VPM_CAPACITY - soc.length), full, open, load: soc.length * 10 + open, why };
  }).sort((p, q) => p.full - q.full || p.near - q.near || (q.sameCity > 0) - (p.sameCity > 0) || p.nearest - q.nearest || p.load - q.load || p.v.name.localeCompare(q.v.name));
}
