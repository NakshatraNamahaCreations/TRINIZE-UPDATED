import { Timer } from '@phosphor-icons/react';
import { useEffect, useState } from 'react';
import { isOpen, when } from '../lib/format';
import type { Status, Tat } from '../lib/vpm';

/*
 * The complaint response-TAT ladder, from the client's design:
 *   L1 Property Manager (0–l1 h) → L2 Manager (next l2 h) → L3 COO (at l1+l2 h, SLA breached).
 * Level names come from the server (`names`, the operator can rename levels 2 and 3); an older server sends only the
 * current level's `name`, and the other rungs then fall back to the design's names. With no `tat` at all, every
 * piece here renders nothing.
 */
type Level = 1 | 2 | 3;
const LEVELS: Level[] = [1, 2, 3];
const DEFAULT_NAME: Record<Level, string> = { 1: 'Property Manager', 2: 'Manager', 3: 'Chief Operating Officer (COO)' };
const DESC: Record<Level, string> = {
  1: 'First point of responsibility. Review the complaint, acknowledge it and initiate action.',
  2: 'Must follow up with the Property Manager, verify the issue status and ensure action is underway.',
  3: 'Receives an automatic escalation notification for management intervention.',
};

/** "Chief Operating Officer (COO)" → "COO"; anything without a bracketed short form stays as it is */
export const tatShort = (name: string) => name.match(/\(([^)]+)\)\s*$/)?.[1]?.trim() || name;
/** a level's name: from the server's `names`; without them, the current level's `name` and the design's for the others */
export const tatLevelName = (tat: Tat, level: Level) => tat.names?.[level - 1] || (level === tat.level ? tat.name : DEFAULT_NAME[level]);
const hrs = (n: number) => `${n} ${n === 1 ? 'hour' : 'hours'}`;
/** "0–3 hours" · "Next 5 hours" · "At 8 hours", from the operator's hours */
export function tatHourText(h: Tat['hours'], level: Level) {
  if (level === 1) return `0–${hrs(h.l1)}`;
  if (level === 2) return `Next ${hrs(h.l2)}`;
  return `At ${hrs(h.l1 + h.l2)}`;
}
/** "in 1 h 20 m" · "in 45 m" · "any moment now" (the list is read every 30 s, so the time can already be past) */
export function tatIn(ms: number) {
  if (ms <= 30_000) return 'any moment now';
  const total = Math.ceil(ms / 60_000);
  const h = Math.floor(total / 60), m = total % 60;
  return h ? `in ${h} h${m ? ` ${m} m` : ''}` : `in ${m} m`;
}
/** on the ladder now: not actioned and still open */
export const tatWaiting = (t: { tat?: Tat; status: Status }) => !!t.tat && !t.tat.actioned && isOpen(t.status);
/** waiting at L2 or L3 — the "Escalated" tab */
export const tatEscalated = (t: { tat?: Tat; status: Status }) => tatWaiting(t) && (t.tat?.level ?? 0) >= 2;
/** the row's TAT state in words, for a CSV */
export function tatText(t: { tat?: Tat; status: Status }) {
  if (!t.tat) return '';
  if (tatWaiting(t)) return `L${t.tat.level} · ${tatShort(t.tat.name)}${t.tat.level === 3 ? ' · SLA breached' : ''}`;
  return t.tat.breached ? 'Actioned · SLA breached' : 'Actioned';
}

/**
 * A list row's TAT: the level badge while nobody has acted (plus "SLA breached" at L3); once actioned, only a muted
 * "SLA breached" if it got that far; otherwise nothing.
 */
export function TatBadge({ tat, status }: { tat?: Tat; status: Status }) {
  if (!tat) return null;
  if (tatWaiting({ tat, status })) return (
    <>
      <span className={`chip tat-l${tat.level}`} title={`Level ${tat.level} · ${tat.name} — not actioned yet`}>L{tat.level} · {tatShort(tat.name)}</span>
      {tat.level === 3 && <span className="chip plain sla-breach" title={`Not actioned within ${hrs(tat.hours.l1 + tat.hours.l2)}`}>SLA breached</span>}
    </>
  );
  return tat.breached ? <span className="chip plain sla-breach old" title="Action came after the full TAT had passed">SLA breached</span> : null;
}

/** the current time, moved on every `ms` (a countdown that stays right while the drawer is open) */
function useNow(ms: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const h = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(h); }, [ms]);
  return now;
}

/** the request drawer's "Response TAT" panel: the three levels in their colours, the one reached highlighted, and what happens next */
export function TatLadder({ tat, status }: { tat?: Tat; status: Status }) {
  const now = useNow(30_000);
  if (!tat) return null;
  const waiting = tatWaiting({ tat, status });
  const next = Math.min(3, tat.level + 1) as Level;
  return (
    <div className="panel">
      <div className="row wrap"><Timer size={18} /><b>Response TAT</b><span className="muted small">— who answers for it until action is underway</span></div>
      <div className="tat-steps mt-s">
        {LEVELS.map(l => (
          <div key={l} className={`tat-step l${l}${l <= tat.level ? ' reached' : ''}${l === tat.level ? ' now' : ''}`} aria-current={l === tat.level ? 'step' : undefined}>
            <div className="k">Level {l}</div>
            <div className="n">{tatLevelName(tat, l)}</div>
            <div className="h">{tatHourText(tat.hours, l)}</div>
            <div className="d">{DESC[l]}</div>
          </div>
        ))}
      </div>
      {waiting ? (
        tat.level < 3
          ? <div className={`tat-line l${tat.level}`}>Escalates to Level {next} · {tatLevelName(tat, next)}{tat.nextAt ? ` ${tatIn(new Date(tat.nextAt).getTime() - now)}` : ''}</div>
          : <div className="tat-line l3">SLA breached — {tatShort(tat.name)} notified</div>
      ) : (
        <div className="tat-line ok">
          {tat.actionAt ? `Action underway since ${when(tat.actionAt)}` : 'Action underway'}
          {tat.breached && <span className="chip plain sla-breach old">SLA breached</span>}
        </div>
      )}
    </div>
  );
}
