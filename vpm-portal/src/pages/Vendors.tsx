import { Phone, Plus, Star, MagnifyingGlass, CaretDown, CaretUp } from '@phosphor-icons/react';
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useWs } from '../auth/Workspace';
import { SocietyField, useDefaultAid } from '../components/NewRequest';
import { attempt, Chip, Empty, Failed, Loading, Modal, StatusChip } from '../components/ui';
import { TatBadge } from '../components/Tat';
import { across, invalidate, scopeKey, useData } from '../lib/cache';
import { isOpen, pastTarget } from '../lib/format';
import { useTickets } from '../lib/hooks';
import { addVendor, CATEGORIES, vendorList } from '../lib/vpm';

/** when a request was marked fixed: the last time it moved to Resolved */
const resolvedAt = (t: { timeline: { status: string; at: string }[] }) => [...t.timeline].reverse().find(e => e.status === 'Resolved')?.at ?? null;

export function Vendors() {
  const { scope } = useWs();
  const [params] = useSearchParams();
  const list = useData(scope.length ? scopeKey('vlist', scope) : null, () => across(scope, 'vlist', vendorList));
  const tickets = useTickets();
  const [q, setQ] = useState(params.get('q') ?? '');
  const [cat, setCat] = useState('');
  const [adding, setAdding] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const month = Date.now() - 30 * 864e5;
  const stats = useMemo(() => {
    const m = new Map<string, { open: number; late: number; done30: number; onTime: number; jobs: NonNullable<typeof tickets.data> }>();
    for (const t of tickets.data ?? []) {
      if (!t.vendorId) continue;
      const s = m.get(t.vendorId) ?? { open: 0, late: 0, done30: 0, onTime: 0, jobs: [] };
      if (isOpen(t.status)) { s.open++; s.jobs.push(t); if (pastTarget(t)) s.late++; }
      const r = resolvedAt(t);
      if (r && new Date(r).getTime() > month) { s.done30++; if (r <= t.slaDueAt) s.onTime++; }
      m.set(t.vendorId, s);
    }
    return m;
  }, [tickets.data, month]);
  const needle = q.trim().toLowerCase();
  const rows = (list.data ?? []).filter(v => (!cat || v.category === cat) && (!needle || `${v.name} ${v.category} ${v.contact ?? ''} ${v.phone}`.toLowerCase().includes(needle)))
    .sort((a, b) => Number(b.active) - Number(a.active) || (stats.get(b.id)?.late ?? 0) - (stats.get(a.id)?.late ?? 0) || a.name.localeCompare(b.name));
  const cats = [...new Set((list.data ?? []).map(v => v.category))].sort();
  return (
    <>
      <div className="page-head">
        <div className="t"><h1>Vendors</h1><p>Who does the work in your societies, how much they have open, and how they’re doing.</p></div>
        <button className="btn primary" onClick={() => setAdding(true)}><Plus size={16} weight="bold" />Add vendor</button>
      </div>
      <div className="row wrap" style={{ marginBottom: 16 }}>
        <div className="search" style={{ display: 'block' }}><MagnifyingGlass size={16} /><input className="input" placeholder="Search vendors" value={q} onChange={e => setQ(e.target.value)} /></div>
        <select className="select" style={{ width: 200 }} value={cat} onChange={e => setCat(e.target.value)}><option value="">Every trade</option>{cats.map(c => <option key={c}>{c}</option>)}</select>
      </div>
      {list.error && <Failed error={list.error} retry={list.reload} />}
      {!list.data && !list.error && <Loading rows={2} h={150} />}
      {list.data && !rows.length && <div className="card"><Empty title="No vendors">{needle || cat ? 'Nothing matches.' : 'Add the vendors who work in your societies.'}</Empty></div>}
      <div className="grid g3">
        {rows.map(v => {
          const s = stats.get(v.id);
          const onTime = s && s.done30 ? Math.round((s.onTime / s.done30) * 100) : null;
          const expanded = openId === v.aid + v.id;
          return (
            <div key={v.aid + v.id} className="card card-pad" style={v.active ? undefined : { opacity: 0.6 }}>
              <div className="row" style={{ alignItems: 'flex-start' }}>
                <div style={{ flex: 1, minWidth: 0 }}><h3 style={{ fontSize: 16 }}>{v.name}</h3><div className="muted small">{v.category}{scope.length > 1 ? ` · ${v.society}` : ''}{v.contact ? ` · ${v.contact}` : ''}</div></div>
                {!v.active ? <Chip plain>Inactive</Chip> : s?.late ? <Chip tone="red" plain>{s.late} past target</Chip> : null}
              </div>
              <div className="mini mt">
                <div>Open jobs<b>{s?.open ?? v.openJobs}</b></div>
                <div>Done (30 d)<b>{s?.done30 ?? 0}</b></div>
                <div>On time<b className={onTime != null && onTime < 70 ? 'red' : ''}>{onTime != null ? `${onTime}%` : '—'}</b></div>
              </div>
              <div className="row mt" style={{ gap: 8 }}>
                <span className="row small" style={{ gap: 4 }}><Star size={15} weight="fill" color="#e8a400" />{v.rating ?? '—'}</span>
                <a className="btn sm" style={{ marginLeft: 'auto' }} href={`tel:+91${v.phone}`}><Phone size={15} />Call</a>
                <button className="btn sm" disabled={!s?.jobs.length} onClick={() => setOpenId(expanded ? null : v.aid + v.id)}>See jobs {expanded ? <CaretUp size={13} /> : <CaretDown size={13} />}</button>
              </div>
              {expanded && s && (
                <div className="list mt-s">
                  {s.jobs.map(t => (
                    <div key={t.ref} className="li" style={{ padding: '8px 0' }}>
                      <div className="body"><Link to={`/requests?open=${t.aid}:${t.ref}`} className="title">{t.title}</Link><div className="sub">{t.ref}{t.unit ? ` · ${t.unit}` : ''}{pastTarget(t) ? <span className="red strong"> · past target</span> : ''}</div></div>
                      <TatBadge tat={t.tat} status={t.status} />
                      <StatusChip s={t.status} />
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {adding && <VendorDialog onClose={() => setAdding(false)} />}
    </>
  );
}

function VendorDialog({ onClose }: { onClose: () => void }) {
  const [aid, setAid] = useState(useDefaultAid());
  const [name, setName] = useState('');
  const [category, setCategory] = useState<string>(CATEGORIES[0]);
  const [phone, setPhone] = useState('');
  const [contact, setContact] = useState('');
  const [gstin, setGstin] = useState('');
  const [busy, setBusy] = useState(false);
  const ok = name.trim().length >= 2 && /^[6-9]\d{9}$/.test(phone);
  const save = async () => {
    setBusy(true);
    if (await attempt(() => addVendor(aid, { name: name.trim(), category, phone, contact: contact.trim() || undefined, gstin: gstin.trim().toUpperCase() || undefined }), 'Vendor added')) { invalidate('vlist', 'vendors'); onClose(); }
    setBusy(false);
  };
  return (
    <Modal title="Add vendor" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy || !ok} onClick={() => void save()}>Add</button></>}>
      <div className="form">
        <SocietyField value={aid} onChange={setAid} />
        <label className="field"><span>Business name</span><input className="input" autoFocus value={name} onChange={e => setName(e.target.value)} maxLength={120} /></label>
        <div className="two">
          <label className="field"><span>Trade</span><select className="select" value={category} onChange={e => setCategory(e.target.value)}>{CATEGORIES.map(c => <option key={c}>{c}</option>)}</select></label>
          <label className="field"><span>Mobile number</span><input className="input" inputMode="numeric" value={phone} onChange={e => setPhone(e.target.value.replace(/\D/g, '').slice(0, 10))} placeholder="10 digits" /></label>
        </div>
        <div className="two">
          <label className="field"><span>Contact person (optional)</span><input className="input" value={contact} onChange={e => setContact(e.target.value)} maxLength={80} /></label>
          <label className="field"><span>GSTIN (optional)</span><input className="input" value={gstin} onChange={e => setGstin(e.target.value)} maxLength={15} /></label>
        </div>
      </div>
    </Modal>
  );
}
