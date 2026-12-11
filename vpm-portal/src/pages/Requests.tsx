import { CalendarBlank, MagnifyingGlass, Plus, Truck, DownloadSimple } from '@phosphor-icons/react';
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useWs } from '../auth/Workspace';
import { RequestDrawer } from '../components/RequestDrawer';
import { CatIcon, Empty, Failed, Loading, Pri, StatusChip } from '../components/ui';
import { NewRequest } from '../components/NewRequest';
import { TatBadge, tatEscalated, tatText } from '../components/Tat';
import type { In } from '../lib/cache';
import { dayOf, downloadCsv, isOpen, pastTarget, shortDay, STATUS_LABEL, timeNote, when } from '../lib/format';
import { useBoards, usePlanned, useTickets } from '../lib/hooks';
import { CATEGORIES, type Ticket } from '../lib/vpm';

const TABS = ['All open', 'Past target', 'Escalated', 'New', 'In progress', 'With vendor', 'On visit plan', 'Awaiting confirmation', 'Closed'] as const;
type Tab = (typeof TABS)[number];
const PRI_ORDER = { Emergency: 0, High: 1, Medium: 2, Low: 3 } as const;

export function Requests() {
  const { scope } = useWs();
  const [params, setParams] = useSearchParams();
  const list = useTickets();
  const boards = useBoards();
  const planned = usePlanned(boards.data);
  const [tab, setTab] = useState<Tab>(() => (TABS.includes(params.get('tab') as Tab) ? (params.get('tab') as Tab) : 'All open'));
  const [pri, setPri] = useState('');
  const [cat, setCat] = useState('');
  const [q, setQ] = useState('');
  const open = params.get('open');
  const setOpen = (v: string | null) => setParams(p => { const n = new URLSearchParams(p); if (v) n.set('open', v); else n.delete('open'); n.delete('find'); return n; }, { replace: !v });
  const [creating, setCreating] = useState(params.get('new') === '1');
  useEffect(() => { if (params.get('new') === '1') { setCreating(true); setParams(p => { const n = new URLSearchParams(p); n.delete('new'); return n; }, { replace: true }); } }, [params, setParams]);

  // an alert or a search names a request: open it once the list is here
  const find = params.get('find');
  useEffect(() => {
    if (!find || !list.data) return;
    // numbers are per society: the same ref in two societies is shown as a search instead of guessing
    const hits = list.data.filter(t => t.ref === find);
    if (hits.length === 1) setOpen(`${hits[0]!.aid}:${hits[0]!.ref}`);
    else if (hits.length > 1) { setTab('All open'); setQ(find); setParams(p => { const n = new URLSearchParams(p); n.delete('find'); return n; }, { replace: true }); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [find, list.data]);

  const rows = list.data ?? [];
  const inTab = (t: In<Ticket>, which: Tab) => {
    switch (which) {
      case 'All open': return isOpen(t.status);
      case 'Past target': return pastTarget(t);
      // not actioned and at TAT Level 2 or 3
      case 'Escalated': return tatEscalated(t);
      case 'New': return t.status === 'Submitted';
      case 'In progress': return ['Acknowledged', 'In Progress', 'On Hold'].includes(t.status);
      case 'With vendor': return t.status === 'Assigned';
      case 'On visit plan': return isOpen(t.status) && planned.has(`${t.aid}:${t.ref}`);
      case 'Awaiting confirmation': return t.status === 'Resolved';
      case 'Closed': return t.status === 'Closed';
    }
  };
  const counts = useMemo(() => Object.fromEntries(TABS.map(x => [x, rows.filter(t => inTab(t, x)).length])) as Record<Tab, number>,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, planned]);
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return rows.filter(t => inTab(t, tab) && (!pri || t.priority === pri) && (!cat || t.category === cat)
      && (!needle || `${t.title} ${t.ref} ${t.unit ?? ''} ${t.reporter ?? ''} ${t.vendor ?? ''}`.toLowerCase().includes(needle)))
      // past target first, then by priority, then the oldest
      .sort((a, b) => (tab === 'Escalated' ? (b.tat?.level ?? 0) - (a.tat?.level ?? 0) : 0)
        || Number(pastTarget(b)) - Number(pastTarget(a)) || PRI_ORDER[a.priority] - PRI_ORDER[b.priority] || a.createdAt.localeCompare(b.createdAt));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, tab, pri, cat, q, planned]);
  // the Escalated tab only once the server sends the TAT ladder
  const hasTat = rows.some(t => t.tat);
  const opened = open ? rows.find(t => `${t.aid}:${t.ref}` === open) : undefined;
  const [openAid, openRef] = open ? open.split(':') : [];

  const csv = () => downloadCsv(`requests-${tab.toLowerCase().replace(/\s+/g, '-')}.csv`, [
    ['Ref', 'Title', 'Society', 'Flat', 'Resident', 'Category', 'Priority', 'Status', 'Vendor', 'Raised', 'Target', ...(hasTat ? ['TAT'] : [])],
    ...shown.map(t => [t.ref, t.title, t.society, t.unit, t.reporter, t.category, t.priority, STATUS_LABEL[t.status], t.vendor, when(t.createdAt), when(t.slaDueAt), ...(hasTat ? [tatText(t)] : [])]),
  ]);

  return (
    <>
      <div className="page-head">
        <div className="t"><h1>Requests</h1><p>Everything residents have raised across {scope.length === 1 ? scope[0]!.name : 'your societies'}. Past-target items are listed first.</p></div>
        <button className="btn" onClick={csv} disabled={!shown.length}><DownloadSimple size={17} />Download CSV</button>
        <button className="btn primary" onClick={() => setCreating(true)}><Plus size={16} weight="bold" />Log a request</button>
      </div>
      <div className="card card-pad">
        <div className="tabs">
          {TABS.filter(x => x !== 'Escalated' || hasTat || tab === x).map(x => <button key={x} className={'tab' + (tab === x ? ' on' : '')} title={x === 'Escalated' ? 'Not actioned and at TAT Level 2 or 3' : undefined} onClick={() => setTab(x)}>{x}{x !== 'Closed' && <span className="n">{counts[x]}</span>}</button>)}
        </div>
        <div className="row wrap mt">
          <div className="search" style={{ display: 'block' }}><MagnifyingGlass size={16} /><input className="input" placeholder="Search by title, flat, resident or ref" value={q} onChange={e => setQ(e.target.value)} /></div>
          <select className="select" style={{ width: 160 }} value={pri} onChange={e => setPri(e.target.value)}><option value="">Any priority</option>{['Emergency', 'High', 'Medium', 'Low'].map(p => <option key={p}>{p}</option>)}</select>
          <select className="select" style={{ width: 200 }} value={cat} onChange={e => setCat(e.target.value)}><option value="">Any category</option>{CATEGORIES.map(c => <option key={c}>{c}</option>)}</select>
          <span className="muted small" style={{ marginLeft: 'auto' }}>{shown.length} {shown.length === 1 ? 'request' : 'requests'}</span>
        </div>
        <div className="mt">
          {list.error && <Failed error={list.error} retry={list.reload} />}
          {list.loading && !list.data && <Loading rows={4} h={56} />}
          {list.data && !shown.length && <Empty title={tab === 'Past target' ? 'Nothing is past its target' : tab === 'Escalated' ? 'Nothing is escalated' : 'No requests here'}>{tab === 'All open' ? 'Every request is resolved. 🎉' : 'Try another tab or filter.'}</Empty>}
          {shown.length > 0 && (
            <table className="table">
              <thead><tr><th>Request</th>{scope.length > 1 && <th>Society</th>}<th>Status</th><th>Priority</th><th>Time</th><th>With</th></tr></thead>
              <tbody>
                {shown.map(t => {
                  const tn = timeNote(t);
                  const plan = planned.get(`${t.aid}:${t.ref}`);
                  return (
                    <tr key={t.aid + t.ref} className="click" onClick={() => setOpen(`${t.aid}:${t.ref}`)}>
                      <td><div className="row"><CatIcon category={t.category} hot={t.priority === 'Emergency'} /><div style={{ minWidth: 0 }}><div className="title">{t.title}</div><div className="sub">{t.ref}{t.reporter ? ` · ${t.reporter}` : ''}{t.unit ? `, ${t.unit}` : ''}</div></div></div></td>
                      {scope.length > 1 && <td>{t.society}</td>}
                      <td><div className="row wrap" style={{ gap: 6 }}><StatusChip s={t.status} /><TatBadge tat={t.tat} status={t.status} /></div></td>
                      <td><Pri p={t.priority} /></td>
                      <td className={tn.tone ? `${tn.tone} strong` : 'muted'} style={{ whiteSpace: 'nowrap' }}>{tn.text}</td>
                      <td className="muted">{t.vendor ? <span className="row" style={{ gap: 6 }}><Truck size={15} />{t.vendor}</span> : plan ? <span className="row" style={{ gap: 6 }}><CalendarBlank size={15} />Visit {shortDay(dayOf(plan))}</span> : '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
      {open && openAid && openRef && <RequestDrawer aid={openAid} refNo={openRef} society={opened?.society ?? ''} onClose={() => setOpen(null)} />}
      {creating && <NewRequest onClose={() => setCreating(false)} onDone={(aid, ref) => { setCreating(false); setOpen(`${aid}:${ref}`); }} />}
    </>
  );
}
