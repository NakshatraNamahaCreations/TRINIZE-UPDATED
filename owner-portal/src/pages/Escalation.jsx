import { ArrowUpRight, Pencil } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ask } from '../components/Ask';
import { Pill } from '../components/ui';
import { can, ESCALATION, initials } from '../data/portal';
import * as live from '../lib/live';
import { usePortal } from '../store/context';
import { Alert, Busy } from './AccountActions';

/* The escalation matrix for society support tickets: who is at L1, L2 and L3, how long each priority gets to be
   answered, and how long it may sit at a level before moving up. Edited here; the server moves tickets and emails. */

const PRI = ['High', 'Medium', 'Low'];
const PRI_COL = { High: 'var(--bad)', Medium: 'var(--warn)', Low: 'var(--ink3)' };
const hrs = h => (h % 24 === 0 && h >= 24 ? h / 24 + (h === 24 ? ' day' : ' days') : h + 'h');

function useTeam() {
  const [team, setTeam] = useState([]);
  useEffect(() => { live.operators().then(setTeam).catch(() => {}); }, []);
  return team;
}

function EditMatrix({ team }) {
  const { closeModal, reload, toast } = usePortal();
  const [m, setM] = useState(() => JSON.parse(JSON.stringify(ESCALATION)));
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const setLevel = (i, patch) => setM(x => ({ ...x, levels: x.levels.map((l, j) => (j === i ? { ...l, ...patch } : l)) }));
  const setHour = (p, k, v) => setM(x => ({ ...x, hours: { ...x.hours, [p]: { ...x.hours[p], [k]: v === '' ? '' : Math.max(0, Math.min(720, Number(v.replace(/\D/g, '')))) } } }));
  const toggle = (i, id) => setLevel(i, { userIds: m.levels[i].userIds.includes(id) ? m.levels[i].userIds.filter(u => u !== id) : [...m.levels[i].userIds, id] });
  const save = async e => {
    e.preventDefault();
    const bad = PRI.flatMap(p => ['sla', 'toL2', 'toL3'].filter(k => !(m.hours[p][k] >= 1))).length;
    const err = m.levels.some(l => l.name.trim().length < 2) ? 'Give each level a name.' : bad ? 'Every time limit needs at least 1 hour.' : '';
    setError(err);
    if (err || busy) return;
    setBusy(true);
    try {
      await live.saveEscalation({ levels: m.levels.map(l => ({ level: l.level, name: l.name.trim(), userIds: l.userIds })), hours: m.hours });
      await reload();
      closeModal();
      toast('Escalation matrix saved', 'New tickets and the next escalation check use it at once.', 'check_mark_button');
    } catch (e2) { setError(e2?.message ?? 'Something went wrong.'); setBusy(false); }
  };
  return (
    <form onSubmit={save} noValidate className="esc-edit">
      <h2>Escalation matrix</h2>
      <div className="msub">A ticket starts at L1. If it is still unresolved when its time at a level runs out, it moves up and everyone named at the new level is emailed.</div>
      <Alert>{error}</Alert>
      <div className="esc-levels">
        {m.levels.map((l, i) => (
          <div key={l.level} className="esc-level-edit">
            <div className="esc-lvl-h"><span className={'esc-badge l' + l.level}>L{l.level}</span><input className="in" value={l.name} onChange={e => setLevel(i, { name: e.target.value })} maxLength={60} aria-label={`Level ${l.level} name`} /></div>
            <div className="esc-people">
              {team.map(o => (
                <label key={o.id} className={'chip-check' + (l.userIds.includes(o.id) ? ' on' : '')}>
                  <input type="checkbox" checked={l.userIds.includes(o.id)} onChange={() => toggle(i, o.id)} />{o.name}
                </label>
              ))}
              {!team.length && <span className="msub">Loading the team…</span>}
            </div>
          </div>
        ))}
      </div>
      <table className="esc-table">
        <thead><tr><th>Priority</th><th>Respond within</th><th>At L1 before L2</th><th>At L2 before L3</th></tr></thead>
        <tbody>
          {PRI.map(p => (
            <tr key={p}>
              <td><b style={{ color: PRI_COL[p] }}>{p}</b></td>
              {['sla', 'toL2', 'toL3'].map(k => (
                <td key={k}><span className="hours-in"><input className="in num" inputMode="numeric" value={m.hours[p][k]} onChange={e => setHour(p, k, e.target.value)} aria-label={`${p} ${k}`} /><i>hours</i></span></td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="f-note">Only people on the Trinize team can be named. A level with nobody named still moves the ticket up and records it in the activity feed.</div>
      <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
        <button className="btn" type="submit" disabled={busy}><Busy busy={busy}>Save matrix</Busy></button>
        <button className="btn ghost" type="button" onClick={closeModal}>Cancel</button>
      </div>
    </form>
  );
}

/** open tickets at each level, split by priority — a stacked bar per level */
function LevelChart({ issues }) {
  const open = issues.filter(i => i.st !== 'Resolved');
  const rows = [1, 2, 3].map(l => ({ l, by: PRI.map(p => open.filter(i => i.level === l && i.pri === p).length) }));
  const max = Math.max(1, ...rows.map(r => r.by.reduce((a, b) => a + b, 0)));
  return (
    <div className="lvl-chart" role="img" aria-label={rows.map(r => `L${r.l}: ${r.by.reduce((a, b) => a + b, 0)} open`).join(', ')}>
      {rows.map(r => {
        const total = r.by.reduce((a, b) => a + b, 0);
        return (
          <div key={r.l} className="lvl-row">
            <span className={'esc-badge l' + r.l}>L{r.l}</span>
            <span className="lvl-track">
              {r.by.map((n, k) => n > 0 && <span key={k} className="lvl-seg" style={{ width: (n / max) * 100 + '%', background: PRI_COL[PRI[k]] }} title={`${n} ${PRI[k]}`} />)}
            </span>
            <b className="num">{total}</b>
          </div>
        );
      })}
      <div className="lvl-legend">{PRI.map(p => <span key={p}><i style={{ background: PRI_COL[p] }} />{p}</span>)}</div>
    </div>
  );
}

/** the matrix at a glance, on the Support issues page */
export function EscalationPanel({ issues }) {
  const { openModal } = usePortal();
  const team = useTeam();
  const nameOf = id => team.find(o => o.id === id)?.name;
  if (!ESCALATION.levels?.length) return null;
  return (
    <div className="grid2" style={{ marginBottom: 14 }}>
      <div className="panel" style={{ marginBottom: 0 }}>
        <div className="panel-h">
          <div><h3>Escalation matrix</h3><div className="p-sub" style={{ marginBottom: 0 }}>Unresolved tickets move up a level when their time runs out</div></div>
          {can('issues') && <button className="btn sm soft" onClick={() => openModal(<EditMatrix team={team} />)}><Pencil size={13} /> Edit</button>}
        </div>
        <div className="esc-ladder">
          {ESCALATION.levels.map(l => (
            <div key={l.level} className="esc-step">
              <span className={'esc-badge l' + l.level}>L{l.level}</span>
              <div>
                <b>{l.name}</b>
                <div className="esc-who">{l.userIds.length ? l.userIds.map(id => <span key={id} className="esc-av" title={nameOf(id) ?? ''}>{nameOf(id) ? initials(nameOf(id)) : '…'}</span>) : <Pill tone="warn">Nobody named</Pill>}</div>
              </div>
              {l.level < 3 && <ArrowUpRight size={14} className="esc-arrow" />}
            </div>
          ))}
        </div>
        <table className="esc-table compact">
          <thead><tr><th>Priority</th><th>Respond</th><th>→ L2</th><th>→ L3</th></tr></thead>
          <tbody>{PRI.map(p => <tr key={p}><td><b style={{ color: PRI_COL[p] }}>{p}</b></td><td>{hrs(ESCALATION.hours[p].sla)}</td><td>{hrs(ESCALATION.hours[p].toL2)}</td><td>+{hrs(ESCALATION.hours[p].toL3)}</td></tr>)}</tbody>
        </table>
      </div>
      <div className="panel" style={{ marginBottom: 0 }}>
        <h3>Open tickets by level</h3>
        <div className="p-sub">Where the unresolved tickets sit on the matrix today</div>
        <LevelChart issues={issues} />
      </div>
    </div>
  );
}

/** in a ticket: its level, when it moves up next, and a button to move it up now */
export function TicketLevel({ i }) {
  const { reload, toast } = usePortal();
  const [reason, setReason] = useState('');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const lvl = ESCALATION.levels?.find(l => l.level === i.level);
  const next = i.nextStepIn;
  const go = async () => {
    if (!(await ask(`Escalate ${i.id ?? 'this request'} to level ${i.level + 1} now?\nThe next level is notified straight away instead of waiting for the timer.`, { confirm: 'Escalate', danger: true }))) return;
    setBusy(true);
    try {
      const t = await live.escalateTicket(i.uid, reason.trim());
      await reload();
      toast(i.id + ' escalated to L' + t.level, ESCALATION.levels.find(l => l.level === t.level)?.name ?? '', 'check_mark_button');
      setOpen(false);
    } catch (e) { toast(e?.message ?? 'Something went wrong.', undefined, 'warning'); } finally { setBusy(false); }
  };
  return (
    <div className="kv esc-kv">
      <span>Escalation</span>
      <b>
        <span className={'esc-badge l' + i.level}>L{i.level}</span> {lvl?.name}
        {i.st !== 'Resolved' && i.level < 3 && next !== null && <i className="a-sub">{next <= 0 ? 'moves up at the next check' : `moves to L${i.level + 1} in ${next < 1 ? 'under an hour' : Math.round(next) + 'h'}`}</i>}
        {i.st !== 'Resolved' && i.level < 3 && can('issues') && (open ? (
          <span className="esc-now">
            <input className="in" value={reason} onChange={e => setReason(e.target.value)} placeholder="Why now? (optional)" maxLength={300} autoFocus />
            <button className="btn sm danger" onClick={go} disabled={busy}>{busy ? 'Escalating…' : 'Escalate to L' + (i.level + 1)}</button>
          </span>
        ) : <button className="btn sm ghost" onClick={() => setOpen(true)}><ArrowUpRight size={13} /> Escalate now</button>)}
      </b>
    </div>
  );
}
