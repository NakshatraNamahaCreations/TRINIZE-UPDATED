import { Siren } from '@phosphor-icons/react';
import { useEffect, useState, type ReactNode } from 'react';
import type { Issue, Tat } from '../store/data';

/*
 * Complaint response TAT — the escalation ladder the server works out for every complaint:
 * Level 1 Property Manager → Level 2 Manager → Level 3 COO. Display only. `tat` is optional: when the
 * server doesn't send it, nothing here draws.
 */

/** the roles' names when the server only tells us the reached level's (it names that one, and its text wins) */
const DEFAULT_NAMES = ['Property Manager', 'Manager', 'Chief Operating Officer (COO)'] as const;
const DUTIES = [
  'First point of responsibility. Review the complaint, acknowledge it and initiate action.',
  'Must follow up with the Property Manager, verify the issue status and ensure action is underway.',
  'Receives an automatic escalation notification for management intervention.',
] as const;
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Chief Operating Officer (COO)" → "COO"; a name without an abbreviation stays whole */
const tatShort = (name: string) => name.match(/\(([^)]+)\)\s*$/)?.[1]?.trim() || name;

/** a level's name: the server's `names` first, then the reached level's `name`, then the defaults */
const levelName = (t: Tat, level: number) => t.names?.[level - 1] || (level === t.level ? t.name : DEFAULT_NAMES[level - 1]);
const hrs = (n: number) => `${n} hour${n === 1 ? '' : 's'}`;
/** hour text per level, from the hours the operator set — never fixed numbers */
const hourText = (t: Tat, level: number) =>
  level === 1 ? `0–${hrs(t.hours.l1)}` : level === 2 ? `Next ${hrs(t.hours.l2)}` : `At ${hrs(t.hours.l1 + t.hours.l2)}`;

const span = (ms: number) => {
  const mins = Math.max(1, Math.ceil(ms / 60000));
  const h = Math.floor(mins / 60), m = mins % 60;
  return h ? `${h} h${m ? ` ${m} m` : ''}` : `${m} m`;
};
const stamp = (iso: string) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getDate()} ${MON[d.getMonth()]}, ${d.getHours() % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')} ${d.getHours() < 12 ? 'AM' : 'PM'}`;
};

const done = (status: Issue['status']) => status === 'Resolved' || status === 'Closed';

/**
 * What a complaint's TAT shows, the same in the list and the drawer:
 * waiting (not actioned, still open) → the level badge, plus the red "SLA breached" pill at level 3;
 * actioned → no level badge, and a muted "SLA breached" pill only if it did reach level 3.
 */
function tatView(t: Tat | undefined | null, status: Issue['status']) {
  if (!t) return null;
  const waiting = !t.actioned && !done(status);
  return { waiting, level: waiting ? t.level : null, breach: waiting ? (t.level === 3 ? 'live' : null) : t.breached ? 'was' : null } as const;
}

/** List-row badges: `L2 · Manager`, and "SLA breached" when it applies. Renders nothing without `tat`. */
export function TatBadge({ tat, status }: { tat?: Tat | null; status: Issue['status'] }) {
  const v = tatView(tat, status);
  if (!tat || !v || (!v.level && !v.breach)) return null;
  return (
    <span className="tat-badges">
      {v.level && <span className={'pill dot tat' + v.level} title={`Response TAT · Level ${v.level} · ${tat.name}`}>L{v.level} · {tatShort(tat.name)}</span>}
      {v.breach === 'live' && <span className="pill tat-breach">SLA breached</span>}
      {v.breach === 'was' && <span className="pill tat-was" title="Reached Level 3 before action started">SLA breached</span>}
    </span>
  );
}

/** ticks so a countdown stays current while the drawer is open */
function useNow(every: number, on: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    const id = window.setInterval(() => setNow(Date.now()), every);
    return () => window.clearInterval(id);
  }, [every, on]);
  return now;
}

/** The detail panel: the three levels as a ladder, the reached one highlighted, and where the clock stands. */
export function TatLadder({ tat, status }: { tat?: Tat | null; status: Issue['status'] }) {
  const v = tatView(tat, status);
  const now = useNow(30000, !!v?.waiting && !!tat?.nextAt);
  if (!tat || !v) return null;

  let line: ReactNode;
  if (v.waiting) {
    if (tat.level === 3) {
      line = <span className="pill tat-breach">SLA breached — {tatShort(tat.name)} notified</span>;
    } else {
      const next = tat.level + 1;
      const at = tat.nextAt ? new Date(tat.nextAt).getTime() : NaN;
      const left = at - now;
      line = Number.isNaN(at)
        ? <>Escalates to Level {next} · {levelName(tat, next)} if no action is taken</>
        : left > 0
          ? <>Escalates to Level {next} · {levelName(tat, next)} in <b className="num">{span(left)}</b></>
          : <>Escalating to Level {next} · {levelName(tat, next)} now</>;
    }
  } else {
    const since = tat.actionAt ? stamp(tat.actionAt) : '';
    line = <>Action underway{since && <> since <b className="num">{since}</b></>}{tat.breached && <span className="pill tat-was">SLA breached</span>}</>;
  }

  return (
    <>
      <h3 className="d-h"><Siren size={17} />Response TAT</h3>
      <ol className="tat-lad" aria-label="Response TAT escalation ladder">
        {([1, 2, 3] as const).map(l => (
          <li key={l} className={'tat-st l' + l + (l === tat.level ? ' on' : '')} aria-current={l === tat.level ? 'step' : undefined}>
            <span className="tat-n">L{l}</span>
            <div>
              <div className="tat-t"><b>{levelName(tat, l)}</b><span>{hourText(tat, l)}</span></div>
              <div className="tat-d">{DUTIES[l - 1]}</div>
            </div>
          </li>
        ))}
      </ol>
      <div className={'tat-now' + (v.waiting ? ' l' + tat.level : '')}>{line}</div>
    </>
  );
}
