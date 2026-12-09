import { z } from 'zod';

/* Where the property manager is when they check in to a society's visit and out of it again. The phone sends its
   position; the visit counts only within GEOFENCE_M of the point the society's admin set in the console. */

/** how close to the society the manager has to be to check in or out, in metres */
export const GEOFENCE_M = 200;
/** a fix less precise than this can't tell 150 m from 350 m: the manager is asked to wait for a better one */
export const MAX_ACCURACY_M = 100;

export type Point = { lat: number; lng: number };

/** metres between two points on the Earth (haversine) */
export function metresBetween(a: Point, b: Point) {
  const R = 6_371_000, rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** "40 m", "1.3 km" */
export const distanceText = (m: number) => (m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`);

const NEED = 'Turn on location so the app can confirm you’re at the society. If this keeps happening, update the app.';
/** the phone's position, as the app sends it */
export const Fix = z.object({
  lat: z.number({ error: NEED }).min(-90).max(90),
  lng: z.number({ error: NEED }).min(-180).max(180),
  /** metres, as the phone reports it (68% confidence radius) */
  accuracy: z.number().min(0).max(100_000).optional(),
});
export type Fix = z.infer<typeof Fix>;

/** a society's point, as the admin sets it */
export const SitePoint = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) })
  .refine(p => !(p.lat === 0 && p.lng === 0), 'That isn’t a real location — paste the society’s coordinates.');
