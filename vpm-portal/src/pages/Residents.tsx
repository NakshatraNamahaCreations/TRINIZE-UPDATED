import { ChatCircle, MagnifyingGlass, UserPlus, DownloadSimple } from '@phosphor-icons/react';
import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { useWs } from '../auth/Workspace';
import { SocietyField, useDefaultAid } from '../components/NewRequest';
import { attempt, Avatar, Chip, Empty, Failed, Loading, Modal } from '../components/ui';
import { across, invalidate, scopeKey, useData } from '../lib/cache';
import { downloadCsv, isOpen } from '../lib/format';
import { useTickets } from '../lib/hooks';
import { flatsOf, registerResident, residentsOf } from '../lib/vpm';

export function Residents() {
  const { scope } = useWs();
  const go = useNavigate();
  const [params] = useSearchParams();
  const list = useData(scope.length ? scopeKey('residents', scope) : null, () => across(scope, 'residents', residentsOf));
  const tickets = useTickets();
  const [q, setQ] = useState(params.get('q') ?? '');
  const [role, setRole] = useState('');
  const [app, setApp] = useState('');
  const [adding, setAdding] = useState(false);
  // open requests per person and flat (a request names its reporter and flat)
  const openBy = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of tickets.data ?? []) if (isOpen(t.status) && t.reporter) { const k = `${t.aid}|${t.reporter}|${t.unit ?? ''}`; m.set(k, (m.get(k) ?? 0) + 1); }
    return m;
  }, [tickets.data]);
  const needle = q.trim().toLowerCase();
  const rows = (list.data ?? []).filter(r => (!role || r.role === role) && (!app || (app === 'on' ? r.appActive : !r.appActive))
    && (!needle || `${r.name} ${r.unit}`.toLowerCase().includes(needle)))
    .sort((a, b) => a.society.localeCompare(b.society) || a.unit.localeCompare(b.unit, undefined, { numeric: true }) || a.name.localeCompare(b.name));
  const total = list.data?.length ?? 0;
  const onApp = (list.data ?? []).filter(r => r.appActive).length;
  return (
    <>
      <div className="page-head">
        <div className="t"><h1>Residents</h1><p>{total ? `${total} people in ${scope.length === 1 ? scope[0]!.name : 'your societies'} · ${onApp} use the app` : 'Everyone living in your societies.'}</p></div>
        <button className="btn" disabled={!rows.length} onClick={() => downloadCsv('residents.csv', [['Name', 'Flat', 'Society', 'Household', 'App', 'Status'], ...rows.map(r => [r.name, r.unit, r.society, r.role, r.appActive ? 'Signed in' : 'Not yet', r.memberStatus])])}><DownloadSimple size={17} />Download CSV</button>
        <button className="btn primary" onClick={() => setAdding(true)}><UserPlus size={17} />Add resident</button>
      </div>
      <div className="card card-pad">
        <div className="row wrap">
          <div className="search" style={{ display: 'block' }}><MagnifyingGlass size={16} /><input className="input" placeholder="Search by name or flat" value={q} onChange={e => setQ(e.target.value)} /></div>
          <select className="select" style={{ width: 160 }} value={role} onChange={e => setRole(e.target.value)}><option value="">Everyone</option><option>Owner</option><option>Tenant</option><option>Family</option></select>
          <select className="select" style={{ width: 180 }} value={app} onChange={e => setApp(e.target.value)}><option value="">Any app status</option><option value="on">Uses the app</option><option value="off">Not on the app yet</option></select>
          <span className="muted small" style={{ marginLeft: 'auto' }}>{rows.length} shown</span>
        </div>
        <div className="mt">
          {list.error && <Failed error={list.error} retry={list.reload} />}
          {!list.data && !list.error && <Loading rows={4} h={50} />}
          {list.data && !rows.length && <Empty title="No residents match" />}
          {rows.length > 0 && (
            <table className="table">
              <thead><tr><th>Resident</th><th>Flat</th>{scope.length > 1 && <th>Society</th>}<th>Household</th><th>App</th><th>Open requests</th><th /></tr></thead>
              <tbody>
                {rows.map(r => {
                  const open = openBy.get(`${r.aid}|${r.name}|${r.unit}`) ?? 0;
                  return (
                    <tr key={r.aid + r.userId + r.unit}>
                      <td><div className="row"><Avatar name={r.name} /><span className="title">{r.name}</span>{r.memberStatus === 'pending' && <Chip tone="amber" plain>Not verified</Chip>}</div></td>
                      <td>{r.unit}</td>
                      {scope.length > 1 && <td className="muted">{r.society}</td>}
                      <td>{r.role}</td>
                      <td>{r.appActive ? <Chip tone="green">Signed in</Chip> : <Chip>Not yet</Chip>}</td>
                      <td>{open ? <a href={`/requests`} onClick={e => { e.preventDefault(); go('/requests'); }}>{open}</a> : <span className="muted">0</span>}</td>
                      <td style={{ textAlign: 'right' }}><button className="btn sm" onClick={() => go(`/messages?aid=${r.aid}&to=${r.userId}&name=${encodeURIComponent(r.name)}`)}><ChatCircle size={15} />Message</button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
      {adding && <AddResident onClose={() => setAdding(false)} />}
    </>
  );
}

function AddResident({ onClose }: { onClose: () => void }) {
  const [aid, setAid] = useState(useDefaultAid());
  const flats = useData(aid ? `flats:${aid}` : null, () => flatsOf(aid));
  const [unitId, setUnitId] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [role, setRole] = useState<'Owner' | 'Tenant' | 'Family'>('Owner');
  const [busy, setBusy] = useState(false);
  const ok = unitId && name.trim().length >= 2 && /^[6-9]\d{9}$/.test(phone);
  const save = async () => {
    setBusy(true);
    if (await attempt(() => registerResident(aid, unitId, { name: name.trim(), phone, role }), `${name.trim()} added — they can sign in to the app with this number`)) { invalidate('residents', 'me'); onClose(); }
    setBusy(false);
  };
  return (
    <Modal title="Add a resident" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy || !ok} onClick={() => void save()}>Add</button></>}>
      <div className="form">
        <SocietyField value={aid} onChange={a => { setAid(a); setUnitId(''); }} />
        <div className="two">
          <label className="field"><span>Flat</span>
            <select className="select" value={unitId} onChange={e => setUnitId(e.target.value)}>
              <option value="">{flats.data ? 'Choose a flat' : 'Loading…'}</option>
              {flats.data?.map(f => <option key={f.id} value={f.id}>{f.code}</option>)}
            </select>
          </label>
          <label className="field"><span>Lives there as</span><select className="select" value={role} onChange={e => setRole(e.target.value as typeof role)}><option>Owner</option><option>Tenant</option><option>Family</option></select></label>
        </div>
        <label className="field"><span>Name</span><input className="input" value={name} onChange={e => setName(e.target.value)} maxLength={80} /></label>
        <label className="field"><span>Mobile number</span><input className="input" inputMode="numeric" value={phone} onChange={e => setPhone(e.target.value.replace(/\D/g, '').slice(0, 10))} placeholder="10 digits" /></label>
        <p className="small muted" style={{ margin: 0 }}>They sign in to the Trinize app with this number — no invite code needed.</p>
      </div>
    </Modal>
  );
}
