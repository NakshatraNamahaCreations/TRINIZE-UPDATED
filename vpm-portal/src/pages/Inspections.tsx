import { ArrowLeft, ArrowRight, Camera, CheckCircle, ClipboardText, Plus, Printer, Sparkle, Wrench, X } from '@phosphor-icons/react';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useWs } from '../auth/Workspace';
import { SocietyField, useDefaultAid } from '../components/NewRequest';
import { attempt, Chip, confirmBox, Empty, Failed, Loading, Modal, toast } from '../components/ui';
import { API_URL } from '../lib/api';
import { across, invalidate, scopeKey, useData } from '../lib/cache';
import { fileUrl, plural } from '../lib/format';
import { addPhoto, analyse, begin, CONDITIONS, day, list, one, options, raise, rate, share, submit, type Condition, type Full, type Item } from '../lib/inspections';

const COND_CLS: Record<Condition, string> = { Good: 'green', Fair: 'amber', Poor: 'red', Damaged: 'red', Missing: 'red' };
const SEV_CLS = { Low: '', Medium: 'amber', High: 'red', Critical: 'red' } as const;
const open = (go: ReturnType<typeof useNavigate>, aid: string, id: string, ref: string) => go(`/inspections/${aid}/${id}`, { state: { crumb: ref } });

export function Inspections() {
  const { scope } = useWs();
  const go = useNavigate();
  const [params, setParams] = useSearchParams();
  const rows = useData(scope.length ? scopeKey('insp', scope) : null, () => across(scope, 'insp', list));
  const [starting, setStarting] = useState<false | { aid?: string }>(false);
  const [filter, setFilter] = useState<'all' | 'In progress' | 'Submitted'>('all');
  useEffect(() => { if (params.get('new') === '1') { setStarting({ aid: params.get('aid') ?? undefined }); setParams({}, { replace: true }); } }, [params, setParams]);
  const shown = [...(rows.data ?? [])].filter(r => filter === 'all' || r.status === filter).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  return (
    <>
      <div className="page-head">
        <div className="t"><h1>Inspections</h1><p>Move-in, move-out and routine checklists for flats and common areas. A submitted report can be shared with the flat and turned into repair requests.</p></div>
        <button className="btn primary" onClick={() => setStarting({})}><Plus size={16} weight="bold" />Start an inspection</button>
      </div>
      <div className="card card-pad">
        <div className="tabs">{([['all', 'All'], ['In progress', 'In progress'], ['Submitted', 'Submitted']] as const).map(([k, l]) => <button key={k} className={'tab' + (filter === k ? ' on' : '')} onClick={() => setFilter(k)}>{l}<span className="n">{(rows.data ?? []).filter(r => k === 'all' || r.status === k).length}</span></button>)}</div>
        <div className="mt">
          {rows.error && <Failed error={rows.error} retry={rows.reload} />}
          {!rows.data && !rows.error && <Loading rows={3} h={50} />}
          {rows.data && !shown.length && <Empty title="No inspections yet">Start one to walk through a flat or the common areas.</Empty>}
          {shown.length > 0 && (
            <table className="table">
              <thead><tr><th>Inspection</th>{scope.length > 1 && <th>Society</th>}<th>Where</th><th>Started</th><th>Progress</th><th>Report</th></tr></thead>
              <tbody>
                {shown.map(r => (
                  <tr key={r.aid + r.id} className="click" onClick={() => open(go, r.aid, r.id, r.ref)}>
                    <td><div className="row"><span className="cat-ico"><ClipboardText size={17} /></span><div><div className="title">{r.ref} · {r.type}</div><div className="sub">{r.template} · {r.inspector}</div></div></div></td>
                    {scope.length > 1 && <td>{r.society}</td>}
                    <td>{r.where}</td>
                    <td className="muted">{day(r.startedAt)}</td>
                    <td className="muted">{r.status === 'Submitted' ? plural(r.counts.workOrders, 'work order') + ' raised' : `${r.counts.rated} of ${r.counts.total} rated`}</td>
                    <td><div className="row wrap" style={{ gap: 6 }}>
                      <Chip tone={r.status === 'Submitted' ? 'green' : 'violet'}>{r.status}</Chip>
                      {r.counts.findings > 0 && <Chip tone={r.counts.critical + r.counts.high ? 'red' : 'amber'} plain>{plural(r.counts.findings, 'finding')}</Chip>}
                      {r.ack && <Chip tone="green" plain>Acknowledged</Chip>}
                    </div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
      {starting && <StartDialog first={starting.aid} onClose={() => setStarting(false)} />}
    </>
  );
}

function StartDialog({ first, onClose }: { first?: string; onClose: () => void }) {
  const go = useNavigate();
  const fallback = useDefaultAid();
  const [aid, setAid] = useState(first ?? fallback);
  const opt = useData(aid ? `inspopt:${aid}` : null, () => options(aid));
  const [template, setTemplate] = useState('flat');
  const [type, setType] = useState('Monthly');
  const [unitId, setUnitId] = useState('');
  const [place, setPlace] = useState('');
  const [busy, setBusy] = useState(false);
  const tpl = opt.data?.templates.find(x => x.key === template) ?? opt.data?.templates[0];
  const types = (opt.data?.types ?? []).filter(x => tpl?.scope === 'unit' || !/^Move/.test(x));
  const kind = types.includes(type) ? type : 'Monthly';
  const ok = tpl && (tpl.scope === 'unit' ? !!unitId : place.trim().length >= 2);
  const start = async () => {
    if (!tpl) return;
    setBusy(true);
    let made: Full | null = null;
    if (await attempt(async () => { made = await begin(aid, { type: kind, template: tpl.key, ...(tpl.scope === 'unit' ? { unitId } : { place: place.trim() }) }); })) {
      invalidate('insp');
      onClose();
      const m = made as Full | null;
      if (m) open(go, aid, m.id, m.ref);
    }
    setBusy(false);
  };
  return (
    <Modal title="Start an inspection" onClose={onClose} wide footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy || !ok} onClick={() => void start()}>Begin</button></>}>
      <div className="form">
        <SocietyField value={aid} onChange={a => { setAid(a); setUnitId(''); }} />
        {opt.error && <Failed error={opt.error} />}
        {!opt.data && !opt.error && <Loading />}
        {opt.data && (
          <>
            <div className="field"><span>Checklist</span>
              <div className="row wrap">{opt.data.templates.map(t => <button key={t.key} className={'btn sm' + (tpl?.key === t.key ? ' on' : '')} onClick={() => setTemplate(t.key)}>{t.name}</button>)}</div>
              {tpl && <span className="small muted">{tpl.about ? `${tpl.about} · ` : ''}{plural(tpl.sections.length, 'area')} · {plural(tpl.sections.reduce((n, x) => n + x.items.length, 0), 'item')}</span>}
            </div>
            <div className="field"><span>Type of inspection</span>
              <div className="row wrap">{types.map(t => <button key={t} className={'btn sm' + (kind === t ? ' on' : '')} onClick={() => setType(t)}>{t}</button>)}</div>
            </div>
            {tpl?.scope === 'unit' ? (
              <label className="field"><span>Flat</span>
                <select className="select" value={unitId} onChange={e => setUnitId(e.target.value)}>
                  <option value="">Choose the flat being inspected</option>
                  {opt.data.units.map(u => <option key={u.id} value={u.id}>{u.code}{u.label && u.label !== u.code ? ` · ${u.label}` : ''}</option>)}
                </select>
              </label>
            ) : (
              <label className="field"><span>Where</span><input className="input" value={place} onChange={e => setPlace(e.target.value)} maxLength={80} placeholder="e.g. Tower 2 and basement" /></label>
            )}
            <p className="small muted" style={{ margin: 0 }}>{opt.data.aiConnected ? 'AI will look at your photos and write the findings.' : 'Findings are written from your ratings and notes.'}</p>
          </>
        )}
      </div>
    </Modal>
  );
}

/* ================= one inspection ================= */
export function InspectionPage() {
  const { aid = '', id = '' } = useParams();
  const { nameOf } = useWs();
  const go = useNavigate();
  const key = `inspone:${aid}:${id}`;
  const r = useData(key, () => one(aid, id));
  const [data, setData] = useState<Full | null>(null);
  useEffect(() => { if (r.data) setData(r.data); }, [r.data]);
  const [busy, setBusy] = useState(false);
  /** every change answers with the whole inspection: shown at once, and the list reads again */
  const act = async (work: () => Promise<Full>, ok?: string) => {
    setBusy(true);
    await attempt(async () => { setData(await work()); invalidate('insp'); }, ok);
    setBusy(false);
  };
  const back = <button className="back" onClick={() => go('/inspections')}><ArrowLeft size={16} />All inspections</button>;
  if (r.error && !data) return <>{back}<Failed error={r.error} retry={r.reload} /></>;
  if (!data) return <>{back}<Loading rows={3} /></>;
  const x = data;
  return (
    <>
      {back}
      <div className="page-head">
        <div className="t"><h1>{x.ref} · {x.type}</h1><p>{nameOf(aid)} · {x.where} · {x.template} · started {day(x.startedAt)} by {x.inspector}</p></div>
        <Chip tone={x.status === 'Submitted' ? 'green' : 'violet'}>{x.status}</Chip>
        {x.status === 'Submitted' && <button className="btn" onClick={() => window.print()}><Printer size={17} />Print</button>}
      </div>
      {x.status === 'Submitted' ? <Report aid={aid} x={x} busy={busy} act={act} /> : <Walkthrough aid={aid} x={x} busy={busy} act={act} />}
    </>
  );
}

type Act = (work: () => Promise<Full>, ok?: string) => Promise<void>;

function Walkthrough({ aid, x, busy, act }: { aid: string; x: Full; busy: boolean; act: Act }) {
  const missing = x.missing ?? [];
  const [area, setArea] = useState(() => (x.sections.find(s => s.items.some(i => !i.condition)) ?? x.sections[0])?.name ?? '');
  const sec = x.sections.find(s => s.name === area) ?? x.sections[0]!;
  const at = x.sections.indexOf(sec), next = x.sections[at + 1];
  const left = (name: string) => missing.filter(m => m.startsWith(name + ' · ')).length;
  return (
    <div className="split side">
      <div className="card card-pad side-card">
        <div className="strong">{x.counts.rated} of {x.counts.total} rated</div>
        <div className="bar mt-s"><i style={{ width: `${x.counts.total ? (x.counts.rated / x.counts.total) * 100 : 0}%` }} /></div>
        <div className="stack mt" style={{ gap: 4 }}>
          {x.sections.map(s => (
            <button key={s.name} className={'btn sm' + (s.name === sec.name ? ' on' : ' ghost')} style={{ justifyContent: 'space-between' }} onClick={() => setArea(s.name)}>
              <span className="ellipsis">{s.name}</span>{left(s.name) ? <span className="muted small">{left(s.name)} left</span> : <CheckCircle size={16} color="var(--green)" />}
            </button>
          ))}
        </div>
        <button className="btn mt" style={{ width: '100%' }} disabled={busy} onClick={async () => { if (await confirmBox('Write the findings so far?\nThe assistant writes them from your ratings and notes; you can change them after.', { confirm: 'Write findings' })) void act(() => analyse(aid, x.id), 'Findings written'); }}><Sparkle size={16} />Write the findings so far</button>
        <button className="btn primary mt-s" style={{ width: '100%' }} disabled={busy || missing.length > 0}
          onClick={async () => { if (await confirmBox('Submit this inspection?\nThe report is written and it can no longer be changed.', { confirm: 'Submit' })) void act(() => submit(aid, x.id), 'Submitted — the report is ready'); }}>
          {missing.length ? `${plural(missing.length, 'thing')} still missing` : 'Submit inspection'}
        </button>
        {missing.length > 0 && <div className="small muted mt-s">{missing.slice(0, 5).map(m => <div key={m}>• {m}</div>)}{missing.length > 5 && <div>and {missing.length - 5} more</div>}</div>}
      </div>
      <div className="stack" style={{ gap: 10 }}>
        <div className="row"><h2 style={{ fontSize: 18 }}>{sec.name}</h2><span className="muted small">{sec.items.length} items</span></div>
        {sec.items.map(it => <InspItem key={it.id} aid={aid} inspection={x.id} it={it} busy={busy} act={act} />)}
        {next && <button className="btn primary" style={{ justifySelf: 'end' }} onClick={() => { setArea(next.name); window.scrollTo(0, 0); }}>Next: {next.name}<ArrowRight size={16} /></button>}
      </div>
    </div>
  );
}

function InspItem({ aid, inspection, it, busy, act }: { aid: string; inspection: string; it: Item; busy: boolean; act: Act }) {
  const [note, setNote] = useState(it.note);
  useEffect(() => { setNote(it.note); }, [it.note]);
  const file = useRef<HTMLInputElement>(null);
  return (
    <div className="card card-pad">
      <div className="row"><span className="strong" style={{ flex: 1 }}>{it.item}</span>{it.photoRequired && !it.photos.length && it.condition !== 'Missing' && <Chip tone="amber" plain>Photo needed</Chip>}</div>
      <div className="seg mt-s" style={{ display: 'flex' }}>
        {CONDITIONS.map(c => (
          <button key={c} style={{ flex: 1, justifyContent: 'center', ...(it.condition === c ? { background: c === 'Good' ? 'var(--green)' : c === 'Fair' ? 'var(--amber)' : 'var(--red)', color: '#fff' } : {}) }}
            className={it.condition === c ? 'on' : ''} disabled={busy} onClick={() => void act(() => rate(aid, inspection, it.id, { condition: c }))}>{c}</button>
        ))}
      </div>
      <input className="input mt-s" value={note} onChange={e => setNote(e.target.value)} maxLength={1000} placeholder="Note (optional)"
        onBlur={() => { if (note.trim() !== it.note) void act(() => rate(aid, inspection, it.id, { note: note.trim() })); }} />
      <div className="row wrap mt-s">
        {it.photos.map(p => (
          <div key={p} style={{ position: 'relative' }}>
            <a href={fileUrl(API_URL, p)} target="_blank" rel="noreferrer"><img src={fileUrl(API_URL, p)} alt={it.item} style={{ width: 72, height: 72, objectFit: 'cover', borderRadius: 10 }} /></a>
            <button className="x" style={{ position: 'absolute', top: -8, right: -8, background: '#fff', border: '1px solid var(--line)', padding: 2 }} aria-label="Remove photo"
              onClick={async () => { if (await confirmBox('Remove this photo?', { confirm: 'Remove', danger: true })) void act(() => rate(aid, inspection, it.id, { photos: it.photos.filter(q => q !== p) })); }}><X size={12} /></button>
          </div>
        ))}
        {it.photos.length < 8 && <button className="btn sm" disabled={busy} onClick={() => file.current?.click()}><Camera size={15} />Add photo</button>}
        <input ref={file} type="file" accept="image/*" hidden onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void act(() => addPhoto(aid, inspection, it, f)); }} />
      </div>
      {it.finding && it.severity && <div className="row mt-s" style={{ alignItems: 'flex-start' }}><Chip tone={SEV_CLS[it.severity]} plain>{it.severity}</Chip><span className="small">{it.finding}</span></div>}
    </div>
  );
}

function Report({ aid, x, busy, act }: { aid: string; x: Full; busy: boolean; act: Act }) {
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const findings = x.sections.flatMap(s => s.items.filter(i => i.finding && i.severity).map(i => ({ ...i, section: s.name })));
  const ids = Object.keys(picked).filter(k => picked[k]);
  const c = x.counts;
  return (
    <div className="stack">
      <div className="grid g5">
        {(['Good', 'Fair', 'Poor', 'Damaged', 'Missing'] as const).map(k => <div key={k} className="card kpi"><div className="k">{k}</div><div className={'v ' + (c[k] && k !== 'Good' && k !== 'Fair' ? 'red' : '')}>{c[k]}</div></div>)}
      </div>
      <div className="card card-pad">
        <div className="card-h"><h2>Summary</h2><span className="aside">{x.summaryBy === 'ai' ? 'written by AI from the photos, ratings and notes' : 'written from the ratings and notes'}</span></div>
        <div style={{ whiteSpace: 'pre-wrap' }}>{x.summary || '—'}</div>
        <div className="small muted mt-s">Inspected by {x.inspector} · {day(x.submittedAt)}{x.ack ? ` · acknowledged by ${x.ack.name} (${x.ack.role}) ${day(x.ack.at)}${x.ack.note ? ` — “${x.ack.note}”` : ''}` : ''}</div>
      </div>
      {x.comparison && (
        <div className="card card-pad">
          <div className="card-h"><h2>Compared with move-in {x.comparison.ref}</h2><span className="aside">{x.comparison.worse} worse · {x.comparison.better} better</span></div>
          <table className="table"><thead><tr><th>Item</th><th>At move-in</th><th>Now</th></tr></thead>
            <tbody>{x.comparison.changes.map((ch, i) => (
              <tr key={i}><td>{ch.section} · {ch.item}</td><td><Chip tone={COND_CLS[ch.before]} plain>{ch.before}</Chip></td><td><Chip tone={COND_CLS[ch.after]} plain>{ch.after}</Chip>{ch.worse && <span className="red small strong"> worse</span>}</td></tr>
            ))}</tbody>
          </table>
        </div>
      )}
      <div className="card card-pad">
        <div className="card-h"><h2>Findings ({findings.length})</h2>{ids.length > 0 && <button className="btn primary" style={{ marginLeft: 'auto' }} disabled={busy}
          onClick={async () => { if (!(await confirmBox(`Raise ${plural(ids.length, 'repair request')}?\nEach finding you picked becomes a request on your list.`, { confirm: 'Raise' }))) return; void act(async () => { const out = await raise(aid, x.id, ids); setPicked({}); toast(`${plural(out.created.length, 'repair request')} raised`); invalidate('issues', 'me'); return out.inspection; }); }}><Wrench size={16} />Raise {plural(ids.length, 'repair request')}</button>}</div>
        {!findings.length && <div className="muted">Nothing needs fixing.</div>}
        <div className="stack" style={{ gap: 8 }}>
          {findings.map(f => {
            const on = !!picked[f.id];
            return (
              <div key={f.id} className="panel" style={{ cursor: f.workOrder ? 'default' : 'pointer', borderColor: on ? 'var(--accent-2)' : undefined }} onClick={() => { if (!f.workOrder) setPicked(p => ({ ...p, [f.id]: !p[f.id] })); }}>
                <div className="row wrap">
                  {!f.workOrder && <input type="checkbox" checked={on} readOnly aria-label="Select" />}
                  <b>{f.section} · {f.item}</b>
                  {f.condition && <Chip tone={COND_CLS[f.condition]} plain>{f.condition}</Chip>}
                  <Chip tone={SEV_CLS[f.severity!]} plain>{f.severity}</Chip>
                  {f.workOrder && <Link to={`/requests?open=${aid}:${f.workOrder.ref}`} onClick={e => e.stopPropagation()} style={{ marginLeft: 'auto' }}>{f.workOrder.ref} · {f.workOrder.status}</Link>}
                </div>
                <div className="small mt-s">{f.finding}</div>
                {f.recommendation && <div className="small muted">Recommended: {f.recommendation}</div>}
                {f.photos.length > 0 && <div className="row wrap mt-s">{f.photos.map(p => <img key={p} src={fileUrl(API_URL, p)} alt={f.item} style={{ width: 64, height: 64, objectFit: 'cover', borderRadius: 8 }} />)}</div>}
              </div>
            );
          })}
        </div>
        {findings.some(f => !f.workOrder) && <p className="small muted" style={{ marginTop: 10 }}>Tick findings to turn them into repair requests.</p>}
      </div>
      {x.scope === 'unit' && (
        <div className="card card-pad">
          <div className="card-h"><h2>Share the report</h2><span className="aside">they are told at once and can acknowledge it from their phone</span></div>
          <div className="row">
            <button className={'btn' + (x.shareOwner ? ' on' : '')} disabled={busy} onClick={async () => (await confirmBox(x.shareOwner ? 'Stop sharing this report with the owner?' : 'Share this report with the owner?\nThey are told at once.', { confirm: x.shareOwner ? 'Stop sharing' : 'Share' })) && void act(() => share(aid, x.id, !x.shareOwner, x.shareTenant), x.shareOwner ? 'No longer shared with the owner' : 'Shared with the owner')}>{x.shareOwner && <CheckCircle size={16} />}Owner</button>
            <button className={'btn' + (x.shareTenant ? ' on' : '')} disabled={busy} onClick={async () => (await confirmBox(x.shareTenant ? 'Stop sharing this report with the tenant and family?' : 'Share this report with the tenant and family?\nThey are told at once.', { confirm: x.shareTenant ? 'Stop sharing' : 'Share' })) && void act(() => share(aid, x.id, x.shareOwner, !x.shareTenant), x.shareTenant ? 'No longer shared with the tenant' : 'Shared with the tenant and family')}>{x.shareTenant && <CheckCircle size={16} />}Tenant & family</button>
          </div>
        </div>
      )}
      <div className="card card-pad">
        <div className="card-h"><h2>Every item</h2></div>
        <table className="table"><thead><tr><th>Area</th><th>Item</th><th>Condition</th><th>Note</th></tr></thead>
          <tbody>{x.sections.flatMap(s => s.items.map(i => (
            <tr key={i.id}><td className="muted">{s.name}</td><td>{i.item}</td><td>{i.condition ? <Chip tone={COND_CLS[i.condition]} plain>{i.condition}</Chip> : <span className="muted">Not rated</span>}</td><td className="small">{i.note}</td></tr>
          )))}</tbody>
        </table>
      </div>
    </div>
  );
}
