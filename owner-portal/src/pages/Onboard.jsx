import { Building2, Check, ChevronDown, CircleAlert, ExternalLink, FileText, LoaderCircle, MailCheck, MapPin, Paperclip, Search, Star, UserRoundCheck, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { searchPlaces } from '../lib/geo';
import { factFields, uploadFile } from '../lib/live';
import { ACCEPT, DOC_KINDS, fileProblem, size } from '../lib/docs';
import { parseLatLng, plural, suggestVpms, VPM_CAPACITY, vpmMatches } from '../lib/suggest';
import { usePortal } from '../store/context';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const inDays = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);

const initialsOf = n => n.split(/\s+/).filter(Boolean).map(w => w[0]).slice(0, 2).join('').toUpperCase();

/** Connected mode: create a society, its subscription and (optionally) the first login for its console — once its contact confirms by email.
    `lead` (from the sales pipeline) fills the form in, and the lead is marked onboarded when the society confirms. */
export function Onboard({ lead }) {
  const { onboardAssociation, closeModal, vpms } = usePortal();
  const [f, setF] = useState({
    name: lead?.society ?? '', city: lead?.city ?? '', kind: lead?.kind ?? 'Apartment', plan: lead?.plan ?? 'Professional', state: lead?.paidAt ? 'Active' : 'Trial',
    plots: lead?.plots ? String(lead.plots) : '', annualAmount: lead?.value ? String(lead.value) : '', renewsAt: inDays(lead?.paidAt ? 365 : 30),
    adminName: lead?.contactName ?? '', adminRole: lead?.contactRole || 'Secretary', adminPhone: lead?.contactPhone ?? '', adminEmail: lead?.contactEmail ?? '', adminPassword: '', where: '', vpmId: lead?.vpmId ?? '',
  });
  /* the agreement and other papers: uploaded when the form is sent, kept with the society once it is confirmed */
  const [docs, setDocs] = useState([]);
  const addFiles = e => {
    const picked = [...(e.target.files ?? [])].map(file => ({ file, kind: 'Other', name: file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim().slice(0, 120), problem: fileProblem(file) }));
    setDocs(d => {
      const all = [...d, ...picked].slice(0, 10);
      if (!all.some(x => x.kind === 'Agreement') && all.length) all[0] = { ...all[0], kind: 'Agreement' };
      return all;
    });
    e.target.value = '';
  };
  /* location: search the address (or paste "lat, lng") and pick a match — the pin's coordinates are what is saved */
  const [pick, setPick] = useState(null);
  const [places, setPlaces] = useState(null);
  const [finding, setFinding] = useState(false);
  const [findErr, setFindErr] = useState('');
  const at = pick ? [pick.lat, pick.lng] : parseLatLng(f.where);
  const typeWhere = e => { const v = e.target.value; setF(x => ({ ...x, where: v })); setPick(null); setPlaces(null); setFindErr(''); };
  const findPlace = async () => {
    if (finding || f.where.trim().length < 3 || parseLatLng(f.where)) return;
    setFinding(true); setFindErr('');
    try {
      const found = await searchPlaces(f.where, f.city);
      setPlaces(found);
      if (!found.length) setFindErr('No place found — try the society’s name with the area, or a nearby landmark.');
    } catch (e2) { setFindErr(e2?.message ?? 'The map search isn’t answering right now.'); }
    setFinding(false);
  };
  const choosePlace = p => {
    setPick(p); setPlaces(null); setFindErr('');
    setF(x => ({ ...x, where: p.label, city: x.city.trim() || p.city }));
  };
  const ranked = useMemo(() => suggestVpms(vpms ?? [], f.city, at), [vpms, f.city, at?.[0], at?.[1]]); // eslint-disable-line react-hooks/exhaustive-deps
  /* with hundreds of managers: search narrows the list, and anyone with room (under VPM_CAPACITY societies) comes first */
  const [vq, setVq] = useState('');
  const [more, setMore] = useState(false);
  const matched = useMemo(() => ranked.filter(r => vpmMatches(r.v, vq)), [ranked, vq]);
  const top = matched.slice(0, more ? 12 : vq.trim() ? 6 : 3);
  const withRoom = ranked.filter(r => !r.full).length;
  const chosen = ranked.find(r => r.v.id === f.vpmId);
  /* timings and rules: optional, and whatever is filled in becomes the first documents the society's assistant answers from */
  const [fields, setFields] = useState([]);
  const [facts, setFacts] = useState({});
  const [showFacts, setShowFacts] = useState(false);
  useEffect(() => { factFields().then(setFields).catch(() => {}); }, []);
  const filled = Object.values(facts).filter(v => v.trim()).length;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = k => e => setF(v => ({ ...v, [k]: e.target.value }));
  const digits = k => e => setF(v => ({ ...v, [k]: e.target.value.replace(/\D/g, '') }));

  const submit = async e => {
    e.preventDefault();
    const err = f.name.trim().length < 3 ? 'Enter the association’s name.'
      : f.city.trim().length < 2 ? 'Enter the city.'
      : !Number(f.plots) ? 'Enter how many plots or flats it has.'
      : f.annualAmount === '' ? 'Enter the annual contract value (0 is allowed for a free trial).'
      : !f.renewsAt ? 'Pick the date the trial ends or the subscription renews.'
      : f.adminName.trim().length < 2 ? 'Enter the name of the society’s admin.'
      : !EMAIL_RE.test(f.adminEmail.trim()) ? 'Enter the admin’s email address.'
      : f.adminPassword && f.adminPassword.length < 8 ? 'The console password needs at least 8 characters.'
      : f.where.trim() && !at ? 'Search the location and pick a match from the list, or leave it empty.'
      : docs.find(d => d.problem) ? docs.find(d => d.problem).file.name + ': ' + docs.find(d => d.problem).problem : '';
    setError(err);
    if (err || busy) return;
    setBusy(true);
    let documents = [];
    try {
      documents = await Promise.all(docs.map(async d => { const up = await uploadFile(d.file); return { kind: d.kind, name: d.name.trim() || d.file.name, url: up.url, bytes: up.bytes }; }));
    } catch (e2) { setError('Couldn’t upload the documents: ' + (e2?.message ?? 'try again.')); setBusy(false); return; }
    const failed = await onboardAssociation({
      name: f.name.trim(), city: f.city.trim(), kind: f.kind, plan: f.plan, state: f.state, plots: Number(f.plots), annualAmount: Number(f.annualAmount),
      renewsAt: new Date(f.renewsAt + 'T00:00:00').toISOString(),
      admin: { name: f.adminName.trim(), role: f.adminRole.trim() || 'Secretary', phone: f.adminPhone.trim(), email: f.adminEmail.trim() },
      ...(f.adminPassword ? { adminPassword: f.adminPassword } : {}),
      facts: Object.fromEntries(Object.entries(facts).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v)),
      ...(f.vpmId ? { vpmId: f.vpmId } : {}),
      ...(at ? { lat: at[0], lng: at[1] } : {}),
      ...(documents.length ? { documents } : {}),
      ...(lead ? { leadId: lead.id } : {}),
    });
    if (failed) { setError(failed); setBusy(false); }
  };

  return (
    <form onSubmit={submit} noValidate>
      <h2>Onboard an association{lead ? ' · from the sales pipeline' : ''}</h2>
      <div className="msub">Creates the account and its subscription once the society’s admin confirms by email. Homes and residents are then added by the society’s admin in the society console.</div>
      {error && <div className="form-alert bad" role="alert"><CircleAlert size={16} />{error}</div>}

      <div className="form-grid">
        <label className="fl wide">Association name<input className="in" value={f.name} onChange={set('name')} maxLength={80} autoFocus /></label>
        <label className="fl">City<input className="in" value={f.city} onChange={set('city')} maxLength={60} /></label>
        <label className="fl">Type<select className="in" value={f.kind} onChange={set('kind')}>{['Apartment', 'Villa', 'Plotted', 'Mixed'].map(k => <option key={k}>{k}</option>)}</select></label>
        <label className="fl">Plots / flats<input className="in num" inputMode="numeric" value={f.plots} onChange={digits('plots')} /></label>
        <label className="fl">Plan<select className="in" value={f.plan} onChange={set('plan')}>{['Starter', 'Professional', 'Enterprise'].map(k => <option key={k}>{k}</option>)}</select></label>
        <label className="fl">Starts as<select className="in" value={f.state} onChange={set('state')}><option value="Trial">Trial</option><option value="Active">Active (paying)</option><option value="Pending">Pending verification</option></select></label>
        <label className="fl">Annual value (₹)<input className="in num" inputMode="numeric" value={f.annualAmount} onChange={digits('annualAmount')} /></label>
        <label className="fl">{f.state === 'Trial' ? 'Trial ends on' : 'Renews on'}<input className="in" type="date" value={f.renewsAt} onChange={set('renewsAt')} /></label>
        <div className="fl wide geo">Location <i>(optional — search the address, then pick the right place)</i>
          <div className="geo-row">
            <div className={'geo-in' + (pick ? ' set' : '')}>
              {pick ? <MapPin size={15} /> : <Search size={15} />}
              <input className="in" value={f.where} onChange={typeWhere} maxLength={200} aria-label="Location"
                onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); findPlace(); } }}
                placeholder="Society name, street or landmark — e.g. Prestige Shantiniketan, Whitefield" />
              {f.where && <button type="button" className="geo-x" onClick={() => { setF(x => ({ ...x, where: '' })); setPick(null); setPlaces(null); setFindErr(''); }} aria-label="Clear location"><X size={14} /></button>}
            </div>
            <button type="button" className="btn ghost" onClick={findPlace} disabled={finding || !!pick || f.where.trim().length < 3 || !!parseLatLng(f.where)}>
              {finding ? <LoaderCircle size={15} className="spin" /> : <Search size={15} />} Search
            </button>
          </div>
          {places?.length > 0 && (
            <ul className="geo-list" role="listbox" aria-label="Matching places">
              {places.map((p, i) => (
                <li key={i}><button type="button" role="option" aria-selected="false" onClick={() => choosePlace(p)}>
                  <MapPin size={14} /><span><b>{p.label}</b><small>{p.full}</small></span>
                </button></li>
              ))}
              <li className="geo-credit">Search by © OpenStreetMap contributors</li>
            </ul>
          )}
          {findErr && <em className="geo-err">{findErr}</em>}
          {at && (
            <div className="geo-pin"><MapPin size={13} /> <span className="num">{at[0].toFixed(5)}, {at[1].toFixed(5)}</span>
              <a href={`https://www.google.com/maps?q=${at[0]},${at[1]}`} target="_blank" rel="noreferrer">Check on map <ExternalLink size={11} /></a>
            </div>
          )}
        </div>
      </div>

      {vpms?.length > 0 && (
        <>
          <div className="fl" style={{ margin: '16px 0 4px' }}><span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><UserRoundCheck size={15} /> Property manager</span></div>
          <div className="msub" style={{ margin: '0 0 8px' }}>
            {f.city.trim() || at ? <>Suggested from {at ? 'the location and ' : ''}the city: managers who already look after societies nearby come first, then whoever has the lightest load.</> : 'Enter the city (and the location, if you have it) to see who is nearest.'}
          </div>
          <div className="vpm-find">
            <label className="tb-search"><Search size={15} />
              <input value={vq} onChange={e => { setVq(e.target.value); setMore(false); }} placeholder="Search name, phone, society or city" aria-label="Search property managers" />
              {vq && <button type="button" onClick={() => setVq('')} aria-label="Clear search"><X size={14} /></button>}
            </label>
            <span className="vpm-count">{plural(withRoom, 'manager')} with room · {ranked.length - withRoom} full (up to {VPM_CAPACITY} societies each)</span>
          </div>
          <div className="vpm-pick" role="radiogroup" aria-label="Property manager">
            {top.map(({ v, why, sameCity, nearest, total, free, full, open }, i) => {
              const on = f.vpmId === v.id, best = i === 0 && !vq.trim() && !full && (sameCity > 0 || nearest <= 15);
              const load = open === 0 ? 'good' : open < 5 ? 'warn' : 'bad';
              return (
                <button type="button" key={v.id} role="radio" aria-checked={on} title={why} className={'vpm-opt' + (on ? ' on' : '') + (best ? ' best' : '') + (full ? ' full' : '')} onClick={() => setF(x => ({ ...x, vpmId: x.vpmId === v.id ? '' : v.id }))}>
                  {best && <span className="vpm-ribbon"><Star size={10} fill="currentColor" /> Best match</span>}
                  <div className="vpm-top">
                    <span className="vpm-av">{initialsOf(v.name)}</span>
                    <b className="vpm-name">{v.name}</b>
                    <span className="vpm-radio" aria-hidden="true">{on && <Check size={12} strokeWidth={3} />}</span>
                  </div>
                  <div className="vpm-stats">
                    <div className={'vpm-stat' + (full ? ' bad' : '')}><b className="num">{total}<small>/{VPM_CAPACITY}</small></b><span>{full ? 'Full' : free + ' slot' + (free === 1 ? '' : 's') + ' free'}</span></div>
                    <div className={'vpm-stat ' + load}><b className="num">{open}</b><span>Open {open === 1 ? 'request' : 'requests'}</span></div>
                  </div>
                  {(nearest !== Infinity || sameCity > 0) && (
                    <div className="vpm-tags">
                      {nearest !== Infinity && <span className="vpm-tag acc"><MapPin size={11} /> {nearest < 1 ? '< 1' : Math.round(nearest)} km away</span>}
                      {sameCity > 0 && <span className="vpm-tag sky"><Building2 size={11} /> {sameCity} in {f.city.trim()}</span>}
                    </div>
                  )}
                </button>
              );
            })}
          </div>
          {!matched.length && <div className="msub" style={{ margin: '8px 0 0' }}>No property manager matches “{vq.trim()}”.</div>}
          {matched.length > top.length && (
            <button type="button" className="btn ghost sm" style={{ marginTop: 8 }} onClick={() => setMore(true)} disabled={more}>
              {more ? `Showing ${top.length} of ${matched.length} — search to narrow down` : `Show more (${matched.length - top.length} more${vq.trim() ? ' matching' : ''})`}
            </button>
          )}
          <div className="vpm-chosen">
            {chosen
              ? <><UserRoundCheck size={14} /> <span><b>{chosen.v.name}</b> will look after this society{chosen.full ? <em> · already at {chosen.total} of {VPM_CAPACITY} societies, so this goes over the limit</em> : ''}</span><button type="button" className="link" onClick={() => setF(x => ({ ...x, vpmId: '' }))}>Clear</button></>
              : <span>Nobody chosen — you can assign a manager later under Property managers.</span>}
          </div>
          {(f.city.trim() && !ranked.some(r => r.sameCity > 0 || r.near === 0)) && <div className="msub" style={{ marginTop: 6 }}>No manager looks after a society in {f.city.trim()} yet — the suggestions are the least busy.</div>}
        </>
      )}

      <div className="fl" style={{ margin: '16px 0 8px' }}>The society’s admin</div>
      <div className="form-grid">
        <label className="fl">Name<input className="in" value={f.adminName} onChange={set('adminName')} maxLength={80} /></label>
        <label className="fl">Role<input className="in" value={f.adminRole} onChange={set('adminRole')} maxLength={40} /></label>
        <label className="fl">Email<input className="in" type="email" value={f.adminEmail} onChange={set('adminEmail')} maxLength={120} /></label>
        <label className="fl">Phone <i>(optional)</i><input className="in" value={f.adminPhone} onChange={set('adminPhone')} maxLength={20} /></label>
        <label className="fl wide">Console password <i>(optional — leave empty to create no login yet)</i>
          <input className="in" type="text" value={f.adminPassword} onChange={set('adminPassword')} maxLength={100} autoComplete="off" placeholder="At least 8 characters — share it with them yourself" />
        </label>
      </div>

      <div className="fl" style={{ margin: '16px 0 6px' }}><span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><Paperclip size={15} /> Agreement & documents <i style={{ fontWeight: 400 }}>(optional · PDFs and photos up to 8 MB)</i></span></div>
      {docs.length > 0 && (
        <div className="doc-pick">
          {docs.map((d, i) => (
            <div key={i} className={'doc-pick-row' + (d.problem ? ' bad' : '')}>
              <FileText size={16} />
              <input className="in" value={d.name} onChange={e => setDocs(x => x.map((y, j) => (j === i ? { ...y, name: e.target.value } : y)))} maxLength={120} aria-label="Document name" />
              <select className="in" value={d.kind} onChange={e => setDocs(x => x.map((y, j) => (j === i ? { ...y, kind: e.target.value } : y)))} aria-label="Document type">{DOC_KINDS.map(k => <option key={k}>{k}</option>)}</select>
              <span className="doc-size">{d.problem || size(d.file.size)}</span>
              <button type="button" className="icon-act" onClick={() => setDocs(x => x.filter((_, j) => j !== i))} aria-label={'Remove ' + d.name}><X size={14} /></button>
            </div>
          ))}
        </div>
      )}
      <label className="btn ghost sm file-btn"><input type="file" accept={ACCEPT} multiple onChange={addFiles} /><Paperclip size={14} /> {docs.length ? 'Add more files' : 'Attach the agreement and papers'}</label>

      {fields.length > 0 && (
        <>
          <button type="button" className="btn ghost" style={{ marginTop: 16, width: '100%', justifyContent: 'space-between' }} onClick={() => setShowFacts(v => !v)} aria-expanded={showFacts}>
            <span>Timings and rules for the resident assistant <i style={{ fontWeight: 400 }}>(optional{filled ? ` · ${filled} filled in` : ''})</i></span>
            <ChevronDown size={16} style={{ transform: showFacts ? 'rotate(180deg)' : 'none' }} />
          </button>
          {showFacts && (
            <>
              <div className="msub" style={{ margin: '8px 0' }}>What residents ask most. Anything filled in here is what the assistant answers from on day one; the society’s admin can change it later under AI controls. Leave a line empty if you don’t know it.</div>
              <div className="form-grid">
                {fields.map(x => (
                  <label key={x.key} className={'fl' + (x.key === 'other' ? ' wide' : '')}>{x.label}
                    {x.key === 'other'
                      ? <textarea className="in" rows={3} maxLength={2000} value={facts[x.key] ?? ''} onChange={e => setFacts(v => ({ ...v, [x.key]: e.target.value }))} placeholder={x.hint} />
                      : <input className="in" maxLength={300} value={facts[x.key] ?? ''} onChange={e => setFacts(v => ({ ...v, [x.key]: e.target.value }))} placeholder={'e.g. ' + x.hint} />}
                  </label>
                ))}
              </div>
            </>
          )}
        </>
      )}

      <div className="await-note"><MailCheck size={16} /><span><b>Nothing is created yet.</b> {f.adminName.trim() || 'The society’s admin'} {f.adminEmail.trim() ? <>({f.adminEmail.trim()}) </> : ''}is emailed a link to confirm. The society is set up when they confirm; the link works for 72 hours.</span></div>
      <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
        <button className="btn" type="submit" disabled={busy}>{busy ? <><LoaderCircle size={15} className="spin" /> Sending…</> : 'Send for confirmation'}</button>
        <button className="btn ghost" type="button" onClick={closeModal}>Cancel</button>
      </div>
    </form>
  );
}
