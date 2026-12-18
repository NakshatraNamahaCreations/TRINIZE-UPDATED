import { CalendarPlus, LoaderCircle, MapPin, Plus, Trash2, UserCog } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { addSiteItem, clearSitePlan, removeSiteItem, setSiteDay, setSitePlan, siteBoard, updateSiteItem } from '../lib/live';
import { teamOnly } from '../data/portal';
import { usePortal } from '../store/context';
import { ask } from './Ask';
import { Pill } from './ui';

/* The property manager's weekly on-site visit to one society, managed from the console: who the manager is, the
   regular slot, each visit day and its agenda, residents' requests still waiting, and the visits already made.
   These are the same routes the manager's app uses; check-in and check-out stay with the manager, on site. */

export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** today in India, as the server counts visit days */
export const todayIst = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
export const addDays = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
/** "Fri 18 Dec" */
export const dayLabel = d => { const x = new Date(d + 'T00:00:00Z'); return `${DOW[x.getUTCDay()]} ${x.getUTCDate()} ${MON[x.getUTCMonth()]}`; };
/** "09:30" → "9:30 AM" */
export const hm = t => { if (!t) return ''; const [h, m] = t.split(':').map(Number); return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
const clock = iso => { if (!iso) return ''; const d = new Date(iso); return `${d.getHours() % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')} ${d.getHours() < 12 ? 'AM' : 'PM'}`; };
const far = p => (p?.distance != null ? ` · ${p.distance < 1000 ? p.distance + ' m' : (p.distance / 1000).toFixed(1) + ' km'} from the society` : '');
const onSite = d => d.checkedInAt && !d.checkedOutAt;
const itemTone = s => (s === 'Done' ? 'good' : s === 'Follow-up' ? 'warn' : s === 'Declined' ? 'bad' : 'sky');

/** the society's property manager, and changing who it is */
function ManagerRow({ a, manager, onChanged }) {
  const { vpms, assignManager, go, toast } = usePortal();
  const [busy, setBusy] = useState(false);
  const holder = vpms.find(v => v.societies.some(s => s.id === a.id));
  const current = manager ?? (holder && { id: holder.id, name: holder.name, phone: holder.phone, title: 'Property Manager' });
  const change = async e => {
    const id = e.target.value;
    e.target.value = '';
    const m = vpms.find(v => v.id === id);
    if (!m) return;
    const q = `Make ${m.name} the property manager for ${a.n}?\n` + (current ? `${current.name} stops managing it at once; ` : '') + `${m.name.split(' ')[0]} sees it in their app straight away and runs its visits.`;
    if (!(await ask(q, { confirm: 'Assign' }))) return;
    setBusy(true);
    const failed = await assignManager(m.id, [...new Set([...m.societies.map(s => s.id), a.id])]);
    setBusy(false);
    if (failed) toast(failed, undefined, 'warning');
    else { toast(`${m.name} now manages ${a.n}`, 'Their visits to it show in their app.', 'check_mark_button'); onChanged?.(); }
  };
  const others = vpms.filter(v => v.id !== current?.id);
  return (
    <div className="vis-mgr">
      <div className="mgr-av">{current ? current.name.split(' ').map(w => w[0]).slice(0, 2).join('') : '?'}</div>
      <div style={{ flex: 1, minWidth: 180 }}>
        {current ? <><b>{current.name}</b><span>{current.title} · +91 {current.phone}{(() => { const b = vpms.find(v => v.id === current.id)?.manager; return b ? ` · reports to ${b.name}` : ' · reports to nobody yet'; })()}</span></>
          : <><b>No property manager yet</b><span>Assign one to plan and make the visits.</span></>}
      </div>
      {busy ? <LoaderCircle size={16} className="spin" /> : others.length > 0 && !teamOnly() ? (
        <label className="vis-assign"><UserCog size={14} />
          <select className="in" defaultValue="" onChange={change} aria-label={current ? 'Change the property manager' : 'Assign a property manager'}>
            <option value="" disabled>{current ? 'Change manager…' : 'Assign a manager…'}</option>
            {others.map(v => <option key={v.id} value={v.id}>{v.name}{v.societies.length ? ` · ${v.societies.length} ${v.societies.length === 1 ? 'society' : 'societies'}` : ''}</option>)}
          </select>
        </label>
      ) : null}
      <button className="btn sm ghost" onClick={() => go('managers')}>All managers</button>
    </div>
  );
}

/** the regular weekly slot */
function PlanRow({ plan, run, busy, canPlan }) {
  const [f, setF] = useState(plan ?? { weekday: 6, start: '10:00', end: '13:00' });
  useEffect(() => { if (plan) setF(plan); }, [plan]);
  const changed = !plan || plan.weekday !== +f.weekday || plan.start !== f.start || plan.end !== f.end;
  const save = () => {
    if (f.start >= f.end) return run(() => Promise.reject(new Error('The visit has to end after it starts.')));
    const p = { weekday: +f.weekday, start: f.start, end: f.end };
    return run(aid => setSitePlan(aid, p), {
      q: `${plan ? 'Change' : 'Set'} the regular visit to ${WEEKDAYS[p.weekday]}s, ${hm(p.start)}–${hm(p.end)}?\nResidents see the new day and time in their app.`,
      confirm: plan ? 'Change' : 'Set visit', ok: `Regular visit: ${WEEKDAYS[p.weekday]}s ${hm(p.start)}–${hm(p.end)}`,
    });
  };
  const stop = () => run(aid => clearSitePlan(aid), { q: 'Stop the regular weekly visit?\nVisits already planned with something on them stay; no new weekly ones are added.', confirm: 'Stop visits', danger: true, ok: 'Regular visit stopped' });
  return (
    <div className="vis-plan">
      <div className="vis-plan-now">
        <span>Regular visit</span>
        <b>{plan ? `Every ${WEEKDAYS[plan.weekday]}, ${hm(plan.start)}–${hm(plan.end)}` : 'Not set'}</b>
      </div>
      <div className="vis-plan-form">
        <select className="in" value={f.weekday} onChange={e => setF({ ...f, weekday: e.target.value })} aria-label="Day of the week" disabled={!canPlan}>
          {WEEKDAYS.map((w, i) => <option key={w} value={i}>{w}s</option>)}
        </select>
        <input className="in" type="time" value={f.start} onChange={e => setF({ ...f, start: e.target.value })} aria-label="Starts" disabled={!canPlan} />
        <span className="vis-to">to</span>
        <input className="in" type="time" value={f.end} onChange={e => setF({ ...f, end: e.target.value })} aria-label="Ends" disabled={!canPlan} />
        <button className="btn sm" onClick={save} disabled={busy || !changed || !canPlan}>{plan ? 'Change' : 'Set regular visit'}</button>
        {plan && <button className="btn sm ghost" onClick={stop} disabled={busy}>Stop</button>}
      </div>
    </div>
  );
}

/** something to put on a visit's agenda */
function AddItem({ date, run, busy, onClose }) {
  const [f, setF] = useState({ title: '', kind: 'Inspection', time: '', location: '', issueRef: '' });
  const submit = e => {
    e.preventDefault();
    const title = f.title.trim(), ref = f.issueRef.trim().toUpperCase();
    if (title.length < 3) return run(() => Promise.reject(new Error('Say what is to be done — at least a few words.')));
    if (ref && !/^ISS-\d+$/.test(ref)) return run(() => Promise.reject(new Error('A request number looks like ISS-1053.')));
    const body = { date, title, kind: f.kind, location: f.location.trim(), ...(f.time ? { time: f.time } : {}), ...(ref ? { issueRef: ref } : {}) };
    run(aid => addSiteItem(aid, body), { q: `Add “${title}” to the visit on ${dayLabel(date)}?\nThe property manager sees it on their agenda.`, confirm: 'Add', ok: `Added to ${dayLabel(date)}` }).then(ok => ok && onClose());
  };
  return (
    <form className="vis-add" onSubmit={submit}>
      <input className="in" placeholder="What is to be done, e.g. Check the terrace water tank" value={f.title} onChange={e => setF({ ...f, title: e.target.value })} maxLength={120} autoFocus />
      <select className="in" value={f.kind} onChange={e => setF({ ...f, kind: e.target.value })} aria-label="Kind">
        <option>Inspection</option><option>Meeting</option><option>Follow-up</option>
      </select>
      <input className="in" type="time" value={f.time} onChange={e => setF({ ...f, time: e.target.value })} aria-label="Time (optional)" />
      <input className="in" placeholder="Where (optional)" value={f.location} onChange={e => setF({ ...f, location: e.target.value })} maxLength={120} />
      <input className="in" placeholder="Request no. (optional)" value={f.issueRef} onChange={e => setF({ ...f, issueRef: e.target.value })} maxLength={12} />
      <button className="btn sm" type="submit" disabled={busy}>Add</button>
      <button className="btn sm ghost" type="button" onClick={onClose}>Cancel</button>
    </form>
  );
}

/** one visit still to come (or under way) */
function DayCard({ d, today, run, busy }) {
  const [adding, setAdding] = useState(false);
  const [hours, setHours] = useState(null);
  const live = onSite(d), cancelled = d.status === 'Cancelled';
  const locked = live || !!d.checkedOutAt;
  const saveHours = () => {
    if (hours.start >= hours.end) return run(() => Promise.reject(new Error('The visit has to end after it starts.')));
    run(aid => setSiteDay(aid, d.date, hours), { q: `Change the visit on ${dayLabel(d.date)} to ${hm(hours.start)}–${hm(hours.end)}?`, confirm: 'Change', ok: `${dayLabel(d.date)}: ${hm(hours.start)}–${hm(hours.end)}` }).then(ok => ok && setHours(null));
  };
  const cancel = () => run(aid => setSiteDay(aid, d.date, { status: 'Cancelled' }), {
    q: `Cancel the visit on ${dayLabel(d.date)}?\nResidents’ requests on it go back to the waiting list and those residents are told.`, confirm: 'Cancel visit', cancel: 'Keep it', danger: true, ok: `Visit on ${dayLabel(d.date)} cancelled`,
  });
  const restore = () => run(aid => setSiteDay(aid, d.date, { status: 'Planned' }), { q: `Put the visit on ${dayLabel(d.date)} back on?`, confirm: 'Put back on', ok: `Visit on ${dayLabel(d.date)} is back on` });
  const removeItem = i => run(aid => removeSiteItem(aid, i.id), { q: `Remove “${i.title}” from the visit on ${dayLabel(d.date)}?`, confirm: 'Remove', danger: true, ok: 'Removed from the visit' });
  return (
    <div className={'vis-day' + (cancelled ? ' off' : '') + (live ? ' live' : '')}>
      <div className="vis-day-h">
        <div style={{ flex: 1, minWidth: 160 }}>
          <b>{dayLabel(d.date)}{d.date === today && ' · today'}</b>
          <span>{hm(d.start)}–{hm(d.end)}{!d.id && ' · regular visit'}{d.note ? ' · ' + d.note : ''}</span>
        </div>
        {live ? <Pill tone="good">On site since {clock(d.checkedInAt)}</Pill> : cancelled ? <Pill tone="bad">Cancelled</Pill> : d.checkedOutAt ? <Pill tone="good">Finished</Pill> : <Pill tone="sky">Planned</Pill>}
        {!locked && (
          <div className="row-acts">
            {cancelled ? <button className="btn sm soft" onClick={restore} disabled={busy}>Put back on</button> : <>
              <button className="btn sm soft" onClick={() => setAdding(true)} disabled={busy || adding}><Plus size={13} /> Agenda</button>
              <button className="btn sm ghost" onClick={() => setHours(hours ? null : { start: d.start, end: d.end })} disabled={busy}>Hours</button>
              <button className="btn sm ghost danger-txt" onClick={cancel} disabled={busy}>Cancel</button>
            </>}
          </div>
        )}
      </div>
      {hours && (
        <div className="vis-add">
          <input className="in" type="time" value={hours.start} onChange={e => setHours({ ...hours, start: e.target.value })} aria-label="Starts" />
          <span className="vis-to">to</span>
          <input className="in" type="time" value={hours.end} onChange={e => setHours({ ...hours, end: e.target.value })} aria-label="Ends" />
          <button className="btn sm" onClick={saveHours} disabled={busy}>Save hours</button>
          <button className="btn sm ghost" onClick={() => setHours(null)}>Cancel</button>
        </div>
      )}
      {d.items.length > 0 && (
        <ul className="vis-items">
          {d.items.map(i => (
            <li key={i.id}>
              <span className="vis-time num">{i.time ? hm(i.time) : '—'}</span>
              <span style={{ flex: 1, minWidth: 0 }}>
                <b>{i.title}</b>
                <i>{[i.kind === 'Request' ? 'Resident request' : i.kind, i.ref, i.resident && `${i.resident.name}${i.resident.unit ? ' · ' + i.resident.unit : ''}`, i.location].filter(Boolean).join(' · ')}</i>
              </span>
              <Pill tone={itemTone(i.status)}>{i.status}</Pill>
              {!locked && i.kind !== 'Request' && <button className="icon-act danger" onClick={() => removeItem(i)} disabled={busy} aria-label={'Remove ' + i.title} title="Remove"><Trash2 size={14} /></button>}
            </li>
          ))}
        </ul>
      )}
      {!d.items.length && !cancelled && !adding && <div className="vis-empty">Nothing on the agenda yet — the manager walks the society and takes residents’ requests.</div>}
      {adding && <AddItem date={d.date} run={run} busy={busy} onClose={() => setAdding(false)} />}
    </div>
  );
}

/** a resident's request waiting to be put on a visit */
function RequestRow({ r, days, run, busy }) {
  const open = days.filter(d => d.status === 'Planned' && !d.checkedOutAt);
  const [date, setDate] = useState(open[0]?.date ?? '');
  const put = () => run(aid => updateSiteItem(aid, r.id, { status: 'Scheduled', date }), { q: `Put “${r.title}” on the visit on ${dayLabel(date)}?\n${r.resident ? r.resident.name + ' is told.' : ''}`, confirm: 'Put on visit', ok: `On the visit on ${dayLabel(date)}` });
  const reply = 'This one can’t be taken on a visit — the office will follow it up another way.';
  const decline = () => run(aid => updateSiteItem(aid, r.id, { status: 'Declined', reply }), {
    q: `Decline “${r.title}”?\n${r.resident ? `${r.resident.name} is told: “${reply}”` : 'It comes off the waiting list.'}`, confirm: 'Decline', danger: true, ok: 'Request declined',
  });
  return (
    <li>
      <span style={{ flex: 1, minWidth: 200 }}>
        <b>{r.title}</b>
        <i>{[r.resident && `${r.resident.name}${r.resident.unit ? ' · ' + r.resident.unit : ''}`, r.ref, r.note !== r.title && r.note].filter(Boolean).join(' · ')}</i>
      </span>
      {open.length ? <>
        <select className="in" value={date} onChange={e => setDate(e.target.value)} aria-label="Which visit">
          {open.map(d => <option key={d.date} value={d.date}>{dayLabel(d.date)}</option>)}
        </select>
        <button className="btn sm soft" onClick={put} disabled={busy || !date}>Put on visit</button>
      </> : <span className="vis-empty" style={{ padding: 0 }}>No visit planned to put it on</span>}
      <button className="btn sm ghost danger-txt" onClick={decline} disabled={busy}>Decline</button>
    </li>
  );
}

/** "1 h 25 min" between two instants */
const span = (a, b) => { const m = Math.max(0, Math.round((new Date(b) - new Date(a)) / 60000)); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`; };
const longDay = iso => { const d = new Date(iso); return `${DOW[d.getDay()]} ${d.getDate()} ${MON[d.getMonth()]}, ${clock(iso)}`; };

/** where the phone was at check-in or check-out, with a link to the map */
function Place({ label, at, p }) {
  return (
    <div className="kv">
      <span>{label}</span>
      <b>{at ? clock(at) : '—'}{p && <>{p.distance != null && <> · {p.distance < 1000 ? p.distance + ' m' : (p.distance / 1000).toFixed(1) + ' km'} from the society</>}{p.accuracy != null && <> · GPS ±{p.accuracy} m</>}{' · '}
        <a href={`https://www.google.com/maps?q=${p.lat},${p.lng}`} target="_blank" rel="noopener noreferrer">Map</a></>}
        {at && !p && ' · no location recorded'}</b>
    </div>
  );
}

/** a visit already made, or one that came and went without a record — opens to its full details */
function PastRow({ d }) {
  const [open, setOpen] = useState(false);
  const done = d.items.filter(i => i.status === 'Done').length;
  return (
    <div className={'vis-past' + (open ? ' open' : '')}>
      <button className="vis-day-h vis-past-h" onClick={() => setOpen(!open)} aria-expanded={open}>
        <div style={{ flex: 1, minWidth: 160 }}>
          <b>{dayLabel(d.date)}</b>
          <span>{d.checkedInAt ? <>In {clock(d.checkedInAt)}{far(d.checkInPlace)}{d.checkedOutAt && <> · out {clock(d.checkedOutAt)}{far(d.checkOutPlace)}</>}</> : `${hm(d.start)}–${hm(d.end)} · no check-in recorded`}</span>
        </div>
        {d.status === 'Cancelled' ? <Pill tone="bad">Cancelled</Pill>
          : d.checkedOutAt ? <Pill tone="good">Visited{d.items.length ? ` · ${done}/${d.items.length} done` : ''}</Pill>
          : d.status === 'Done' ? <Pill tone="good">Marked done</Pill>
          : <Pill tone="warn">Not recorded</Pill>}
        <span className="vis-more">{open ? 'Hide' : 'Details'}</span>
      </button>
      {!open && d.checkedOutAt && d.report && <div className="vis-report vis-clip">{d.report}</div>}
      {open && (
        <div className="vis-detail">
          <div className="kv"><span>Planned for</span><b>{hm(d.start)}–{hm(d.end)}</b></div>
          {d.checkedInAt ? <>
            <Place label="Checked in" at={d.checkedInAt} p={d.checkInPlace} />
            <Place label="Checked out" at={d.checkedOutAt} p={d.checkOutPlace} />
            {d.checkedOutAt && <div className="kv"><span>Time on site</span><b>{span(d.checkedInAt, d.checkedOutAt)}</b></div>}
          </> : <div className="kv"><span>Check-in</span><b>{d.status === 'Cancelled' ? 'Visit was cancelled' : 'The manager didn’t check in'}</b></div>}
          {d.note && <div className="kv"><span>Note</span><b>{d.note}</b></div>}

          <div className="vis-detail-h">Agenda</div>
          {d.items.length ? (
            <ul className="vis-items">
              {d.items.map(i => (
                <li key={i.id}>
                  <span className="vis-time num">{i.time ? hm(i.time) : '—'}</span>
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <b>{i.title}</b>
                    <i>{[i.kind === 'Request' ? 'Resident request' : i.kind, i.ref, i.resident && `${i.resident.name}${i.resident.unit ? ' · ' + i.resident.unit : ''}`, i.location].filter(Boolean).join(' · ')}</i>
                    {i.note && <i>Asked: {i.note}</i>}
                    {i.reply && <i>Manager: {i.reply}</i>}
                  </span>
                  <Pill tone={itemTone(i.status)}>{i.status === 'Scheduled' ? 'Not reached' : i.status}</Pill>
                </li>
              ))}
            </ul>
          ) : <div className="vis-empty">Nothing was on the agenda.</div>}

          {d.checkedOutAt && <>
            <div className="vis-detail-h">Report {d.reportPublishedAt ? <em>sent {longDay(d.reportPublishedAt)}</em> : d.reportPublishedAt === null ? <em>draft — not sent yet</em> : null}</div>
            <div className="vis-report">{d.report || <em>No report written.</em>}</div>
          </>}
        </div>
      )}
    </div>
  );
}

/** the whole panel for one society */
export function SiteVisits({ a, compact = false }) {
  const { toast } = usePortal();
  const [board, setBoard] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [extra, setExtra] = useState(null);
  /** earlier visits, four weeks at a time, from before the board's first day */
  const [older, setOlder] = useState({ days: [], from: null, loading: false, none: false });
  const today = todayIst();

  const suspended = a.state === 'Suspended';
  const load = useCallback(async () => {
    if (suspended) return;
    try { setBoard(await siteBoard(a.id, addDays(todayIst(), -28), 56)); setError(''); }
    catch (e) { setError(e?.message ?? 'The visits could not be loaded.'); }
  }, [a.id, suspended]);
  useEffect(() => { setBoard(null); setOlder({ days: [], from: null, loading: false, none: false }); load(); }, [load]);
  const loadOlder = async () => {
    const to = older.from ?? addDays(todayIst(), -28), from = addDays(to, -28);
    setOlder(o => ({ ...o, loading: true }));
    try {
      const b = await siteBoard(a.id, from, 28);
      const got = b.days.filter(d => d.date >= from && d.date < to).reverse();
      setOlder(o => ({ days: [...o.days, ...got], from, loading: false, none: !got.length }));
    } catch (e) { toast(e?.message ?? 'Couldn’t load earlier visits.', undefined, 'warning'); setOlder(o => ({ ...o, loading: false })); }
  };

  /** every change: confirm, do it, say so, and read the board again. Resolves true when it went through. */
  const run = useCallback(async (fn, o = {}) => {
    if (o.q && !(await ask(o.q, { confirm: o.confirm, cancel: o.cancel, danger: o.danger }))) return false;
    setBusy(true);
    try {
      await fn(a.id);
      if (o.ok) toast(o.ok, a.n, 'check_mark_button');
      await load();
      return true;
    } catch (e) {
      toast(e?.message ?? 'That didn’t go through.', undefined, 'warning');
      return false;
    } finally { setBusy(false); }
  }, [a.id, a.n, load, toast]);

  const addExtra = e => {
    e.preventDefault();
    if (!extra.date || extra.date < today) return run(() => Promise.reject(new Error('Pick today or a later day.')));
    if (extra.start >= extra.end) return run(() => Promise.reject(new Error('The visit has to end after it starts.')));
    run(aid => setSiteDay(aid, extra.date, { start: extra.start, end: extra.end, status: 'Planned' }), {
      q: `Add a visit on ${dayLabel(extra.date)}, ${hm(extra.start)}–${hm(extra.end)}?\nThe property manager and residents see it in their app.`, confirm: 'Add visit', ok: `Visit added on ${dayLabel(extra.date)}`,
    }).then(ok => ok && setExtra(null));
  };

  if (suspended) return <div className="panel" id="visits"><h3>On-site visits</h3><div className="p-sub" style={{ marginBottom: 0 }}>The subscription is suspended, so visits are paused. They can be planned again once it is restored.</div></div>;
  if (error && !board) return <div className="panel" id="visits"><h3>On-site visits</h3><div className="form-alert bad" role="alert">{error}</div><button className="btn sm ghost" onClick={load}>Try again</button></div>;
  if (!board) return <div className="panel" id="visits"><h3>On-site visits</h3><div className="p-sub"><LoaderCircle size={14} className="spin" /> Loading the visits…</div></div>;

  const upcoming = board.days.filter(d => d.date >= today || onSite(d));
  const past = [...board.days.filter(d => d.date < today && !onSite(d)).reverse(), ...older.days];
  const shownPast = compact ? past.slice(0, 3) : past;

  return (
    <div className="panel" id="visits" style={{ scrollMarginTop: 90 }}>
      <div className="panel-h">
        <div>
          <h3>On-site visits</h3>
          <div className="p-sub" style={{ marginBottom: 0 }}>The property manager’s weekly visit: plan it here or in their app. They check in and out on site{board.site ? ', within 100 m of the society' : ''}; their report comes to the account owner.</div>
        </div>
      </div>
      {!board.site && <div className="callout warn" style={{ marginBottom: 12 }}><MapPin size={16} /><div><b>The society’s location isn’t set.</b> The manager can’t check in to a visit until it is — set it under Society location.</div></div>}

      <ManagerRow a={a} manager={board.manager} onChanged={load} />
      {!board.manager && <div className="vis-empty">Assign a property manager first — visits are planned for them, so the regular visit and new visits are locked until then.</div>}
      <PlanRow plan={board.plan} run={run} busy={busy} canPlan={!!board.manager} />

      <div className="vis-sec">
        <div className="vis-sec-h">
          <b>Coming up</b><span>next four weeks</span>
          {!extra && board.manager && <button className="btn sm soft" onClick={() => setExtra({ date: addDays(today, 1), start: board.plan?.start ?? '10:00', end: board.plan?.end ?? '12:00' })}><CalendarPlus size={13} /> Add a visit</button>}
        </div>
        {extra && (
          <form className="vis-add" onSubmit={addExtra}>
            <input className="in" type="date" min={today} value={extra.date} onChange={e => setExtra({ ...extra, date: e.target.value })} aria-label="Day" />
            <input className="in" type="time" value={extra.start} onChange={e => setExtra({ ...extra, start: e.target.value })} aria-label="Starts" />
            <span className="vis-to">to</span>
            <input className="in" type="time" value={extra.end} onChange={e => setExtra({ ...extra, end: e.target.value })} aria-label="Ends" />
            <button className="btn sm" type="submit" disabled={busy}>Add visit</button>
            <button className="btn sm ghost" type="button" onClick={() => setExtra(null)}>Cancel</button>
          </form>
        )}
        {upcoming.length ? upcoming.map(d => <DayCard key={d.date} d={d} today={today} run={run} busy={busy} />)
          : <div className="vis-empty">No visits in the next four weeks. Set a regular visit above, or add one.</div>}
      </div>

      {board.requests.length > 0 && (
        <div className="vis-sec">
          <div className="vis-sec-h"><b>Residents’ requests waiting</b><span>{board.requests.length} not on a visit yet</span></div>
          <ul className="vis-items vis-reqs">{board.requests.map(r => <RequestRow key={r.id} r={r} days={upcoming} run={run} busy={busy} />)}</ul>
        </div>
      )}

      <div className="vis-sec">
        <div className="vis-sec-h"><b>Past visits</b><span>{older.from ? `since ${dayLabel(older.from)}` : 'last four weeks'} · open one for its details</span></div>
        {shownPast.length ? shownPast.map(d => <PastRow key={d.date} d={d} />) : <div className="vis-empty">No visits in the last four weeks.</div>}
        {compact && past.length > shownPast.length && <div className="vis-empty">{past.length - shownPast.length} more on the Visits &amp; planning page.</div>}
        {!compact && (older.none ? <div className="vis-empty">No visits before {dayLabel(older.from)}.</div>
          : <button className="btn sm ghost" onClick={loadOlder} disabled={older.loading}>{older.loading ? <><LoaderCircle size={13} className="spin" /> Loading…</> : 'Show four weeks earlier'}</button>)}
      </div>
    </div>
  );
}
