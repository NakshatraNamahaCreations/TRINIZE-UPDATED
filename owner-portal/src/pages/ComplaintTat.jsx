import { ArrowRight, CircleAlert, RotateCcw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { PageHead, Pill } from '../components/ui';
import { can } from '../data/portal';
import * as live from '../lib/live';
import { usePortal } from '../store/context';
import { Alert, Busy } from './AccountActions';

/* The complaints TAT ladder: how long a resident's complaint may sit untouched with the society's property manager (L1)
   before it climbs to a Trinize manager (L2) and then to the COO (L3, "SLA breached"). The clock stops once action is
   underway. Edited here; the server moves the complaints and sends the emails. Connected mode only. */

const L1_NAME = 'Property Manager';
const DESC = {
  1: 'First point of responsibility. Review the complaint, acknowledge it and initiate action.',
  2: 'Must follow up with the Property Manager, verify the issue status and ensure action is underway.',
  3: 'Receives an automatic escalation notification for management intervention.',
};
const DEFAULTS = { hours: { l1: 3, l2: 5 }, levels: [{ level: 2, name: 'Manager', userIds: [] }, { level: 3, name: 'Chief Operating Officer (COO)', userIds: [] }] };

const hours = n => n + (n === 1 ? ' hour' : ' hours');
const okHours = v => Number.isInteger(v) && v >= 1 && v <= 168;
/** "3h ago", "yesterday", "on 12 Nov 2026" — to follow "raised" */
const when = iso => { const a = live.ago(iso); return a === 'Just now' ? 'just now' : a === 'Yesterday' ? 'yesterday' : a.endsWith(' ago') ? a : 'on ' + a; };
/** the settings as the form holds them: hours may be '' while someone is typing */
const toForm = s => ({
  l1: s?.hours?.l1 ?? DEFAULTS.hours.l1,
  l2: s?.hours?.l2 ?? DEFAULTS.hours.l2,
  levels: [2, 3].map(n => {
    const l = s?.levels?.find(x => x.level === n) ?? DEFAULTS.levels.find(x => x.level === n);
    return { level: n, name: l.name, userIds: [...(l.userIds ?? [])] };
  }),
});
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** the three rungs, in their colours, with the hours each one gets */
function Ladder({ l1, l2, names }) {
  const steps = [
    { level: 1, name: L1_NAME, when: `0–${hours(l1)}` },
    { level: 2, name: names[2], when: `Next ${hours(l2)}` },
    { level: 3, name: names[3], when: `At ${hours(l1 + l2)}` },
  ];
  return (
    <div className="tat-ladder">
      {steps.map(s => (
        <div key={s.level} className={'tat-step l' + s.level}>
          <div className="tat-step-h">
            <span className={'tat-chip l' + s.level}>LEVEL {s.level}</span>
            <span className="tat-when">{s.when}</span>
          </div>
          <b>{s.name}</b>
          <p>{DESC[s.level]}</p>
          {s.level === 3 && <Pill tone="bad">Marked “SLA breached”</Pill>}
          {s.level < 3 && <ArrowRight size={14} className="tat-arrow" aria-hidden="true" />}
        </div>
      ))}
    </div>
  );
}

export function ComplaintTat() {
  const { go, toast } = usePortal();
  const [saved, setSaved] = useState(null);
  const [escalated, setEscalated] = useState(null);
  const [f, setF] = useState(null);
  const [missing, setMissing] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [team, setTeam] = useState([]);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const editable = can('issues');

  const load = useCallback((keepForm = false) => live.tat().then(r => {
    setLoadError(''); setMissing(false);
    setSaved(toForm(r.settings));
    setEscalated(r.escalated ?? []);
    if (!keepForm) setF(toForm(r.settings));
  }).catch(e => {
    // an older server has no /v1/ops/tat: say so instead of failing
    if (e?.status === 404) setMissing(true);
    else setLoadError(e?.message ?? 'Couldn’t load the complaints TAT.');
  }), []);
  useEffect(() => { void load(); live.operators().then(setTeam).catch(() => {}); }, [load]);

  const setHour = (k, v) => { const d = v.replace(/\D/g, ''); setF(x => ({ ...x, [k]: d === '' ? '' : Math.min(168, Number(d)) })); };
  const setLevel = (n, patch) => setF(x => ({ ...x, levels: x.levels.map(l => (l.level === n ? { ...l, ...patch } : l)) }));
  const toggle = (n, id) => {
    const l = f.levels.find(x => x.level === n);
    setLevel(n, { userIds: l.userIds.includes(id) ? l.userIds.filter(u => u !== id) : [...l.userIds, id] });
  };

  const save = async e => {
    e.preventDefault();
    const err = !okHours(f.l1) || !okHours(f.l2) ? 'Each time limit must be a whole number of hours, from 1 to 168.'
      : f.levels.some(l => l.name.trim().length < 2) ? 'Give Level 2 and Level 3 a name (at least 2 characters).'
      : f.levels.some(l => l.userIds.length > 20) ? 'Name at most 20 people at a level.' : '';
    setError(err);
    if (err || busy) return;
    setBusy(true);
    // someone named earlier who has since left the team can't be picked again, and would make the save fail
    const known = id => !team.length || team.some(o => o.id === id);
    try {
      const body = { hours: { l1: f.l1, l2: f.l2 }, levels: f.levels.map(l => ({ level: l.level, name: l.name.trim(), userIds: l.userIds.filter(known) })) };
      const s = await live.saveTat(body);
      setSaved(toForm(s)); setF(toForm(s));
      toast('Complaints TAT saved', `Level 2 after ${hours(s.hours.l1)}, Level 3 at ${hours(s.hours.l1 + s.hours.l2)}. The next escalation check uses it.`, 'check_mark_button');
      void load(true);
    } catch (e2) { setError(e2?.message ?? 'Something went wrong.'); } finally { setBusy(false); }
  };

  const head = (
    <PageHead crumb="Delivery" title="Complaints TAT">
      How long a resident’s complaint may wait for action before it climbs the ladder. It starts with the society’s own Property Manager;
      if nothing has happened when the time runs out it moves to Level 2, then Level 3, and everyone named at the new level is emailed.
      The clock stops as soon as action is underway: a vendor assigned, work started, a site visit planned, or the complaint fixed or closed.
    </PageHead>
  );

  if (missing) {
    return (
      <>
        {head}
        <div className="form-alert" role="status" style={{ background: 'var(--warn-bg)', color: 'var(--warn)' }}>
          <CircleAlert size={16} />
          <span>This server doesn’t offer the complaints TAT yet. Once the API is updated, the ladder and the escalated complaints appear here.</span>
        </div>
      </>
    );
  }

  // the ladder previews what is being typed; a field left empty shows the saved figure meanwhile
  const shown = f && saved ? {
    l1: okHours(f.l1) ? f.l1 : saved.l1,
    l2: okHours(f.l2) ? f.l2 : saved.l2,
    names: Object.fromEntries(f.levels.map(l => [l.level, l.name.trim() || saved.levels.find(x => x.level === l.level).name])),
  } : null;
  const dirty = f && saved && !same(f, saved);

  return (
    <>
      {head}
      {loadError && (
        <div className="form-alert bad" role="alert" style={{ marginBottom: 14 }}>
          <CircleAlert size={16} /><span>{loadError}</span>
          <button className="btn sm ghost" style={{ marginLeft: 'auto' }} onClick={() => void load()}>Try again</button>
        </div>
      )}
      {!f && !loadError && <div className="p-sub" role="status">Loading the complaints TAT…</div>}

      {f && <>
        <div className="panel">
          <h3>Escalation ladder</h3>
          <div className="p-sub">What happens to a complaint nobody acts on</div>
          <Ladder {...shown} />
        </div>

        <form className="panel tat-form" onSubmit={save} noValidate>
          <div className="panel-h">
            <div><h3>Time limits and people</h3><div className="p-sub" style={{ marginBottom: 0 }}>{editable ? 'Changes apply to the next escalation check' : 'Only someone whose role holds Support issues can change these'}</div></div>
          </div>
          <Alert>{error}</Alert>
          <fieldset disabled={!editable || busy} className="tat-fields">
            <div className="tat-level-edit l1">
              <div className="tat-lvl-h"><span className="tat-chip l1">L1</span><b>Property Manager</b><i>the society’s own manager</i></div>
              <label className="fl tat-hours">Time with the Property Manager
                <span className="hours-in"><input className="in num" inputMode="numeric" value={f.l1} onChange={e => setHour('l1', e.target.value)} aria-label="Level 1 hours" /><i>hours (1–168)</i></span>
              </label>
            </div>
            {f.levels.map(l => (
              <div key={l.level} className={'tat-level-edit l' + l.level}>
                <div className="tat-lvl-h">
                  <span className={'tat-chip l' + l.level}>L{l.level}</span>
                  <input className="in" value={l.name} onChange={e => setLevel(l.level, { name: e.target.value })} maxLength={60} aria-label={`Level ${l.level} name`} />
                </div>
                {l.level === 2
                  ? <label className="fl tat-hours">Further time at Level 2
                      <span className="hours-in"><input className="in num" inputMode="numeric" value={f.l2} onChange={e => setHour('l2', e.target.value)} aria-label="Level 2 hours" /><i>hours (1–168)</i></span>
                    </label>
                  : <div className="tat-at">Reached at <b>{hours(shown.l1 + shown.l2)}</b> · the complaint is marked “SLA breached”</div>}
                <div className="tat-people-l">People to email</div>
                <div className="esc-people">
                  {team.map(o => (
                    <label key={o.id} className={'chip-check' + (l.userIds.includes(o.id) ? ' on' : '')}>
                      <input type="checkbox" checked={l.userIds.includes(o.id)} onChange={() => toggle(l.level, o.id)} />{o.name}
                    </label>
                  ))}
                  {!team.length && <span className="tat-muted">Loading the team…</span>}
                </div>
              </div>
            ))}
          </fieldset>
          <div className="f-note">Only people on the Trinize team can be named, up to 20 at a level. A level with nobody named still moves the complaint up and records it, but nobody is emailed.</div>
          {editable && (
            <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
              <button className="btn" type="submit" disabled={busy || !dirty}><Busy busy={busy}>Save TAT</Busy></button>
              {dirty && <button className="btn ghost" type="button" disabled={busy} onClick={() => { setF(saved); setError(''); }}><RotateCcw size={13} /> Undo changes</button>}
            </div>
          )}
        </form>

        <div className="panel" style={{ marginBottom: 0 }}>
          <h3>Escalated now</h3>
          <div className="p-sub">Complaints at Level 2 or 3 that are still waiting for action, highest level first</div>
          {escalated?.length ? (
            <div className="tat-list">
              {escalated.map(c => (
                <div key={c.associationId + c.ref} className="tat-row">
                  <span className={'tat-badge l' + c.level}>L{c.level} · {c.name}</span>
                  <div className="tat-row-main">
                    <b><span className="num">{c.ref}</span> · {c.title}</b>
                    <span>
                      <button type="button" className="tat-link" onClick={() => go('a360', c.associationId)}>{c.society}</button>
                      {' · '}{c.status} · raised {when(c.raisedAt)}{c.since ? ` · reached L${c.level} ${when(c.since)}` : ''}
                    </span>
                  </div>
                  <div className="tat-row-tags">
                    <Pill tone={c.priority === 'High' ? 'bad' : 'dim'}>{c.priority}</Pill>
                    {c.level >= 3 && <Pill tone="bad">SLA breached</Pill>}
                  </div>
                </div>
              ))}
            </div>
          ) : <div className="tat-empty">No complaint is escalated right now. Every open complaint is with its Property Manager or already has action underway.</div>}
        </div>
      </>}
    </>
  );
}
