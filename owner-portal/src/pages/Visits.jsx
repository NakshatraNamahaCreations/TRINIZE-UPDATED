import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { DataList } from '../components/DataList';
import { dayLabel, hm, SiteVisits, todayIst, WEEKDAYS } from '../components/SiteVisits';
import { Kpi, PageHead, Pill } from '../components/ui';
import { ASSOC } from '../data/portal';
import { siteBoard } from '../lib/live';
import { usePortal } from '../store/context';

/** Every society's on-site visits at a glance, and the full plan for the one picked. */
export function Visits() {
  const { vpms, version } = usePortal();
  const [params, setParams] = useSearchParams();
  const [boards, setBoards] = useState({});
  const pick = ASSOC.find(a => a.id === params.get('a')) ?? null;
  const today = todayIst();

  // the next two weeks for each society, for the overview
  useEffect(() => {
    let live = true;
    // a society the server won't open (a suspended subscription, say) shows why instead of waiting forever
    Promise.all(ASSOC.map(a => (a.state === 'Suspended' ? Promise.reject(new Error('This society’s subscription is suspended.')) : siteBoard(a.id, today, 14)).then(b => [a.id, b], e => [a.id, { error: e?.message ?? 'Couldn’t load the visits.' }]))).then(r => {
      if (live) setBoards(Object.fromEntries(r));
    });
    return () => { live = false; };
  }, [today, version, pick?.id]);

  const rows = ASSOC.map(a => {
    const got = boards[a.id], b = got?.error ? null : got;
    const mgr = b?.manager ?? vpms.find(v => v.societies.some(s => s.id === a.id)) ?? null;
    const next = b?.days.find(d => d.date >= today && d.status === 'Planned' && !d.checkedOutAt) ?? null;
    return { a, b, mgr, next, waiting: b?.requests.length ?? 0, error: got?.error ?? null };
  });
  const off = r => r.error && <Pill tone="dim"><span title={r.error}>{r.a.state === 'Suspended' ? 'Suspended' : 'Unavailable'}</span></Pill>;
  const noMgr = rows.filter(r => !r.mgr).length, noPlan = rows.filter(r => r.b && !r.b.plan).length;
  const choose = id => { setParams(id ? { a: id } : {}); window.scrollTo({ top: 0 }); };

  return (
    <>
      <PageHead crumb="Delivery" title="Visits & planning" icon="spiral_calendar">
        Each society has one property manager who visits it every week. <b>Assign the manager, set the regular visit, add or cancel a visit and plan its agenda here</b> — the manager sees every change in their app,
        and checks in and out on site. Their visit report comes to the society’s account owner.
      </PageHead>

      <div className="kpis">
        <Kpi label="Societies" value={ASSOC.length} sub="on the books" onClick={() => choose(null)} />
        <Kpi label="Without a manager" value={noMgr} sub={noMgr ? 'assign one below' : 'every society has one'} hot={noMgr > 0} onClick={() => choose(rows.find(r => !r.mgr)?.a.id)} />
        <Kpi label="No regular visit" value={noPlan} sub={noPlan ? 'set a weekly slot' : 'every society has one'} hot={noPlan > 0} onClick={() => choose(rows.find(r => r.b && !r.b.plan)?.a.id)} />
        <Kpi label="Requests waiting" value={rows.reduce((s, r) => s + r.waiting, 0)} sub="residents asking for a visit" onClick={() => choose(rows.find(r => r.waiting)?.a.id)} />
      </div>

      <div className="vis-pick">
        <select className="in" value={pick?.id ?? ''} onChange={e => choose(e.target.value || null)} aria-label="Society">
          <option value="">All societies — overview</option>
          {ASSOC.map(a => <option key={a.id} value={a.id}>{a.n}</option>)}
        </select>
        {pick && <button className="btn sm ghost" onClick={() => choose(null)}>Back to all societies</button>}
      </div>

      {pick ? <SiteVisits key={pick.id} a={pick} /> : (
        <DataList
          rows={rows} rowKey={r => r.a.id} noun="society" nouns="societies" minWidth={820} local
          search={r => [r.a.n, r.a.city, r.mgr?.name]} searchPlaceholder="Search by society, city or manager"
          defaultSort={{ key: 'soc', dir: 'asc' }}
          filters={[
            { key: 'mgr', label: 'Manager', get: r => (r.mgr ? 'Assigned' : 'None yet'), options: ['Assigned', 'None yet'] },
            { key: 'plan', label: 'Regular visit', get: r => (r.error ? 'Unavailable' : !r.b ? 'Loading' : r.b.plan ? 'Set' : 'Not set'), options: ['Set', 'Not set'] },
          ]}
          columns={[
            { key: 'soc', label: 'Society', sort: r => r.a.n.toLowerCase(), cell: r => (
              <div className="a-cell"><span className="logo" style={{ background: r.a.c, color: r.a.tc }}>{r.a.ini}</span><span><b>{r.a.n}</b><i>{r.a.city}</i></span></div>
            ) },
            { key: 'mgr', label: 'Property manager', sort: r => r.mgr?.name ?? '~', cell: r => (r.mgr ? r.mgr.name : <Pill tone="warn">None yet</Pill>) },
            { key: 'plan', label: 'Regular visit', sort: r => (r.b?.plan ? r.b.plan.weekday * 1e4 + +r.b.plan.start.replace(':', '') : 1e6), cell: r => off(r) || (!r.b ? '…' : r.b.plan ? `${WEEKDAYS[r.b.plan.weekday]}s ${hm(r.b.plan.start)}–${hm(r.b.plan.end)}` : <Pill tone="warn">Not set</Pill>) },
            { key: 'next', label: 'Next visit', sort: r => r.next?.date ?? '9999', cell: r => off(r) || (r.next ? `${dayLabel(r.next.date)}${r.next.items.length ? ` · ${r.next.items.length} on the agenda` : ''}` : r.b ? <span style={{ color: 'var(--ink3)' }}>None in two weeks</span> : '…') },
            { key: 'wait', label: 'Waiting', right: true, dir: 'desc', sort: r => r.waiting, cell: r => (r.waiting ? <Pill tone="warn">{r.waiting}</Pill> : <span className="num">0</span>) },
            { key: 'act', label: '', right: true, cell: r => <button className="btn sm soft" onClick={() => choose(r.a.id)}>Plan visits</button> },
          ]}
        />
      )}
    </>
  );
}
