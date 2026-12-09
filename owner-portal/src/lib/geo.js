/* Address search → latitude/longitude, from OpenStreetMap's Nominatim (free, no key).
   Its usage policy allows a search when someone asks for one (a button or Enter), not a lookup on every keystroke,
   at most about one a second — so results are cached, and the page credits OpenStreetMap where they are shown. */

const URL_BASE = 'https://nominatim.openstreetmap.org/search';
const cache = new Map();

/** the place's own name and area, without the country and postcode tail of display_name */
const shortLabel = r => {
  const a = r.address ?? {};
  const parts = [r.name, a.road, a.suburb ?? a.neighbourhood, a.city ?? a.town ?? a.village ?? a.county, a.state].filter(Boolean);
  return [...new Set(parts)].join(', ') || r.display_name;
};

/**
 * Places in India matching `query` (an address, a society or a landmark), best first: [{ label, full, city, lat, lng }].
 * When `city` is given and the query doesn't mention it, it is added to narrow the search.
 */
export async function searchPlaces(query, city = '', signal) {
  const q = query.trim();
  const c = city.trim();
  const full = c && !q.toLowerCase().includes(c.toLowerCase()) ? `${q}, ${c}` : q;
  if (full.length < 3) return [];
  const key = full.toLowerCase();
  if (cache.has(key)) return cache.get(key);
  const params = new URLSearchParams({ q: full, format: 'jsonv2', addressdetails: '1', limit: '6', countrycodes: 'in', 'accept-language': 'en' });
  const res = await fetch(`${URL_BASE}?${params}`, { signal, headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(res.status === 429 ? 'Too many searches — wait a few seconds and try again.' : 'The map search isn’t answering right now.');
  const rows = (await res.json()).map(r => ({
    label: shortLabel(r),
    full: r.display_name,
    city: r.address?.city ?? r.address?.town ?? r.address?.village ?? r.address?.state_district ?? '',
    lat: Math.round(Number(r.lat) * 1e6) / 1e6,
    lng: Math.round(Number(r.lon) * 1e6) / 1e6,
  })).filter((r, i, all) => Number.isFinite(r.lat) && Number.isFinite(r.lng)
    // the same place often comes back twice (a building and the bus stop named after it): keep the first, best match
    && all.findIndex(x => x.label === r.label) === i);
  cache.set(key, rows);
  return rows;
}
