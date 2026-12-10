import { DownloadSimple } from '@phosphor-icons/react';
import { useMemo, useState } from 'react';
import { useWs } from '../auth/Workspace';
import { HBars, LineChart } from '../components/Charts';
import { Failed, Kpi, Loading } from '../components/ui';
import { useData } from '../lib/cache';
import { downloadCsv } from '../lib/format';
import { useTickets } from '../lib/hooks';
import { summary, weekly } from '../lib/stats';
import { myRatings } from '../lib/vpm';

export function Reports() {
  const { scope, me } = useWs();
  const list = useTickets();
  const ratings = useData('ratings', myRatings);
  const [days, setDays] = useState(30);
  const all = useMemo(() => list.data ?? [], [list.data]);
  const s = useMemo(() => summary(all, days), [all, days]);
  const w = useMemo(() => weekly(all, days > 30 ? 13 : 8), [all, days]);
  const per = useMemo(() => scope.map(soc => ({ soc, s: summary(all.filter(t => t.aid === soc.id), days) })), [all, scope, days]);
  const csv = () => downloadCsv(`trinize-report-${days}d.csv`, [
    ['Society', 'Homes', 'Raised', 'Fixed', 'Avg days to fix', 'Fixed on time %', 'Open now', 'Past target now', 'Resident rating'],
    ...per.map(({ soc, s }) => [soc.name, soc.homes, s.raised, s.fixed, s.avgDays, s.onTime, s.open, s.late, ratings.data?.societies.find(r => r.id === soc.id)?.all.avg ?? '']),
  ]);
  return (
    <>
      <div className="page-head">
        <div className="t"><h1>Reports</h1><p>How requests are going in {scope.length === 1 ? scope[0]!.name : 'your societies'}.</p></div>
        <div className="seg">{[30, 90].map(d => <button key={d} className={days === d ? 'on' : ''} onClick={() => setDays(d)}>Last {d} days</button>)}</div>
        <button className="btn" onClick={csv} disabled={!list.data}><DownloadSimple size={17} />Download CSV</button>
      </div>
      {list.error && <Failed error={list.error} retry={list.reload} />}
      {!list.data && !list.error ? <Loading rows={3} h={120} /> : list.data && (
        <>
          <div className="grid g6">
            <Kpi label="Raised" value={s.raised} sub={`last ${days} days`} />
            <Kpi label="Fixed" value={s.fixed} sub={`last ${days} days`} />
            <Kpi label="Avg. time to fix" value={s.avgDays != null ? <>{s.avgDays}<small> days</small></> : '—'} sub="raised → fixed" />
            <Kpi label="Fixed on time" value={s.onTime != null ? `${s.onTime}%` : '—'} sub="within the target" alert={s.onTime != null && s.onTime < 70} />
            <Kpi label="Past target now" value={s.late} sub={`${s.open} open`} alert={s.late > 0} />
            <Kpi label="Your rating" value={ratings.data?.mine.avg != null ? <>{ratings.data.mine.avg}<small> / 5</small></> : '—'} sub={`${ratings.data?.mine.count ?? 0} ratings on your requests`} />
          </div>
          <div className="split mt">
            <div className="card card-pad">
              <div className="card-h"><h2>Raised and fixed</h2><span className="aside">per week</span></div>
              <LineChart labels={w.labels} series={[{ name: 'Raised', color: '#5b3fe0', values: w.raised }, { name: 'Fixed', color: '#1f8a4c', values: w.fixed }]} />
            </div>
            <div className="card card-pad">
              <div className="card-h"><h2>By category</h2><span className="aside">raised, last {days} days</span></div>
              {s.categories.length ? <HBars rows={s.categories.slice(0, 8)} /> : <div className="muted small">Nothing raised in this period.</div>}
            </div>
          </div>
          <div className="card card-pad mt">
            <div className="card-h"><h2>Society comparison</h2><span className="aside">last {days} days · open and past target are as of now</span></div>
            <table className="table">
              <thead><tr><th>Society</th><th>Homes</th><th>Raised</th><th>Fixed</th><th>Avg. days</th><th>On time</th><th>Open</th><th>Past target</th><th>Rating</th></tr></thead>
              <tbody>
                {per.map(({ soc, s }) => (
                  <tr key={soc.id}>
                    <td className="title">{soc.name}<div className="sub">{soc.city}</div></td>
                    <td>{soc.homes}</td><td>{s.raised}</td><td>{s.fixed}</td><td>{s.avgDays ?? '—'}</td>
                    <td className={s.onTime != null && s.onTime < 70 ? 'red strong' : ''}>{s.onTime != null ? `${s.onTime}%` : '—'}</td>
                    <td>{s.open}</td><td className={s.late ? 'red strong' : ''}>{s.late}</td>
                    <td>{ratings.data?.societies.find(r => r.id === soc.id)?.all.avg ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {me?.week && <p className="small muted" style={{ marginTop: 12 }}>On site this week: {me.week.hours} h over {me.week.visits} {me.week.visits === 1 ? 'visit' : 'visits'} (plan {me.band?.min ?? 9}–{me.band?.max ?? 12} h).</p>}
          </div>
        </>
      )}
    </>
  );
}
