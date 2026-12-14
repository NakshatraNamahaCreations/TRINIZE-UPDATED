import { ArrowCounterClockwise, Car, PencilSimple, Trash } from '@phosphor-icons/react';
import { useCallback, useEffect, useState } from 'react';
import { TableCard } from './TableCard';
import { useToast } from './toast-context';
import { Empty, IconBtn, Pill, Stat } from './ui';
import { ApiError } from '../lib/api';
import { confirmBox, formBox } from '../lib/dialog';
import { flats as fetchFlats, type Flat } from '../lib/finance';
import { time } from '../lib/gate';
import { parking, parkingLog, saveCar, showPlate, stay, type Car as CarRow, type Inside, type LogRow, type Removed } from '../lib/parking';

type View = 'inside' | 'log' | 'cars';

/** Residents' cars at the parking gate: which are inside now, every IN and OUT the guards tapped, and the cars on file. */
export function ParkingPanel() {
  const toast = useToast();
  const [view, setView] = useState<View>('inside');
  const [inside, setInside] = useState<Inside[]>([]);
  const [cars, setCars] = useState<CarRow[]>([]);
  const [removed, setRemoved] = useState<Removed[]>([]);
  const [log, setLog] = useState<LogRow[]>([]);
  const [range, setRange] = useState({ from: '', to: '' });
  const [flatList, setFlatList] = useState<Flat[]>([]);
  const [today, setToday] = useState(0);

  const fail = useCallback((e: unknown) => toast(e instanceof ApiError ? e.message : 'That didn’t go through.', undefined, 'warn'), [toast]);
  const load = useCallback(() => {
    parking().then(p => { setInside(p.inside); setCars(p.cars); setRemoved(p.removed); }).catch(fail);
    parkingLog(range).then(setLog).catch(fail);
    // today in India, whatever the log is filtered to
    parkingLog({ from: new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }) }).then(l => setToday(l.length)).catch(() => {});
  }, [fail, range]);
  useEffect(() => {
    load();
    const h = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 15000);
    return () => clearInterval(h);
  }, [load]);
  useEffect(() => { fetchFlats().then(setFlatList).catch(() => {}); }, []);

  const edit = async (c: CarRow) => {
    const codes = flatList.map(f => f.code).sort();
    const r = await formBox({ title: `Edit ${showPlate(c.number)}`, confirm: 'Save changes', fields: [
      { key: 'number', label: 'Car number', value: c.number, required: true, hint: 'Capitals and digits, e.g. KA01AB1234.' },
      { key: 'unit', label: 'Flat', value: c.unit, options: codes.includes(c.unit) ? codes : [c.unit, ...codes], hint: 'Move it if the car belongs to another flat.' },
    ] });
    if (!r) return;
    const unitId = flatList.find(f => f.code === r.unit)?.id;
    saveCar(c.id, { number: r.number!, ...(unitId && unitId !== c.unitId ? { unitId } : {}) })
      .then(() => { toast('Car updated', showPlate(r.number!.toUpperCase().replace(/[^A-Z0-9]/g, ''))); load(); }).catch(fail);
  };
  const remove = async (c: CarRow) => {
    if (!(await confirmBox(`Remove ${showPlate(c.number)} from flat ${c.unit}? The guards stop seeing it under the flat; its past entries stay in the log.${c.inside ? ' It is inside now — the guard can still mark it OUT from the list of cars inside.' : ''}`, { confirm: 'Remove', danger: true }))) return;
    saveCar(c.id, { active: false }).then(() => { toast('Car removed', showPlate(c.number)); load(); }).catch(fail);
  };
  const restore = async (c: Removed) => (await confirmBox(`Restore ${showPlate(c.number)}? It goes back on the flat’s car list.`, { confirm: 'Restore' })) && saveCar(c.id, { active: true }).then(() => { toast('Car restored', showPlate(c.number)); load(); }).catch(fail);

  return (
    <>
      <div className="stats">
        <Stat icon={Car} label="Resident cars inside now" value={inside.length} />
        <Stat icon={Car} label="Cars on file" value={cars.length} />
        <Stat icon={Car} label="Entries today" value={today} />
      </div>
      <div className="toolbar" style={{ gap: 6 }}>
        {([['inside', `Inside now (${inside.length})`], ['log', 'In / out log'], ['cars', `Cars on file (${cars.length})`]] as [View, string][]).map(([k, l]) => (
          <button key={k} className={'a-btn' + (view === k ? '' : ' ghost')} onClick={() => setView(k)}>{l}</button>
        ))}
      </div>

      {view === 'inside' && (inside.length ? (
        <TableCard rows={inside} noun="car" search={x => [x.number, showPlate(x.number), x.unit]} placeholder="Search by car number or flat"
          csv={{ name: 'cars-inside', head: ['Car', 'Flat', 'In at', 'Inside for', 'Checked in by'], row: x => [showPlate(x.number), x.unit ?? '', new Date(x.inAt).toLocaleString('en-IN'), stay(x.inAt), x.inGuardName] }}>{(page, sl) => (<div className="a-tbl-wrap">
          <table className="a-tbl">
            <tbody>
              <tr><th className="sl">Sl. no.</th><th>Car</th><th>Flat</th><th>In at</th><th>Inside for</th><th>Checked in by</th></tr>
              {page.map((x, n) => (
                <tr key={x.logId}><td className="sl num">{sl(n)}</td>
                  <td><span className="cell-t num">{showPlate(x.number)}</span></td>
                  <td data-l="Flat">{x.unit ?? '—'}</td>
                  <td data-l="In at" className="num">{time(x.inAt)}</td>
                  <td data-l="Inside for" className="num">{stay(x.inAt)}</td>
                  <td data-l="Checked in by">{x.inGuardName || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>)}</TableCard>
      ) : <Empty icon={Car} title="No resident car is inside" body="Guards check residents’ cars IN and OUT from Car parking in the guard app. A flat’s car is typed once; after that it is one tap." />)}

      {view === 'log' && (
        <>
          <div className="card" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'end', marginBottom: 10 }}>
            <label>From<input className="a-in" type="date" value={range.from} onChange={e => setRange({ ...range, from: e.target.value })} /></label>
            <label>To<input className="a-in" type="date" value={range.to} onChange={e => setRange({ ...range, to: e.target.value })} /></label>
            {(range.from || range.to) && <button className="a-btn ghost" onClick={() => setRange({ from: '', to: '' })}>All dates</button>}
            <span style={{ fontSize: 12.5, color: 'var(--ink3)' }}>Newest first, up to 500 entries.</span>
          </div>
          <TableCard rows={log} noun="entry" search={x => [x.number, showPlate(x.number), x.unit, x.inGuardName, x.outGuardName]} placeholder="Search by car number, flat or guard"
            filters={[{ key: 'state', label: 'Status', get: x => (x.outAt ? 'Went out' : 'Inside'), options: ['Inside', 'Went out'] }]}
            csv={{ name: 'parking-log', head: ['Car', 'Flat', 'Gate', 'In at', 'In by', 'Out at', 'Out by', 'Stayed'], row: x => [showPlate(x.number), x.unit ?? '', x.gate ?? '', new Date(x.inAt).toLocaleString('en-IN'), x.inGuardName, x.outAt ? new Date(x.outAt).toLocaleString('en-IN') : '', x.outGuardName ?? '', x.outAt ? stay(x.inAt, x.outAt) : ''] }}>{(page, sl) => (<div className="a-tbl-wrap">
            <table className="a-tbl">
              <tbody>
                <tr><th className="sl">Sl. no.</th><th>Car</th><th>Flat</th><th>In</th><th>Out</th><th>Stayed</th></tr>
                {page.map((x, n) => (
                  <tr key={x.id}><td className="sl num">{sl(n)}</td>
                    <td><span className="cell-t num">{showPlate(x.number)}</span>{x.gate && <div style={{ fontSize: 12, color: 'var(--ink3)' }}>{x.gate}</div>}</td>
                    <td data-l="Flat">{x.unit ?? '—'}</td>
                    <td data-l="In" className="num">{time(x.inAt)}<div style={{ fontSize: 12, color: 'var(--ink3)' }}>{x.inGuardName}</div></td>
                    <td data-l="Out" className="num">{x.outAt ? <>{time(x.outAt)}<div style={{ fontSize: 12, color: 'var(--ink3)' }}>{x.outGuardName}</div></> : <Pill tone="good">Inside</Pill>}</td>
                    <td data-l="Stayed" className="num">{x.outAt ? stay(x.inAt, x.outAt) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>)}</TableCard>
        </>
      )}

      {view === 'cars' && (
        <>
          {cars.length ? (
            <TableCard rows={cars} noun="car" search={x => [x.number, showPlate(x.number), x.unit, x.unitLabel]} placeholder="Search by car number or flat"
              filters={[{ key: 'state', label: 'Now', get: x => (x.inside ? 'Inside' : 'Outside'), options: ['Inside', 'Outside'] }]}
              csv={{ name: 'resident-cars', head: ['Car', 'Flat', 'Now'], row: x => [showPlate(x.number), x.unit, x.inside ? 'Inside' : 'Outside'] }}>{(page, sl) => (<div className="a-tbl-wrap">
              <table className="a-tbl">
                <tbody>
                  <tr><th className="sl">Sl. no.</th><th>Car</th><th>Flat</th><th>Now</th><th /></tr>
                  {page.map((x, n) => (
                    <tr key={x.id}><td className="sl num">{sl(n)}</td>
                      <td><span className="cell-t num">{showPlate(x.number)}</span></td>
                      <td data-l="Flat">{x.unit}</td>
                      <td data-l="Now">{x.inside ? <Pill tone="good">Inside</Pill> : <Pill tone="dim">Outside</Pill>}{x.since && <div style={{ fontSize: 12, color: 'var(--ink3)' }}>since {time(x.since)}</div>}</td>
                      <td style={{ display: 'flex', gap: 6 }}><IconBtn icon={PencilSimple} label="Edit car" onClick={() => edit(x)} /><IconBtn icon={Trash} label="Remove" tone="danger" onClick={() => remove(x)} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>)}</TableCard>
          ) : <Empty icon={Car} title="No cars on file yet" body="A car is added the first time a guard checks it IN under its flat." />}
          {removed.length > 0 && (
            <div className="card" style={{ marginTop: 14 }}>
              <b style={{ fontSize: 13.5 }}>Removed cars</b>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
                {removed.map(x => (
                  <span key={x.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, border: '1px solid var(--line)', borderRadius: 8, padding: '4px 8px', fontSize: 13 }}>
                    <span className="num">{showPlate(x.number)}</span> · {x.unit}
                    <IconBtn icon={ArrowCounterClockwise} label="Restore" tone="good" onClick={() => restore(x)} />
                  </span>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </>
  );
}
