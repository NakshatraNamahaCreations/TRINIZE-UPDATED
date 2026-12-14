import { ArrowLeft, CalendarBlank, NotePencil, Star, Tray, Alarm, CheckCircle, Timer, Plus, X, Sparkle, Phone, PaperPlaneRight } from '@phosphor-icons/react';
import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useWs } from '../auth/Workspace';
import { Donut, HBars, LineChart } from '../components/Charts';
import { RequestDrawer } from '../components/RequestDrawer';
import { attempt, CatIcon, Chip, confirmBox, Empty, Failed, Kpi, Loading, Pri, StatusChip } from '../components/ui';
import { TatBadge } from '../components/Tat';
import { invalidate, useData } from '../lib/cache';
import { clock, dayOf, hhmm, isOpen, pastTarget, shortDay, timeNote, todayYmd, when } from '../lib/format';
import { useBoard, useBoards, usePlanned, useTickets } from '../lib/hooks';
import { summary, weekly } from '../lib/stats';
import { addMyNote, askAssistant, directory, editNote, myRatings, notes, vendorList, type AiCard } from '../lib/vpm';
import { health, nextVisit, onSite } from './Today';

const WEEKDAYS = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'];

export function Societies() {
  const { societies } = useWs();
  const go = useNavigate();
  const boards = useBoards(societies);
  const ratings = useData('ratings', myRatings);
  const here = onSite(boards.data);
  const today = todayYmd();
  return (
    <>
      <div className="page-head"><div className="t"><h1>Societies</h1><p>The {societies.length === 1 ? 'society' : `${societies.length} societies`} Trinize has given you to manage.</p></div></div>
      <div className="card card-pad">
        <table className="table">
          <thead><tr><th>Society</th><th>Homes</th><th>Next visit</th><th>Open</th><th>Past target</th><th>Messages</th><th>Rating</th><th>Health</th></tr></thead>
          <tbody>
            {societies.map(s => {
              const h = health(s);
              const b = boards.data?.find(x => x.aid === s.id);
              const nv = nextVisit(b);
              return (
                <tr key={s.id} className="click" onClick={() => go(`/societies/${s.id}`, { state: { crumb: s.name } })}>
                  <td><div className="title">{s.name}</div><div className="sub">{s.city} · {s.residents} residents</div></td>
                  <td>{s.homes}</td>
                  <td className="muted">{here?.b.aid === s.id ? <span className="green strong">On site now</span> : nv ? `${nv.date === today ? 'Today' : shortDay(dayOf(nv.date))}, ${hhmm(nv.start)}` : b ? '—' : '…'}</td>
                  <td>{s.open}{s.fresh ? <span className="muted small"> · {s.fresh} new</span> : ''}</td>
                  <td className={s.overdue ? 'red strong' : ''}>{s.overdue}</td>
                  <td>{s.unread ?? 0}</td>
                  <td>{ratings.data?.societies.find(r => r.id === s.id)?.all.avg ?? '—'}</td>
                  <td><Chip tone={h.tone} plain><h.icon size={13} />{h.label}</Chip></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

const STATUS_PARTS = [
  { label: 'New', color: '#d9412b', match: ['Submitted'] },
  { label: 'In progress', color: '#2463d8', match: ['Acknowledged', 'In Progress', 'On Hold'] },
  { label: 'With vendor', color: '#e0a020', match: ['Assigned'] },
];

export function SocietyPage() {
  const { aid = '' } = useParams();
  const { societies } = useWs();
  const go = useNavigate();
  const soc = societies.find(s => s.id === aid);
  const socs = useMemo(() => (soc ? [soc] : []), [soc]);
  const list = useTickets(socs);
  const board = useBoard(aid);
  const planned = usePlanned(board.data?.map(b => ({ ...b, aid, society: soc?.name ?? '' })));
  const vendors = useData(`vlist:${aid}`, () => vendorList(aid));
  const ratings = useData('ratings', myRatings);
  const [open, setOpen] = useState<string | null>(null);
  if (!soc) return <><button className="back" onClick={() => go('/societies')}><ArrowLeft size={16} />All societies</button><Empty title="Not one of your societies" /></>;
  const all = list.data ?? [];
  const s = summary(all, 30);
  const w = weekly(all, 8);
  const h = health(soc);
  const b = board.data?.[0];
  const nv = nextVisit(b);
  const live = b?.days.find(d => d.checkedInAt && !d.checkedOutAt);
  const lastDone = b?.days.filter(d => d.checkedOutAt).sort((x, y) => y.date.localeCompare(x.date))[0];
  const openRows = all.filter(t => isOpen(t.status)).sort((x, y) => Number(pastTarget(y)) - Number(pastTarget(x)) || x.createdAt.localeCompare(y.createdAt));
  const resolved30 = s.fixed;
  const parts = STATUS_PARTS.map(p => ({ ...p, n: all.filter(t => p.match.includes(t.status)).length }));
  const onPlan = openRows.filter(t => planned.has(`${aid}:${t.ref}`)).length;
  const r = ratings.data?.societies.find(x => x.id === aid)?.all;
  const crumb = (date: string) => ({ state: { crumb: `${soc.name}, ${shortDay(dayOf(date))}` } });

  return (
    <>
      <button className="back" onClick={() => go('/societies')}><ArrowLeft size={16} />All societies</button>
      <div className="page-head">
        <div className="t"><h1>{soc.name}</h1><p>{soc.city} · {soc.homes} homes · {soc.residents} residents{b?.plan ? ` · Visits ${WEEKDAYS[b.plan.weekday]}, ${hhmm(b.plan.start)} to ${hhmm(b.plan.end)}` : ''}</p></div>
        <Chip tone={h.tone} plain><h.icon size={13} />{h.label}</Chip>
        <button className="btn" onClick={() => go('/notices?new=notice')}><NotePencil size={17} />Write a notice</button>
        {nv && <button className="btn primary" onClick={() => go(`/visits/${aid}/${nv.date}`, crumb(nv.date))}><CalendarBlank size={17} />Plan next visit</button>}
      </div>
      {list.error && <Failed error={list.error} retry={list.reload} />}
      <div className="grid g6">
        <Kpi icon={<Tray size={16} />} label="Raised" value={list.data ? s.raised : '…'} sub="last 30 days" />
        <Kpi label="Open now" value={soc.open} sub={`${soc.fresh} new`} />
        <Kpi icon={<Alarm size={16} />} label="Past target" value={soc.overdue} sub={soc.overdue ? 'needs action' : 'none'} alert={soc.overdue > 0} />
        <Kpi icon={<CheckCircle size={16} />} label="Fixed" value={list.data ? resolved30 : '…'} sub="last 30 days" />
        <Kpi icon={<Timer size={16} />} label="Avg. time to fix" value={s.avgDays != null ? <>{s.avgDays}<small> days</small></> : '—'} sub="last 30 days" />
        <Kpi icon={<Star size={16} />} label="Resident rating" value={r?.avg != null ? <>{r.avg}<small> / 5</small></> : '—'} sub={`${r?.count ?? 0} ratings`} />
      </div>

      <div className="split mt">
        <div className="card card-pad">
          <div className="card-h"><h2>Requests by status</h2></div>
          <div className="row" style={{ gap: 24 }}>
            <Donut parts={[...parts, { color: '#14a39a', n: 0 }]} total={soc.open} label="open now" />
            <div className="donut-legend" style={{ flex: 1 }}>
              {parts.map(p => <div key={p.label}><i style={{ background: p.color }} /><span>{p.label}</span><b>{p.n}</b><span className="muted">{soc.open ? Math.round((p.n / soc.open) * 100) : 0}%</span></div>)}
              <div><i style={{ background: '#14a39a' }} /><span>On visit plan</span><b>{onPlan}</b><span className="muted" /></div>
              <div><i style={{ background: '#c9c6da' }} /><span>Fixed (30 days)</span><b>{resolved30}</b><span className="muted" /></div>
            </div>
          </div>
        </div>
        <div className="card card-pad">
          <div className="card-h"><h2>Raised and fixed</h2><span className="aside">per week, last 8 weeks</span></div>
          {list.data ? <LineChart labels={w.labels} series={[{ name: 'Raised', color: '#5b3fe0', values: w.raised }, { name: 'Fixed', color: '#1f8a4c', values: w.fixed }]} height={160} /> : <Loading />}
        </div>
      </div>

      <div className="card card-pad mt">
        <div className="card-h"><h2>{live ? 'On site now' : 'Next on-site visit'}</h2>{(live ?? nv) && <a className="aside" href="#" onClick={e => { e.preventDefault(); const d = (live ?? nv)!; go(`/visits/${aid}/${d.date}`, crumb(d.date)); }} style={{ color: 'var(--accent)' }}>Open plan</a>}</div>
        {!b ? <Loading /> : !(live ?? nv) ? <div className="muted">{b.plan ? 'No visit planned in the next four weeks.' : 'No regular visit set yet — set it on the Visits page.'}</div> : (() => {
          const d = (live ?? nv)!;
          return (
            <>
              <div className="row muted" style={{ gap: 6 }}><CalendarBlank size={15} />{d.date === todayYmd() ? 'Today' : shortDay(dayOf(d.date))} · {hhmm(d.start)} to {hhmm(d.end)}{live?.checkedInAt ? ` · checked in ${clock(new Date(live.checkedInAt))}` : ''}</div>
              <div className="list mt-s">
                {d.items.length ? d.items.map(it => <div key={it.id} className="li" style={{ padding: '6px 0' }}><span className="muted small" style={{ width: 64 }}>{it.time ? hhmm(it.time) : ''}</span><div className="body">{it.title}</div><Chip plain>{it.kind}</Chip></div>) : <div className="muted small">Nothing on it yet.</div>}
              </div>
            </>
          );
        })()}
        {lastDone && <div className="small muted mt-s">Last visit {shortDay(dayOf(lastDone.date))} · {lastDone.reportPublishedAt ? 'report sent' : 'report not sent yet'}</div>}
      </div>

      <div className="card card-pad mt">
        <div className="card-h"><h2>Open requests</h2><Link className="aside" to="/requests" style={{ color: 'var(--accent)' }}>View all {openRows.length}</Link></div>
        {!list.data ? <Loading rows={3} h={50} /> : !openRows.length ? <Empty title="Nothing open" /> : (
          <table className="table">
            <thead><tr><th>Request</th><th>Status</th><th>Priority</th><th>Time</th><th>With</th></tr></thead>
            <tbody>
              {openRows.slice(0, 8).map(t => { const tn = timeNote(t); return (
                <tr key={t.ref} className="click" onClick={() => setOpen(t.ref)}>
                  <td><div className="row"><CatIcon category={t.category} /><div><div className="title">{t.title}</div><div className="sub">{t.ref}{t.reporter ? ` · ${t.reporter}` : ''}{t.unit ? `, ${t.unit}` : ''}</div></div></div></td>
                  <td><div className="row wrap" style={{ gap: 6 }}><StatusChip s={t.status} /><TatBadge tat={t.tat} status={t.status} /></div></td><td><Pri p={t.priority} /></td>
                  <td className={tn.tone ? `${tn.tone} strong` : 'muted'}>{tn.text}</td>
                  <td className="muted">{t.vendor ?? (planned.get(`${aid}:${t.ref}`) ? `Visit ${shortDay(dayOf(planned.get(`${aid}:${t.ref}`)!))}` : '—')}</td>
                </tr>
              ); })}
            </tbody>
          </table>
        )}
      </div>

      <div className="grid g3 mt">
        <div className="card card-pad"><div className="card-h"><h2>Top categories</h2><span className="aside">last 30 days</span></div>{s.categories.length ? <HBars rows={s.categories.slice(0, 6)} /> : <div className="muted small">Nothing raised.</div>}</div>
        <div className="card card-pad">
          <div className="card-h"><h2>Vendors working here</h2></div>
          {!vendors.data ? <Loading /> : (
            <table className="table"><thead><tr><th>Vendor</th><th>Open</th><th>Rating</th></tr></thead>
              <tbody>{vendors.data.filter(v => v.active).sort((a, b) => b.openJobs - a.openJobs).slice(0, 8).map(v => {
                const late = all.filter(t => t.vendorId === v.id && pastTarget(t)).length;
                return <tr key={v.id}><td>{v.name}{late ? <span className="red strong small"> {late} late</span> : ''}</td><td>{v.openJobs}</td><td>{v.rating ?? '—'}</td></tr>;
              })}</tbody>
            </table>
          )}
        </div>
        <div className="card card-pad">
          <div className="card-h"><h2>Resident rating</h2><span className="aside">{r?.count ?? 0} ratings</span></div>
          <div style={{ fontSize: 32, fontWeight: 800 }}>{r?.avg ?? '—'}<small className="muted" style={{ fontSize: 15 }}> / 5</small></div>
          {r && r.dist.map(d => <div key={d.star} className="hbar" style={{ gridTemplateColumns: '30px 1fr 40px' }}><span>{d.star} ★</span><div className="bar"><i style={{ width: `${r.count ? (d.n / r.count) * 100 : 0}%`, background: '#e0a020' }} /></div><b style={{ textAlign: 'right' }}>{r.count ? Math.round((d.n / r.count) * 100) : 0}%</b></div>)}
        </div>
      </div>

      <div className="split mt">
        <Assistant aid={aid} />
        <Contacts aid={aid} />
      </div>

      <SocietyNotes aid={aid} />
      {open && <RequestDrawer aid={aid} refNo={open} society={soc.name} onClose={() => setOpen(null)} />}
    </>
  );
}

/** the manager's own notes about this society: kept as tasks without a due date */
function SocietyNotes({ aid }: { aid: string }) {
  const list = useData(`notes:${aid}`, () => notes(aid));
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const mine = (list.data ?? []).filter(n => !n.done && !n.due);
  const add = async () => { setBusy(true); if (await attempt(() => addMyNote(aid, text.trim()))) { setText(''); invalidate('notes'); } setBusy(false); };
  return (
    <div className="card card-pad mt">
      <div className="card-h"><h2>Notes for this society</h2><span className="aside">only you can see these</span></div>
      {mine.map(n => (
        <div key={n.id} className="panel row" style={{ marginBottom: 8, background: '#fffbea', borderColor: '#f3e3a8' }}>
          <div style={{ flex: 1 }}><div>{n.text}</div><div className="small muted">{when(n.createdAt)}</div></div>
          <button className="x" title="Remove" onClick={async () => (await confirmBox(`Remove the note “${n.text.length > 60 ? n.text.slice(0, 57) + '…' : n.text}”?`, { confirm: 'Remove', danger: true })) && void attempt(() => editNote(aid, n.id, { done: true })).then(ok => ok && invalidate('notes'))}><X size={16} /></button>
        </div>
      ))}
      {list.data && !mine.length && <div className="muted small" style={{ marginBottom: 8 }}>No notes yet.</div>}
      <div className="row"><input className="input" value={text} onChange={e => setText(e.target.value)} maxLength={500} placeholder="Add a note, e.g. who to call for the generator" onKeyDown={e => { if (e.key === 'Enter' && text.trim()) void add(); }} /><button className="btn" disabled={busy || !text.trim()} onClick={() => void add()}><Plus size={15} />Add</button></div>
    </div>
  );
}

/** questions answered from the society's own records, with the rows the answer used */
function Assistant({ aid }: { aid: string }) {
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<{ q: string; text: string; cards: AiCard[]; refused?: boolean } | null>(null);
  const ask = async (text: string) => {
    if (!text.trim()) return;
    setBusy(true);
    await attempt(async () => { const r = await askAssistant(aid, text.trim()); setAnswer({ q: text.trim(), ...r }); });
    setBusy(false);
  };
  return (
    <div className="card card-pad">
      <div className="card-h"><Sparkle size={18} /><h2>Trinize Assist</h2><span className="aside">answers from this society’s records</span></div>
      <div className="row wrap">
        {['Which complaints are pending?', 'Which work order is overdue?', 'Who hasn’t paid maintenance?', 'Which vendor has the most open jobs?'].map(x => (
          <button key={x} className="btn sm" disabled={busy} onClick={() => { setQ(x); void ask(x); }}>{x}</button>
        ))}
      </div>
      <div className="row mt-s">
        <input className="input" value={q} onChange={e => setQ(e.target.value)} maxLength={500} placeholder="Ask about requests, vendors, visits, dues…" onKeyDown={e => { if (e.key === 'Enter') void ask(q); }} />
        <button className="btn primary" disabled={busy || !q.trim()} onClick={() => void ask(q)}><PaperPlaneRight size={16} /></button>
      </div>
      {busy && <div className="muted small mt-s">Thinking…</div>}
      {answer && !busy && (
        <div className="panel mt-s">
          <div className="small muted">{answer.q}</div>
          <div style={{ whiteSpace: 'pre-wrap', marginTop: 4 }}>{answer.text}</div>
          {answer.cards.map(c => (
            <div key={c.key} className="mt-s">
              <div className="strong small">{c.title}{c.headline ? <span className="muted"> · {c.headline}</span> : ''}</div>
              {c.rows.length > 0 && (
                <div style={{ overflowX: 'auto' }}>
                  <table className="table"><thead><tr>{c.columns.map(h => <th key={h}>{h}</th>)}</tr></thead>
                    <tbody>{c.rows.slice(0, 12).map((r, i) => <tr key={i}>{r.map((v, j) => <td key={j} className="small">{v}</td>)}</tr>)}</tbody>
                  </table>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** the society's directory, as residents see it: committee, security, emergency numbers and vendors */
function Contacts({ aid }: { aid: string }) {
  const list = useData(`contacts:${aid}`, () => directory(aid));
  const groups = [...new Set((list.data ?? []).map(c => c.group))];
  return (
    <div className="card card-pad">
      <div className="card-h"><Phone size={18} /><h2>Contacts</h2><span className="aside">the society’s directory</span></div>
      {list.error && <Failed error={list.error} />}
      {!list.data && !list.error && <Loading />}
      {list.data && !list.data.length && <div className="muted small">The society office hasn’t added contacts yet.</div>}
      <div style={{ maxHeight: 360, overflowY: 'auto' }}>
        {groups.map(g => (
          <div key={g} className="mt-s">
            <div className="eyebrow">{g}</div>
            {(list.data ?? []).filter(c => c.group === g).sort((a, b) => a.position - b.position).map(c => (
              <div key={c.id} className="li row" style={{ padding: '6px 0', borderBottom: '1px solid var(--line-2)' }}>
                <div style={{ flex: 1, minWidth: 0 }}><div className="strong ellipsis">{c.name}</div><div className="small muted">{c.role}</div></div>
                {c.phone && <a className="btn sm" href={`tel:${c.phone.replace(/[^\d+]/g, '')}`}><Phone size={14} />{c.phone}</a>}
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
