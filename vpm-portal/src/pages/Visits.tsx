import {
  ArrowLeft, ArrowUUpLeft, ClipboardText, Check, CalendarPlus, DeviceMobile, Flag, MapPin, PencilSimple, Plus, Trash, Wrench, X, ArrowBendDownRight,
} from '@phosphor-icons/react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useWs } from '../auth/Workspace';
import { SocietyField, useDefaultAid } from '../components/NewRequest';
import { attempt, Chip, confirmBox, Empty, Failed, Kpi, Loading, Modal } from '../components/ui';
import { invalidate, type In } from '../lib/cache';
import { clock, dayOf, hhmm, longDay, plural, shortDay, todayYmd, when, ymd } from '../lib/format';
import { useBoard, useBoards } from '../lib/hooks';
import {
  addSiteItem, checkOut, removeSiteItem, saveReport, savePlan, setDay, updateSiteItem, type SiteBoard, type SiteDay, type SiteItem, type SiteKind,
} from '../lib/vpm';

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const changed = () => invalidate('board', 'me', 'issues', 'audit');
const crumb = (society: string, date: string) => ({ state: { crumb: `${society}, ${shortDay(dayOf(date))}` } });
const monday = (d: Date) => { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
const hoursOf = (d: SiteDay) => {
  if (!d.checkedInAt) return 0;
  const end = d.checkedOutAt ? new Date(d.checkedOutAt).getTime() : Date.now();
  return Math.max(0, (end - new Date(d.checkedInAt).getTime()) / 3600e3);
};

export function Visits() {
  const { me, scope } = useWs();
  const boards = useBoards();
  const go = useNavigate();
  const [params, setParams] = useSearchParams();
  const [dialog, setDialog] = useState<null | 'item' | 'extra' | { plan: In<SiteBoard> }>(null);
  useEffect(() => { if (params.get('new') === '1') { setDialog('item'); setParams({}, { replace: true }); } }, [params, setParams]);
  const today = todayYmd();
  const thisWeek = monday(new Date());
  const weeks = [0, 1].map(w => Array.from({ length: 7 }, (_, i) => { const d = new Date(thisWeek); d.setDate(d.getDate() + w * 7 + i); return ymd(d); }));
  const all = boards.data ?? [];
  const dayRows = (date: string) => all.flatMap(b => b.days.filter(d => d.date === date).map(d => ({ b, d })));
  const past = all.flatMap(b => b.days.filter(d => d.checkedOutAt || (d.date < today && d.status !== 'Cancelled')).map(d => ({ b, d }))).sort((a, b) => b.d.date.localeCompare(a.d.date));
  const requests = all.flatMap(b => b.requests.filter(r => r.status === 'Requested').map(r => ({ b, r })));
  const band = me?.band ?? { min: 9, max: 12 };
  const week = me?.week;

  return (
    <>
      <div className="page-head">
        <div className="t"><h1>Visits</h1><p>Your on-site visits to {scope.length === 1 ? scope[0]!.name : 'each society'}: the plan, the checklist, and the report your manager gets.</p></div>
        <button className="btn" onClick={() => setDialog('extra')}><CalendarPlus size={17} />Schedule an extra visit</button>
        <button className="btn primary" onClick={() => setDialog('item')}><Plus size={16} weight="bold" />Add to a visit</button>
      </div>
      <div className="notice" style={{ marginBottom: 16 }}><DeviceMobile size={20} /><span>Check-in and check-out are confirmed by your phone’s location at the society, so they happen in the Trinize app. Everything else — the plan, the checklist and the report — you can do here.</span></div>

      <div className="grid g4">
        <Kpi icon={<MapPin size={17} />} label="On site this week" value={week ? <>{week.hours}<small> of {band.max} h</small></> : '—'} sub={`Plan: ${band.min}–${band.max} h a week · ${plural(week?.visits ?? 0, 'visit')}`}>
          <div className="bar" style={{ marginBottom: 8 }}><i style={{ width: `${Math.min(100, ((week?.hours ?? 0) / band.max) * 100)}%` }} /></div>
        </Kpi>
        <Kpi label="Visits this week" value={weeks[0]!.reduce((n, d) => n + dayRows(d).filter(x => x.d.status !== 'Cancelled').length, 0)} sub="planned, across your societies" />
        <Kpi label="Visit requests" value={requests.length} sub="from residents, to answer" alert={requests.length > 0} />
        <Kpi label="Reports not sent" value={past.filter(x => x.d.checkedOutAt && !x.d.reportPublishedAt).length} sub="finished visits with a draft report" />
      </div>

      {boards.error && <div className="mt"><Failed error={boards.error} retry={boards.reload} /></div>}
      {!boards.data && !boards.error && <div className="mt"><Loading rows={2} h={160} /></div>}
      {boards.data && (
        <>
          {weeks.map((w, wi) => (
            <div key={wi} className="card card-pad mt">
              <div className="card-h"><h2>{wi === 0 ? 'This week' : 'Next week'}</h2><span className="aside">{shortDay(dayOf(w[0]!))} – {shortDay(dayOf(w[6]!))}</span></div>
              <div className="week">
                {w.map(date => (
                  <div key={date} className={'day' + (date === today ? ' today' : '')}>
                    <div className="d">{WEEKDAYS[dayOf(date).getDay()]!.slice(0, 3)}<b>{dayOf(date).getDate()}</b></div>
                    {dayRows(date).map(({ b, d }) => {
                      const cls = d.status === 'Cancelled' ? 'off' : d.checkedOutAt ? 'done' : d.checkedInAt ? 'now' : '';
                      return (
                        <button key={b.aid} className={'vblock ' + cls} onClick={() => go(`/visits/${b.aid}/${d.date}`, crumb(b.society, d.date))}>
                          {b.society}<div style={{ fontWeight: 500 }}>{hhmm(d.start)}–{hhmm(d.end)}{d.items.length ? ` · ${d.items.length} items` : ''}</div>
                        </button>
                      );
                    })}
                  </div>
                ))}
              </div>
            </div>
          ))}

          <div className="split mt">
            <div className="card card-pad">
              <div className="card-h"><h2>Residents’ visit requests</h2><span className="aside">asked to be looked at on a visit</span></div>
              {!requests.length ? <Empty title="No requests waiting" /> : (
                <div className="list">{requests.map(({ b, r }) => <VisitRequest key={r.id} b={b} r={r} />)}</div>
              )}
            </div>
            <div className="card card-pad">
              <div className="card-h"><h2>Regular visit</h2></div>
              <div className="list">
                {all.map(b => (
                  <div key={b.aid} className="li">
                    <div className="body"><div className="title">{b.society}</div><div className="sub">{b.plan ? `Every ${WEEKDAYS[b.plan.weekday]}, ${hhmm(b.plan.start)} to ${hhmm(b.plan.end)}` : 'Not set yet'}{b.site ? '' : ' · location not set by Trinize'}</div></div>
                    <button className="btn sm" onClick={() => setDialog({ plan: b })}><PencilSimple size={15} />{b.plan ? 'Change' : 'Set'}</button>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="card card-pad mt">
            <div className="card-h"><h2>Past visits</h2><span className="aside">last two weeks</span></div>
            {!past.length ? <Empty title="No visits yet" /> : (
              <table className="table">
                <thead><tr><th>Visit</th>{scope.length > 1 && <th>Society</th>}<th>On site</th><th>Checklist</th><th>Report</th></tr></thead>
                <tbody>
                  {past.map(({ b, d }) => (
                    <tr key={b.aid + d.date} className="click" onClick={() => go(`/visits/${b.aid}/${d.date}`, crumb(b.society, d.date))}>
                      <td className="title">{shortDay(dayOf(d.date))}, {hhmm(d.start)}</td>
                      {scope.length > 1 && <td>{b.society}</td>}
                      <td className="muted">{d.checkedInAt ? `${clock(new Date(d.checkedInAt))}${d.checkedOutAt ? '–' + clock(new Date(d.checkedOutAt)) : ' · not checked out'} · ${hoursOf(d).toFixed(1)} h` : d.status === 'Cancelled' ? 'Cancelled' : 'Not visited'}</td>
                      <td className="muted">{d.items.filter(i => i.status === 'Done').length} of {d.items.length} done</td>
                      <td>{d.reportPublishedAt ? <Chip tone="green">Sent {shortDay(new Date(d.reportPublishedAt))}</Chip> : d.checkedOutAt ? <Chip tone="amber">Draft, not sent</Chip> : d.checkedInAt ? <Chip tone="blue">Open</Chip> : <span className="muted">—</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}
      {dialog === 'item' && <ItemDialog onClose={() => setDialog(null)} />}
      {dialog === 'extra' && <ExtraDialog onClose={() => setDialog(null)} />}
      {dialog && typeof dialog === 'object' && <PlanDialog b={dialog.plan} onClose={() => setDialog(null)} />}
    </>
  );
}

/** a resident asked for something to be looked at: put it on a visit, or say no */
function VisitRequest({ b, r }: { b: In<SiteBoard>; r: SiteItem }) {
  const days = b.days.filter(d => d.status === 'Planned' && !d.checkedOutAt && d.date >= b.today);
  const [date, setDate] = useState(days[0]?.date ?? '');
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState(false);
  const act = async (o: Parameters<typeof updateSiteItem>[2], ok: string) => { setBusy(true); if (await attempt(() => updateSiteItem(b.aid, r.id, o), ok)) changed(); setBusy(false); };
  return (
    <div className="li" style={{ alignItems: 'flex-start' }}>
      <div className="body">
        <div className="title">{r.title}</div>
        <div className="sub">{b.society}{r.resident ? ` · ${r.resident.name}${r.resident.unit ? ', ' + r.resident.unit : ''}` : ''}{r.ref ? ` · ${r.ref}` : ''} · asked {when(r.createdAt)}</div>
        {r.note && <div className="small mt-s">“{r.note}”</div>}
        <div className="row wrap mt-s">
          {days.length ? (
            <select className="select" style={{ width: 200, height: 32 }} value={date} onChange={e => setDate(e.target.value)}>{days.map(d => <option key={d.date} value={d.date}>{shortDay(dayOf(d.date))}, {hhmm(d.start)}</option>)}</select>
          ) : <span className="small muted">No visit planned yet</span>}
          <input className="input" style={{ height: 32, flex: 1, minWidth: 160 }} placeholder="Reply to the resident (optional)" value={reply} onChange={e => setReply(e.target.value)} maxLength={300} />
          <button className="btn sm primary" disabled={busy || !date} onClick={async () => { if (await confirmBox('Put this request on the visit?\nThe resident is told when you’ll come.', { confirm: 'Put on visit' })) void act({ status: 'Scheduled', date, reply: reply || undefined }, 'Put on the visit — the resident is told'); }}>Put on visit</button>
          <button className="btn sm danger" disabled={busy} onClick={async () => { if (await confirmBox('Decline this visit request?\nThe resident is told.', { confirm: 'Decline', danger: true })) void act({ status: 'Declined', reply: reply || undefined }, 'Declined — the resident is told'); }}>Decline</button>
        </div>
      </div>
    </div>
  );
}

function PlanDialog({ b, onClose }: { b: In<SiteBoard>; onClose: () => void }) {
  const [weekday, setWeekday] = useState(b.plan?.weekday ?? 1);
  const [start, setStart] = useState(b.plan?.start ?? '09:00');
  const [end, setEnd] = useState(b.plan?.end ?? '12:00');
  const [busy, setBusy] = useState(false);
  const save = async () => { setBusy(true); if (await attempt(() => savePlan(b.aid, { weekday, start, end }), 'Regular visit saved')) { changed(); onClose(); } setBusy(false); };
  return (
    <Modal title={`Regular visit · ${b.society}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy || start >= end} onClick={() => void save()}>Save</button></>}>
      <div className="form">
        <label className="field"><span>Day</span><select className="select" value={weekday} onChange={e => setWeekday(Number(e.target.value))}>{WEEKDAYS.map((d, i) => <option key={d} value={i}>Every {d}</option>)}</select></label>
        <div className="two">
          <label className="field"><span>From</span><input className="input" type="time" value={start} onChange={e => setStart(e.target.value)} /></label>
          <label className="field"><span>To</span><input className="input" type="time" value={end} onChange={e => setEnd(e.target.value)} /></label>
        </div>
        <p className="small muted" style={{ margin: 0 }}>Residents see this as your weekly visit. Your plan is {9}–{12} hours on site a week across your societies.</p>
      </div>
    </Modal>
  );
}

function ExtraDialog({ onClose }: { onClose: () => void }) {
  const [aid, setAid] = useState(useDefaultAid());
  const [date, setDate] = useState(todayYmd());
  const [start, setStart] = useState('10:00');
  const [end, setEnd] = useState('12:00');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => { setBusy(true); if (await attempt(() => setDay(aid, date, { status: 'Planned', start, end, note: note.trim() || undefined }), 'Visit scheduled')) { changed(); onClose(); } setBusy(false); };
  return (
    <Modal title="Schedule an extra visit" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy || !aid || start >= end || date < todayYmd()} onClick={() => void save()}>Schedule</button></>}>
      <div className="form">
        <SocietyField value={aid} onChange={setAid} />
        <label className="field"><span>Date</span><input className="input" type="date" min={todayYmd()} value={date} onChange={e => setDate(e.target.value)} /></label>
        <div className="two">
          <label className="field"><span>From</span><input className="input" type="time" value={start} onChange={e => setStart(e.target.value)} /></label>
          <label className="field"><span>To</span><input className="input" type="time" value={end} onChange={e => setEnd(e.target.value)} /></label>
        </div>
        <label className="field"><span>Why (optional)</span><input className="input" value={note} onChange={e => setNote(e.target.value)} maxLength={300} placeholder="e.g. Lift AMC inspection with the vendor" /></label>
      </div>
    </Modal>
  );
}

/** something to do on a visit: an inspection, a meeting, a follow-up */
function ItemDialog({ onClose, aid: fixedAid, date: fixedDate }: { onClose: () => void; aid?: string; date?: string }) {
  const first = useDefaultAid();
  const [aid, setAid] = useState(fixedAid ?? first);
  const board = useBoard(aid);
  const b = board.data?.[0];
  const days = (b?.days ?? []).filter(d => d.status === 'Planned' && !d.checkedOutAt && (d.date >= (b?.today ?? '') || !!d.checkedInAt));
  const [date, setDate] = useState(fixedDate ?? '');
  const [time, setTime] = useState('');
  const [title, setTitle] = useState('');
  const [kind, setKind] = useState<Exclude<SiteKind, 'Request'>>('Inspection');
  const [location, setLocation] = useState('');
  const [busy, setBusy] = useState(false);
  const day = date || days[0]?.date || '';
  const save = async () => {
    setBusy(true);
    if (await attempt(() => addSiteItem(aid, { date: day, time: time || undefined, title: title.trim(), kind, location: location.trim() || undefined }), 'Added to the visit')) { changed(); onClose(); }
    setBusy(false);
  };
  return (
    <Modal title="Add to a visit" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy || !day || title.trim().length < 3} onClick={() => void save()}>Add</button></>}>
      <div className="form">
        {!fixedAid && <SocietyField value={aid} onChange={a => { setAid(a); setDate(''); }} />}
        <label className="field"><span>What</span><input className="input" autoFocus value={title} onChange={e => setTitle(e.target.value)} maxLength={120} placeholder="e.g. Common area walk-through" /></label>
        <div className="field"><span>Kind</span>
          <div className="seg" style={{ width: 'fit-content' }}>{(['Inspection', 'Meeting', 'Follow-up'] as const).map(k => <button key={k} className={kind === k ? 'on' : ''} onClick={() => setKind(k)}>{k}</button>)}</div>
        </div>
        <div className="two">
          {!fixedDate && (
            <label className="field"><span>Visit</span>
              <select className="select" value={day} onChange={e => setDate(e.target.value)} disabled={!days.length}>
                {!days.length && <option value="">{board.data ? 'No visit planned' : 'Loading…'}</option>}
                {days.map(d => <option key={d.date} value={d.date}>{shortDay(dayOf(d.date))} · {hhmm(d.start)}–{hhmm(d.end)}</option>)}
              </select>
            </label>
          )}
          <label className="field"><span>Time (optional)</span><input className="input" type="time" value={time} onChange={e => setTime(e.target.value)} /></label>
        </div>
        <label className="field"><span>Where (optional)</span><input className="input" value={location} onChange={e => setLocation(e.target.value)} maxLength={120} placeholder="e.g. Clubhouse" /></label>
        {board.data && !days.length && <div className="notice warn">No visit is planned for this society. Set its regular visit or schedule an extra one first.</div>}
      </div>
    </Modal>
  );
}

/* ================= one visit ================= */
export function VisitPage() {
  const { aid = '', date = '' } = useParams();
  const { nameOf } = useWs();
  const go = useNavigate();
  const board = useBoard(aid);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const b = board.data?.[0];
  const d = b?.days.find(x => x.date === date);
  const society = nameOf(aid);
  if (board.error) return <Failed error={board.error} retry={board.reload} />;
  if (!b) return <Loading rows={3} />;
  if (!d) return <><button className="back" onClick={() => go('/visits')}><ArrowLeft size={16} />All visits</button><Empty title="No visit that day">It may have been moved, or it is too far back to show here.</Empty></>;
  const done = d.items.filter(i => i.status === 'Done' || i.status === 'Follow-up').length;
  const live = !!d.checkedInAt && !d.checkedOutAt;
  const editable = !d.checkedOutAt && d.status !== 'Cancelled';
  const run = async (fn: () => Promise<unknown>, ok: string) => { setBusy(true); if (await attempt(fn, ok)) changed(); setBusy(false); };

  return (
    <>
      <button className="back" onClick={() => go('/visits')}><ArrowLeft size={16} />All visits</button>
      <div className="page-head">
        <div className="t"><h1>{society} visit</h1><p>{longDay(dayOf(d.date))} · {hhmm(d.start)} to {hhmm(d.end)}{d.note ? ` · ${d.note}` : ''}</p></div>
        {live && <Chip tone="teal"><MapPin size={13} />On site now</Chip>}
        {d.status === 'Cancelled' && <Chip tone="red">Cancelled</Chip>}
        {d.reportPublishedAt && <Chip tone="green">Report sent</Chip>}
        {editable && !d.checkedInAt && <button className="btn danger" disabled={busy} onClick={async () => { if (await confirmBox('Cancel this visit?\nResidents’ requests on it go back to your list.', { confirm: 'Yes, cancel it', danger: true })) void run(() => setDay(aid, date, { status: 'Cancelled' }), 'Visit cancelled'); }}><X size={16} />Cancel visit</button>}
        {d.status === 'Cancelled' && <button className="btn" disabled={busy} onClick={async () => { if (await confirmBox('Put this visit back on?', { confirm: 'Put it back on' })) void run(() => setDay(aid, date, { status: 'Planned' }), 'Visit back on'); }}><ArrowUUpLeft size={16} />Put it back on</button>}
      </div>

      {(d.checkedInAt || d.date === b.today) && (
        <div className="hero" style={{ marginBottom: 16 }}>
          <span className="pulse" style={d.checkedInAt ? undefined : { background: '#8f8ab8', boxShadow: 'none' }} />
          <div style={{ flex: 1 }}>
            <div className="k">{d.checkedInAt ? `Checked in ${clock(new Date(d.checkedInAt))}${d.checkedOutAt ? ` · out ${clock(new Date(d.checkedOutAt))}` : ''}${d.checkInPlace?.distance != null ? ` · ${Math.round(d.checkInPlace.distance)} m from the gate` : ''}` : 'Not checked in yet'}</div>
            <h2>{done} of {d.items.length} items done</h2>
            <div className="bar teal"><i style={{ width: `${d.items.length ? (done / d.items.length) * 100 : 0}%` }} /></div>
          </div>
          {!d.checkedInAt && <div className="small" style={{ color: '#d9d4fb', maxWidth: 260 }}>Check in from the Trinize app when you reach the society.</div>}
        </div>
      )}

      <div className="card card-pad">
        <div className="card-h"><h2>Checklist</h2>
          <div className="row" style={{ marginLeft: 'auto' }}>
            {(editable || live) && <button className="btn sm" onClick={() => go(`/inspections?new=1&aid=${aid}`)}><ClipboardText size={15} />Start an inspection</button>}
            {editable && <button className="btn sm" onClick={() => setAdding(true)}><Plus size={15} />Add something</button>}
          </div>
        </div>
        {!d.items.length ? <Empty title="Nothing on this visit yet">Add inspections, meetings and requests to look at.</Empty> : (
          <div className="stack" style={{ gap: 10 }}>{d.items.map(it => <CheckItem key={it.id} aid={aid} it={it} editable={editable || live} />)}</div>
        )}
      </div>

      <Report aid={aid} d={d} isPast={d.date < b.today} />
      {adding && <ItemDialog aid={aid} date={date} onClose={() => setAdding(false)} />}
    </>
  );
}

function CheckItem({ aid, it, editable }: { aid: string; it: SiteItem; editable: boolean }) {
  const [reply, setReply] = useState(it.reply);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setReply(it.reply); }, [it.reply]);
  const set = async (o: Parameters<typeof updateSiteItem>[2], ok?: string) => { setBusy(true); if (await attempt(() => updateSiteItem(aid, it.id, o), ok)) changed(); setBusy(false); };
  const isRequest = !!it.ref;
  const state = it.status === 'Done' ? 'done' : it.status === 'Follow-up' ? 'fu' : '';
  return (
    <div className={'check' + (state ? ' isdone' : '')}>
      <span className={'tick ' + state}>{state === 'done' ? <Check size={14} weight="bold" /> : state === 'fu' ? <ArrowBendDownRight size={13} weight="bold" /> : null}</span>
      <div>
        <div className="row"><span className="strong ttl">{it.title}</span>{editable && !state && <button className="x" style={{ marginLeft: 'auto' }} title="Take off the visit" onClick={async () => { if (await confirmBox(`Take “${it.title}” off the visit?`, { confirm: 'Take it off', danger: true })) void (async () => { setBusy(true); if (await attempt(() => removeSiteItem(aid, it.id), 'Taken off the visit')) changed(); setBusy(false); })(); }}><Trash size={16} /></button>}</div>
        <div className="small muted row wrap" style={{ gap: 8, marginTop: 2 }}>
          {it.time && <span>{hhmm(it.time)}</span>}<b>{it.kind}</b>{it.ref && <Link to={`/requests?open=${aid}:${it.ref}`}>{it.ref}</Link>}{it.location && <span>· {it.location}</span>}
          {it.resident && <span>· asked by {it.resident.name}{it.resident.unit ? ', ' + it.resident.unit : ''}</span>}
        </div>
        {it.note && <div className="small mt-s">“{it.note}”</div>}
        {editable && (
          <div className="row wrap mt-s">
            <button className={'btn sm' + (it.status === 'Done' ? ' ok-on' : '')} disabled={busy} onClick={async () => { if (await confirmBox(isRequest ? `Mark “${it.title}” as fixed on the spot?\nThe resident is told.` : `Mark “${it.title}” as done?`, { confirm: isRequest ? 'Fixed' : 'Done' })) void set({ status: 'Done', reply }, 'Marked done'); }}>{isRequest ? <><Wrench size={15} />Fixed on the spot</> : <><Check size={15} />Done</>}</button>
            <button className={'btn sm' + (it.status === 'Follow-up' ? ' warn-on' : '')} disabled={busy} onClick={async () => { if (await confirmBox(`Mark “${it.title}” as needing follow-up?`, { confirm: 'Needs follow-up' })) void set({ status: 'Follow-up', reply }, 'Needs follow-up'); }}><ArrowBendDownRight size={15} />Needs follow-up</button>
            {state && <button className="btn sm ghost" disabled={busy} onClick={async () => { if (await confirmBox(`Undo the mark on “${it.title}”?`, { confirm: 'Undo' })) void set({ status: 'Scheduled' }, 'Undone'); }}>Undo</button>}
          </div>
        )}
        <input className="input mt-s" value={reply} disabled={!editable} onChange={e => setReply(e.target.value)} onBlur={() => { if (reply !== it.reply && state) void set({ status: it.status as 'Done' | 'Follow-up', reply }); }}
          placeholder="Note (optional), e.g. what you found" maxLength={300} />
      </div>
    </div>
  );
}

/** the visit report: drafted after check-out, then sent to the manager above you (residents don't see it) */
function Report({ aid, d, isPast }: { aid: string; d: SiteDay; isPast: boolean }) {
  const summary = useMemo(() => {
    const lines = d.items.map(i => `• ${i.title}${i.ref ? ` (${i.ref})` : ''} — ${i.status === 'Done' ? 'done' : i.status === 'Follow-up' ? 'needs follow-up' : 'not reached'}${i.reply ? `: ${i.reply}` : ''}`);
    return lines.length ? `Visit on ${shortDay(dayOf(d.date))}:\n${lines.join('\n')}` : '';
  }, [d]);
  const [text, setText] = useState(d.report || '');
  const [busy, setBusy] = useState(false);
  useEffect(() => { setText(d.report || ''); }, [d.report]);
  const sent = !!d.reportPublishedAt;
  const act = async (fn: () => Promise<unknown>, ok: string) => { setBusy(true); if (await attempt(fn, ok)) changed(); setBusy(false); };

  if (d.status === 'Cancelled' || (!d.checkedInAt && !d.checkedOutAt)) return null;
  return (
    <div className="card card-pad mt">
      <div className="card-h"><h2>Visit report</h2><span className="aside">{sent ? `Sent to your manager ${when(d.reportPublishedAt)}` : 'your manager reads it once you send it'}</span></div>
      {sent ? <div style={{ whiteSpace: 'pre-wrap' }}>{d.report}</div> : !d.checkedOutAt && !isPast ? (
        <div className="notice"><Flag size={18} /><span>You’re on site. Check out from the app when you leave; the report is written at check-out, and a draft can be finished here afterwards.</span></div>
      ) : (
        <>
          <textarea className="input" style={{ minHeight: 160 }} value={text} onChange={e => setText(e.target.value)} placeholder="What you checked, what was fixed, and what happens next" maxLength={4000} />
          <div className="row wrap mt-s">
            {summary && !text && <button className="btn sm" onClick={() => setText(summary)}>Start from the checklist</button>}
            <div style={{ marginLeft: 'auto' }} className="row">
              {d.checkedOutAt && <>
                <button className="btn" disabled={busy || !text.trim()} onClick={() => void act(() => saveReport(aid, d.date, text.trim(), false), 'Draft saved')}>Save draft</button>
                <button className="btn primary" disabled={busy || !text.trim()} onClick={async () => { if (await confirmBox('Send this report to your manager?\nYour manager reads it; residents don’t see it.', { confirm: 'Send report' })) void act(() => saveReport(aid, d.date, text.trim(), true), 'Report sent to your manager'); }}>Send to my manager</button>
              </>}
              {!d.checkedOutAt && isPast && (
                <button className="btn primary" disabled={busy || !text.trim()} onClick={async () => { if (await confirmBox('Finish this visit and send the report to your manager?', { confirm: 'Finish and send' })) void act(() => checkOut(aid, d.date, text.trim(), true, null), 'Visit finished and report sent to your manager'); }}>Finish visit and send report</button>
              )}
            </div>
          </div>
          {!d.checkedOutAt && isPast && <p className="small muted">This visit was never checked out. Finishing it here records that it was closed from the portal.</p>}
        </>
      )}
    </div>
  );
}
