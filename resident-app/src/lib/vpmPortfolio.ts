import { isLate, isOpen } from '@/components/vpm/Kit';
import { tickets, vpmMe, type Society, type Ticket } from './vpm';

/* The manager's whole portfolio at once: every request in every society they look after, and the figures
   the Reports and Vendors pages are worked out from. All of it from the requests the server already sends —
   when a request was raised, when it was resolved (its timeline), its response deadline and its stars. */

export type PRow = Ticket & { aid: string; society: string; societyName: string };
export const DAY = 86_400_000;

export async function loadPortfolio(): Promise<{ societies: Society[]; rows: PRow[] }> {
  const me = await vpmMe();
  const parts = await Promise.all(me.societies.map(async so => (await tickets(so.id)).map(t => ({ ...t, aid: so.id, society: so.short, societyName: so.name }))));
  return { societies: me.societies, rows: parts.flat() };
}

/** when the request was last marked fixed; null while it is open */
export function resolvedAt(r: Pick<Ticket, 'status' | 'timeline'>): number | null {
  if (isOpen(r)) return null;
  const back = [...r.timeline].reverse();
  const e = back.find(x => x.status === 'Resolved') ?? back.find(x => x.status === 'Closed');
  return e ? Date.parse(e.at) : null;
}

export type Figures = {
  open: number; late: number;
  /** resolved in the window, how long those took on average (days), and the stars residents gave them */
  resolved: number; avgDays: number | null; rating: number | null; ratings: number;
};

/** the figures for a set of requests, over the last `days` days. Averages are over the requests themselves,
    so a society with more requests weighs more — never an average of averages. */
export function figures(rows: Ticket[], now: number, days = 30): Figures {
  const open = rows.filter(isOpen);
  const done = rows.map(r => ({ r, at: resolvedAt(r) })).filter((x): x is { r: Ticket; at: number } => x.at !== null && now - x.at <= days * DAY);
  const took = done.map(x => Math.max(0, x.at - Date.parse(x.r.createdAt)) / DAY);
  const stars = done.map(x => x.r.rating).filter((n): n is number => typeof n === 'number' && n > 0);
  return {
    open: open.length, late: open.filter(isLate).length, resolved: done.length,
    avgDays: took.length ? took.reduce((a, n) => a + n, 0) / took.length : null,
    rating: stars.length ? stars.reduce((a, n) => a + n, 0) / stars.length : null, ratings: stars.length,
  };
}

/** raised and resolved per week, oldest first, the last bar ending now */
export function weekly(rows: Ticket[], now: number, weeks = 8) {
  return Array.from({ length: weeks }, (_, i) => {
    const to = now - (weeks - 1 - i) * 7 * DAY, from = to - 7 * DAY;
    const inside = (t: number | null) => t !== null && t > from && t <= to;
    return {
      from, to,
      raised: rows.filter(r => inside(Date.parse(r.createdAt))).length,
      resolved: rows.filter(r => inside(resolvedAt(r))).length,
    };
  });
}

/** what was raised in the window, by kind of job, most first */
export function byCategory(rows: Ticket[], now: number, days = 30): [string, number][] {
  const n = new Map<string, number>();
  for (const r of rows) if (now - Date.parse(r.createdAt) <= days * DAY) n.set(r.category, (n.get(r.category) ?? 0) + 1);
  return [...n.entries()].sort((a, b) => b[1] - a[1]);
}

/** one decimal, or a dash */
export const one = (n: number | null) => (n === null ? '—' : (Math.round(n * 10) / 10).toString());

/** the requests open now or resolved in the last 30 days, as a spreadsheet (CSV) */
export function requestsCsv(rows: PRow[], now: number) {
  const q = (v: string | number | null | undefined) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const day = (t: number | string | null) => (t === null ? '' : new Date(t).toISOString().slice(0, 16).replace('T', ' '));
  const keep = rows.filter(r => { const at = resolvedAt(r); return isOpen(r) || (at !== null && now - at <= 30 * DAY); });
  const head = ['Ref', 'Society', 'Title', 'Category', 'Priority', 'Status', 'Raised', 'Resolved', 'Resident', 'Flat', 'Vendor', 'Rating', 'Past target'];
  const body = keep.map(r => [r.ref, r.societyName, r.title, r.category, r.priority, r.status, day(r.createdAt), day(resolvedAt(r)), r.reporter ?? '',
    r.unit ?? (r.scope === 'common' ? 'Common area' : ''), r.vendor ?? '', r.rating ?? '', isLate(r) ? 'Yes' : '']);
  return { count: keep.length, csv: [head, ...body].map(r => r.map(q).join(',')).join('\n') };
}
