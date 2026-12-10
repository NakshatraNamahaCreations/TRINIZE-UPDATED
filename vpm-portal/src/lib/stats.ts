import { isOpen, pastTarget } from './format';
import type { Ticket } from './vpm';

/** when a request was marked fixed: its last step to Resolved */
export const resolvedAt = (t: Pick<Ticket, 'timeline'>) => [...t.timeline].reverse().find(e => e.status === 'Resolved')?.at ?? null;
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** requests raised and fixed each week (weeks start on Monday), oldest first */
export function weekly(list: Ticket[], weeks = 8) {
  const now = new Date();
  const mon = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  mon.setDate(mon.getDate() - ((mon.getDay() + 6) % 7));
  const starts = Array.from({ length: weeks }, (_, i) => { const d = new Date(mon); d.setDate(d.getDate() - (weeks - 1 - i) * 7); return d.getTime(); });
  const slot = (iso: string | null) => {
    if (!iso) return -1;
    const t = new Date(iso).getTime();
    for (let i = weeks - 1; i >= 0; i--) if (t >= starts[i]!) return i;
    return -1;
  };
  const raised = Array(weeks).fill(0) as number[], fixed = Array(weeks).fill(0) as number[];
  for (const t of list) {
    const a = slot(t.createdAt); if (a >= 0) raised[a]!++;
    const b = slot(resolvedAt(t)); if (b >= 0) fixed[b]!++;
  }
  return { labels: starts.map(s => { const d = new Date(s); return `${d.getDate()} ${MON[d.getMonth()]}`; }), raised, fixed };
}

/** the numbers for a period: raised, fixed, average days to fix, past target now, and the top categories */
export function summary(list: Ticket[], days = 30) {
  const since = Date.now() - days * 864e5;
  const raised = list.filter(t => new Date(t.createdAt).getTime() > since);
  const fixed = list.map(t => ({ t, at: resolvedAt(t) })).filter(x => x.at && new Date(x.at).getTime() > since);
  const hours = fixed.map(x => (new Date(x.at!).getTime() - new Date(x.t.createdAt).getTime()) / 3600e3);
  const onTime = fixed.filter(x => x.at! <= x.t.slaDueAt).length;
  const cats = new Map<string, number>();
  for (const t of raised) cats.set(t.category, (cats.get(t.category) ?? 0) + 1);
  const rated = list.filter(t => t.rating != null && new Date(t.createdAt).getTime() > since);
  return {
    raised: raised.length,
    fixed: fixed.length,
    avgDays: hours.length ? Math.round((hours.reduce((a, b) => a + b, 0) / hours.length / 24) * 10) / 10 : null,
    onTime: fixed.length ? Math.round((onTime / fixed.length) * 100) : null,
    open: list.filter(t => isOpen(t.status)).length,
    late: list.filter(pastTarget).length,
    rating: rated.length ? Math.round((rated.reduce((a, t) => a + t.rating!, 0) / rated.length) * 10) / 10 : null,
    ratings: rated.length,
    categories: [...cats].map(([label, n]) => ({ label, n })).sort((a, b) => b.n - a.n),
  };
}
