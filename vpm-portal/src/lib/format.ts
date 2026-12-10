import type { Status, Ticket } from './vpm';

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** "9:04 AM" */
export const clock = (d: Date) => `${d.getHours() % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')} ${d.getHours() < 12 ? 'AM' : 'PM'}`;
/** "14:30" (a visit's start or end, as the server keeps it) → "2:30 PM" */
export function hhmm(t: string | null | undefined) {
  if (!t) return '';
  const [h, m] = t.split(':').map(Number);
  return `${(h ?? 0) % 12 || 12}:${String(m ?? 0).padStart(2, '0')} ${(h ?? 0) < 12 ? 'AM' : 'PM'}`;
}
/** "Thu 26 Nov" */
export const shortDay = (d: Date) => `${DOW[d.getDay()]} ${d.getDate()} ${MON[d.getMonth()]}`;
/** "Thursday 26 November" */
export const longDay = (d: Date) => `${DAY[d.getDay()]} ${d.getDate()} ${MONTH[d.getMonth()]}`;
/** a visit day's YYYY-MM-DD, read as a local date (not UTC midnight) */
export const dayOf = (ymd: string) => { const [y, m, d] = ymd.split('-').map(Number); return new Date(y!, m! - 1, d!); };
export const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const todayYmd = () => ymd(new Date());
/** "Today, 9:04 AM" · "Yesterday, 6:30 PM" · "Tue 24 Nov, 8:10 AM" */
export function when(iso: string | null | undefined) {
  if (!iso) return '';
  const d = new Date(iso);
  const days = Math.round((startOf(new Date()) - startOf(d)) / 864e5);
  if (days === 0) return `Today, ${clock(d)}`;
  if (days === 1) return `Yesterday, ${clock(d)}`;
  if (days === -1) return `Tomorrow, ${clock(d)}`;
  return `${shortDay(d)}, ${clock(d)}`;
}
const startOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
/** "40 min ago" · "2 h ago" · "3 days ago" */
export function ago(iso: string | null | undefined) {
  if (!iso) return '';
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  if (m < 48 * 60) return `${Math.round(m / 60)} h ago`;
  return `${Math.round(m / 1440)} days ago`;
}
/** how long something has been open: "40 min" · "15 h" · "3 days" */
export function span(ms: number) {
  const m = Math.max(0, Math.round(ms / 60000));
  if (m < 60) return `${m} min`;
  if (m < 48 * 60) return `${Math.round(m / 60)} h`;
  return `${Math.round(m / 1440)} days`;
}
export const rupees = (n: number | null | undefined) => (n == null ? '—' : '₹' + n.toLocaleString('en-IN'));
export const initials = (name: string | null | undefined) => (name ?? '?').split(/\s+/).filter(Boolean).map(w => w[0]).slice(0, 2).join('').toUpperCase();
/** a steady colour per person, so the same resident always looks the same */
export const tint = (name: string | null | undefined) => 'c' + ([...(name ?? '')].reduce((a, c) => a + c.charCodeAt(0), 0) % 5);
export const hello = () => { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; };
export const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;

/* ---------- requests ---------- */
/** the server's status, in the words of the prototype's tabs */
export const STATUS_LABEL: Record<Status, string> = {
  Submitted: 'New', Acknowledged: 'Seen', Assigned: 'With vendor', 'In Progress': 'In progress', 'On Hold': 'On hold', Resolved: 'Awaiting confirmation', Closed: 'Closed',
};
export const STATUS_TONE: Record<Status, string> = {
  Submitted: 'red', Acknowledged: 'violet', Assigned: 'amber', 'In Progress': 'blue', 'On Hold': '', Resolved: 'green', Closed: '',
};
export const isOpen = (s: Status) => s !== 'Resolved' && s !== 'Closed';
/** past its response target (on hold doesn't count — it is waiting on something outside the office) */
export const pastTarget = (t: Pick<Ticket, 'status' | 'slaDueAt'>) => isOpen(t.status) && t.status !== 'On Hold' && new Date(t.slaDueAt).getTime() < Date.now();
/** "2 days · past target" · "Due in 10 min" · "15 h open" */
export function timeNote(t: Pick<Ticket, 'status' | 'slaDueAt' | 'createdAt'>): { text: string; tone: '' | 'red' | 'amber' } {
  const open = span(Date.now() - new Date(t.createdAt).getTime());
  if (!isOpen(t.status)) return { text: `${open} total`, tone: '' };
  const left = new Date(t.slaDueAt).getTime() - Date.now();
  if (left < 0 && t.status !== 'On Hold') return { text: `${open} · past target`, tone: 'red' };
  if (left < 60 * 60_000) return { text: `Due in ${span(left)}`, tone: 'amber' };
  return { text: `${open} open`, tone: '' };
}
/** the target a request had, in hours, from when it was raised to its deadline */
export const targetHours = (t: Pick<Ticket, 'slaDueAt' | 'createdAt'>) => Math.max(1, Math.round((new Date(t.slaDueAt).getTime() - new Date(t.createdAt).getTime()) / 3600e3));

/** a file the server keeps (/files/…), as a full address */
export const fileUrl = (api: string, path: string | null | undefined) => (!path ? '' : /^https?:/.test(path) ? path : api + path);

/** a CSV download of rows */
export function downloadCsv(name: string, rows: (string | number | null | undefined)[][]) {
  const cell = (v: string | number | null | undefined) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const blob = new Blob(['﻿' + rows.map(r => r.map(cell).join(',')).join('\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
