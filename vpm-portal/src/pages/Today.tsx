import { Phone, Alarm, ArrowRight, CalendarBlank, ChatCircle, Checks, MapPin, Sparkle, Tray, Warning, CheckCircle, Eye, Clock } from '@phosphor-icons/react';
import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useWs } from '../auth/Workspace';
import { RequestDrawer } from '../components/RequestDrawer';
import { Avatar, CatIcon, Chip, Empty, Kpi } from '../components/ui';
import { TatBadge } from '../components/Tat';
import { across, scopeKey, useData, type In } from '../lib/cache';
import { ago, clock, dayOf, hello, hhmm, longDay, plural, shortDay, span, todayYmd } from '../lib/format';
import { useBoards } from '../lib/hooks';
import { auditOf, myRatings, notes, type SiteBoard, type SiteDay, type Society } from '../lib/vpm';

/** how a society is doing, in one word: past-target and emergency requests decide it */
export function health(s: Society): { label: string; tone: string; icon: typeof Warning } {
  if (s.emergencies > 0 || s.overdue >= 2) return { label: 'At risk', tone: 'red', icon: Warning };
  if (s.overdue === 1 || s.fresh >= 3) return { label: 'Watch', tone: 'amber', icon: Eye };
  return { label: 'On track', tone: 'green', icon: CheckCircle };
}
/** the visit going on now: checked in and not yet out */
export function onSite(boards: In<SiteBoard>[] | undefined) {
  for (const b of boards ?? []) for (const d of b.days) if (d.checkedInAt && !d.checkedOutAt && d.status !== 'Cancelled') return { b, d };
  return null;
}
/** the next visit day of a society that hasn't happened yet */
export function nextVisit(b: SiteBoard | undefined): SiteDay | null {
  const today = todayYmd();
  return b?.days.find(d => d.status === 'Planned' && !d.checkedOutAt && d.date >= today) ?? null;
}
const doneCount = (d: SiteDay) => d.items.filter(i => i.status === 'Done' || i.status === 'Follow-up').length;

export function Today() {
  const { me, scope, user } = useWs();
  const go = useNavigate();
  const boards = useBoards();
  const tasks = useData(scope.length ? scopeKey('notes', scope) : null, () => across(scope, 'notes', notes));
  const ratings = useData('ratings', myRatings);
  const activity = useData(scope.length ? scopeKey('audit', scope) : null, () => across(scope, 'audit', auditOf));
  const [open, setOpen] = useState<{ aid: string; ref: string; society: string } | null>(null);
  if (!me) return null;

  const ids = new Set(scope.map(s => s.id));
  const socs = scope;
  const sum = (f: (s: Society) => number) => socs.reduce((n, s) => n + f(s), 0);
  const attention = me.attention.filter(a => ids.has(a.aid));
  const today = todayYmd();
  const due = (tasks.data ?? []).filter(n => !n.done && n.due && n.due.slice(0, 10) <= today);
  const openTasks = (tasks.data ?? []).filter(n => !n.done).length;
  const here = onSite(boards.data);
  const week = me.week;
  const band = me.band ?? { min: 9, max: 12 };
  const first = (user?.name ?? '').split(' ')[0];

  return (
    <>
      <div className="page-head">
        <div className="t">
          <div className="eyebrow">{longDay(new Date())}</div>
          <h1>{hello()}, {first}</h1>
          <p>{plural(socs.length, 'society', 'societies')} · {plural(sum(s => s.open), 'open request')}{here ? ` · on site at ${here.b.society} until ${hhmm(here.d.end)}` : ''}</p>
        </div>
      </div>

      {here && (
        <div className="hero" style={{ marginBottom: 16 }}>
          <span className="pulse" />
          <div style={{ minWidth: 0, flex: 1 }}>
            <div className="k">On site now</div>
            <h2>{here.b.society}</h2>
            <p>Checked in {clock(new Date(here.d.checkedInAt!))} · {doneCount(here.d)} of {here.d.items.length} items done · until {hhmm(here.d.end)}</p>
            <div className="bar teal"><i style={{ width: `${here.d.items.length ? (doneCount(here.d) / here.d.items.length) * 100 : 0}%` }} /></div>
          </div>
          <button className="btn" onClick={() => go(`/visits/${here.b.aid}/${here.d.date}`, { state: { crumb: `${here.b.society}, ${shortDay(dayOf(here.d.date))}` } })}>Continue visit<ArrowRight size={16} /></button>
        </div>
      )}

      {(me.gateAlerts ?? []).filter(g => ids.has(g.aid)).length > 0 && (
        <div className="card card-pad" style={{ marginBottom: 16, borderColor: '#f2d9a6', background: '#fffaf0' }}>
          <div className="card-h"><Warning size={18} color="var(--amber)" /><h2>Deliveries still inside</h2><span className="aside">let in more than 5 minutes ago, not out yet</span></div>
          <div className="list">
            {(me.gateAlerts ?? []).filter(g => ids.has(g.aid)).map(g => (
              <div key={g.id} className="li" style={{ padding: '8px 0' }}>
                <div className="body"><div className="title">{g.name}{g.partner ? ` · ${g.partner}` : ''}{g.deliveryType ? ` (${g.deliveryType})` : ''}</div>
                  <div className="sub">{socs.length > 1 ? `${g.society} · ` : ''}{g.unit ? `for ${g.unit} · ` : ''}{g.gate ? `${g.gate} · ` : ''}in since {clock(new Date(g.enteredAt))} ({span(Date.now() - new Date(g.enteredAt).getTime())})</div></div>
                {g.phone && <a className="btn sm" href={`tel:${g.phone}`}><Phone size={15} />Call</a>}
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="grid g5">
        <Kpi to="/requests" icon={<Tray size={17} />} label="Open requests" value={sum(s => s.open)} sub={`${sum(s => s.fresh)} not picked up yet`} />
        <Kpi to={'/requests?tab=' + encodeURIComponent('Past target')} icon={<Alarm size={17} />} label="Past target" value={sum(s => s.overdue)} sub={sum(s => s.overdue) ? 'needs action first' : 'all within target'} alert={sum(s => s.overdue) > 0} />
        <Kpi to="/messages" icon={<ChatCircle size={17} />} label="Messages waiting" value={sum(s => s.unread ?? 0)} sub="unread from residents" />
        <Kpi to="/tasks" icon={<Checks size={17} />} label="Tasks due today" value={tasks.data ? due.length : '…'} sub={`${openTasks} open in total`} />
        <Kpi to="/visits" icon={<MapPin size={17} />} label="On site this week" value={week ? <>{week.hours}<small> of {band.max} h</small></> : '—'} sub={`Plan: ${band.min}–${band.max} h a week`}>
          <div className="bar" style={{ marginBottom: 8 }}><i style={{ width: `${Math.min(100, ((week?.hours ?? 0) / band.max) * 100)}%` }} /></div>
        </Kpi>
      </div>

      <div className="split mt">
        <div className="card card-pad">
          <div className="card-h"><h2>Needs you now</h2><span className="aside row" style={{ gap: 5 }}><Sparkle size={15} />emergencies, then past target, then not picked up</span></div>
          {!attention.length ? <Empty title="Nothing urgent">No emergencies, nothing past its target, nothing waiting to be picked up.</Empty> : (
            <div className="list">
              {attention.map(a => {
                const openFor = span(Date.now() - new Date(a.createdAt ?? a.slaDueAt).getTime());
                return (
                  <div key={a.aid + a.ref} className="li">
                    <CatIcon category={a.category} hot />
                    <div className="body">
                      <div className="title">{a.title}</div>
                      <div className="sub">{a.society}{a.unit ? ` · ${a.unit}` : ''} · <span className={a.overdue || a.priority === 'Emergency' ? 'red strong' : 'amber strong'}>
                        {a.priority === 'Emergency' ? 'Emergency · ' : ''}{a.status === 'Submitted' ? 'not picked up · ' : ''}{openFor} open{a.overdue ? ', past target' : ''}</span>
                        <TatBadge tat={a.tat} status={a.status} /></div>
                    </div>
                    <button className="btn sm" onClick={() => setOpen({ aid: a.aid, ref: a.ref, society: socs.find(s => s.id === a.aid)?.name ?? a.society })}>Act</button>
                  </div>
                );
              })}
            </div>
          )}
          {sum(s => s.needs ?? 0) > attention.length && <div className="small muted" style={{ textAlign: 'center', marginTop: 10 }}>and {sum(s => s.needs ?? 0) - attention.length} more in <Link to="/requests?tab=Past%20target">Requests</Link></div>}
        </div>
        <TodayPlan boards={boards.data} tasks={due.map(n => ({ text: n.text, aid: n.aid, society: n.society, priority: n.priority ?? 'Normal' }))} />
      </div>

      <div className="row mt" style={{ marginTop: 24 }}><h2 style={{ fontSize: 16 }}>Your societies</h2><Link to="/societies" style={{ marginLeft: 'auto' }}>See all</Link></div>
      <div className="grid g4 mt-s">
        {socs.map(s => {
          const h = health(s);
          const b = boards.data?.find(x => x.aid === s.id);
          const nv = nextVisit(b);
          const live = here?.b.aid === s.id;
          const r = ratings.data?.societies.find(x => x.id === s.id)?.all.avg;
          return (
            <div key={s.id} className="card soc-card" onClick={() => go(`/societies/${s.id}`, { state: { crumb: s.name } })}>
              <div className="row" style={{ alignItems: 'flex-start' }}><div style={{ flex: 1, minWidth: 0 }}><h3>{s.name}</h3><div className="muted small">{s.city} · {s.homes} homes</div></div><Chip tone={h.tone} plain><h.icon size={13} />{h.label}</Chip></div>
              <div className="mini"><div>Open<b>{s.open}</b></div><div>Past target<b className={s.overdue ? 'red' : ''}>{s.overdue}</b></div><div>Rating<b>{r ?? '—'}</b></div></div>
              <div className="small muted row" style={{ gap: 6, borderTop: '1px solid var(--line-2)', paddingTop: 10 }}><CalendarBlank size={15} />
                {live ? `On site now, since ${clock(new Date(here!.d.checkedInAt!))}` : nv ? `Next visit ${nv.date === today ? 'today' : shortDay(dayOf(nv.date))}, ${hhmm(nv.start)}` : b?.plan ? 'No visit in the next weeks' : 'No regular visit set'}
              </div>
            </div>
          );
        })}
      </div>

      <div className="card card-pad mt">
        <div className="card-h"><h2>Recent activity</h2></div>
        {!activity.data ? <div className="muted small">Loading…</div> : (
          <div className="list">
            {[...activity.data].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 8).map((e, i) => (
              <div key={i} className="li" style={{ padding: '8px 0' }}>
                <Avatar name={e.actor} />
                <div className="body"><span className="strong">{e.actor}</span> {e.action}{socs.length > 1 ? <span className="muted"> · {e.society}</span> : ''} <span className="muted small"> {ago(e.at)}</span></div>
              </div>
            ))}
            {!activity.data.length && <div className="muted small">Nothing yet.</div>}
          </div>
        )}
      </div>

      {open && <RequestDrawer aid={open.aid} refNo={open.ref} society={open.society} onClose={() => setOpen(null)} />}
    </>
  );
}

/** today's visits with their checklist times, and the tasks due today */
function TodayPlan({ boards, tasks }: { boards: In<SiteBoard>[] | undefined; tasks: { text: string; aid: string; society: string; priority: string }[] }) {
  const go = useNavigate();
  const today = todayYmd();
  const rows = useMemo(() => {
    const out: { time: string; title: string; sub: string; state: '' | 'now' | 'done'; to?: string; crumb?: string }[] = [];
    for (const b of boards ?? []) for (const d of b.days) {
      if (d.date !== today || d.status === 'Cancelled') continue;
      const state = d.checkedOutAt ? 'done' : d.checkedInAt ? 'now' : '';
      out.push({ time: d.start, title: `On-site visit: ${b.society}`, sub: `${hhmm(d.start)} to ${hhmm(d.end)}${state === 'now' ? ' · in progress' : state === 'done' ? ' · done' : ''}`, state, to: `/visits/${b.aid}/${d.date}`, crumb: `${b.society}, ${shortDay(dayOf(d.date))}` });
      for (const it of d.items) if (it.time) out.push({ time: it.time, title: it.title, sub: `${it.kind} · ${b.society}${it.ref ? ' · ' + it.ref : ''}`, state: it.status === 'Done' ? 'done' : '' });
    }
    return out.sort((a, b) => a.time.localeCompare(b.time));
  }, [boards, today]);
  const tomorrow = useMemo(() => {
    let best: { b: In<SiteBoard>; d: SiteDay } | null = null;
    for (const b of boards ?? []) for (const d of b.days) if (d.date > today && d.status === 'Planned' && (!best || d.date < best.d.date || (d.date === best.d.date && d.start < best.d.start))) best = { b, d };
    return best;
  }, [boards, today]);
  return (
    <div className="card card-pad">
      <div className="card-h"><h2>Today</h2><span className="aside">{shortDay(new Date())}</span></div>
      {!boards ? <div className="muted small">Loading…</div> : !rows.length && !tasks.length ? <Empty title="Nothing planned today">No visit and no task due.</Empty> : (
        <div className="tl">
          {rows.map((r, i) => (
            <div key={i} className="tl-row">
              <div className="time">{hhmm(r.time)}</div>
              <div className="pin"><i className={r.state} /></div>
              <div className="what">{r.to ? <a href={r.to} onClick={e => { e.preventDefault(); go(r.to!, { state: { crumb: r.crumb } }); }}><b>{r.title}</b></a> : <b>{r.title}</b>}<div className="muted small">{r.sub}</div></div>
            </div>
          ))}
          {tasks.map((t, i) => (
            <div key={'t' + i} className="tl-row">
              <div className="time"><Clock size={14} /></div>
              <div className="pin"><i /></div>
              <div className="what"><b>{t.text}</b><div className="muted small">Task{t.priority === 'High' ? ' · high' : ''} · {t.society}</div></div>
            </div>
          ))}
        </div>
      )}
      {tomorrow && (
        <div className="small muted row" style={{ borderTop: '1px dashed var(--line)', paddingTop: 12, marginTop: 6, gap: 6 }}>
          <CalendarBlank size={15} />Next: <a href="#" onClick={e => { e.preventDefault(); go(`/visits/${tomorrow.b.aid}/${tomorrow.d.date}`, { state: { crumb: `${tomorrow.b.society}, ${shortDay(dayOf(tomorrow.d.date))}` } }); }}>{tomorrow.b.society} visit, {shortDay(dayOf(tomorrow.d.date))} {hhmm(tomorrow.d.start)}</a> ({plural(tomorrow.d.items.length, 'item')})
        </div>
      )}
    </div>
  );
}
