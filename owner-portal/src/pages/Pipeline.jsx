import { ArrowLeft, Building2, CalendarClock, Check, ChevronRight, Flame, MessageSquarePlus, Pencil, Plus, RotateCcw, Trash2, XCircle } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { ask } from '../components/Ask';
import { Kpi, PageHead, Pill } from '../components/ui';
import { can, fmtI, fmtL, num } from '../data/portal';
import * as live from '../lib/live';
import { suggestVpms, VPM_CAPACITY } from '../lib/suggest';
import { usePortal } from '../store/context';
import { Alert, Busy } from './AccountActions';
import { Onboard } from './Onboard';

/* The sales (BD) pipeline, as the SOP runs it:
   Approach client → Status → Follow-up → Invoice → Welcome kit → VPM allocation → Onboarding.
   Each lead sits at the step being worked on; finishing a step asks for what it needs and moves it on. */

const TEMP_TONE = { Hot: 'bad', Warm: 'warn', Cold: 'sky' };
const day = iso => new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
const when = iso => new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
const ymd = d => new Date(d.getTime() + 5.5 * 3600e3).toISOString().slice(0, 10);
const atNoon = s => new Date(s + 'T10:00:00+05:30').toISOString();
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/* ---------- add or edit a lead ---------- */
function LeadForm({ l, team, onDone }) {
  const { closeModal, toast } = usePortal();
  const [f, setF] = useState({
    society: l?.society ?? '', city: l?.city ?? '', kind: l?.kind ?? 'Apartment', plots: l?.plots ? String(l.plots) : '', plan: l?.plan ?? 'Professional', value: l?.value ? String(l.value) : '',
    contactName: l?.contactName ?? '', contactRole: l?.contactRole ?? '', contactPhone: l?.contactPhone ?? '', contactEmail: l?.contactEmail ?? '', source: l?.source ?? '',
    temperature: l?.temperature ?? 'Warm', ownerId: l ? l.ownerId ?? '' : undefined, next: l?.nextFollowUpAt ? ymd(new Date(l.nextFollowUpAt)) : '', notes: l?.notes ?? '',
  });
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const set = k => e => setF(v => ({ ...v, [k]: e.target.value }));
  const digits = k => e => setF(v => ({ ...v, [k]: e.target.value.replace(/\D/g, '').slice(0, 9) }));
  const submit = async e => {
    e.preventDefault();
    const err = f.society.trim().length < 3 ? 'Enter the society’s name.' : f.contactEmail.trim() && !EMAIL_RE.test(f.contactEmail.trim()) ? 'That email address doesn’t look right.' : '';
    setError(err);
    if (err || busy) return;
    setBusy(true);
    const body = {
      society: f.society.trim(), city: f.city.trim(), kind: f.kind, plots: Number(f.plots || 0), plan: f.plan, value: Number(f.value || 0),
      contactName: f.contactName.trim(), contactRole: f.contactRole.trim(), contactPhone: f.contactPhone.trim(), contactEmail: f.contactEmail.trim(), source: f.source.trim(),
      temperature: f.temperature, nextFollowUpAt: f.next ? atNoon(f.next) : null, notes: f.notes.trim(), ...(f.ownerId !== undefined ? { ownerId: f.ownerId || null } : {}),
    };
    try {
      if (l) await live.updateLead(l.id, body); else await live.addLead(body);
      await onDone();
      closeModal();
      toast(l ? 'Lead updated' : 'Lead added', body.society + (l ? '' : ' · at Approach client'), 'check_mark_button');
    } catch (e2) { setError(e2?.message ?? 'Something went wrong.'); setBusy(false); }
  };
  return (
    <form onSubmit={submit} noValidate>
      <h2>{l ? 'Edit lead · ' + l.society : 'Add a lead'}</h2>
      <div className="msub">{l ? 'Correct the society’s details, contact or expected value.' : 'A society you are working towards onboarding. It starts at the first step of the SOP: approach the client.'}</div>
      <Alert>{error}</Alert>
      <div className="form-grid">
        <label className="fl wide">Society<input className="in" value={f.society} onChange={set('society')} maxLength={80} autoFocus /></label>
        <label className="fl">City<input className="in" value={f.city} onChange={set('city')} maxLength={60} /></label>
        <label className="fl">Type<select className="in" value={f.kind} onChange={set('kind')}>{['Apartment', 'Villa', 'Plotted', 'Mixed'].map(k => <option key={k}>{k}</option>)}</select></label>
        <label className="fl">Plots / flats<input className="in num" inputMode="numeric" value={f.plots} onChange={digits('plots')} /></label>
        <label className="fl">Plan of interest<select className="in" value={f.plan} onChange={set('plan')}>{['Starter', 'Professional', 'Enterprise'].map(k => <option key={k}>{k}</option>)}</select></label>
        <label className="fl">Expected annual value (₹)<input className="in num" inputMode="numeric" value={f.value} onChange={digits('value')} /></label>
        <label className="fl">How it stands<select className="in" value={f.temperature} onChange={set('temperature')}>{['Hot', 'Warm', 'Cold'].map(k => <option key={k}>{k}</option>)}</select></label>
        <label className="fl">Contact person<input className="in" value={f.contactName} onChange={set('contactName')} maxLength={80} /></label>
        <label className="fl">Their role<input className="in" value={f.contactRole} onChange={set('contactRole')} maxLength={40} placeholder="Secretary" /></label>
        <label className="fl">Phone<input className="in num" value={f.contactPhone} onChange={set('contactPhone')} maxLength={20} /></label>
        <label className="fl">Email<input className="in" type="email" value={f.contactEmail} onChange={set('contactEmail')} maxLength={120} /></label>
        <label className="fl">Source <i>(optional)</i><input className="in" value={f.source} onChange={set('source')} maxLength={60} placeholder="Referral, walk-in, website…" /></label>
        <label className="fl">Next follow-up <i>(optional)</i><input className="in" type="date" value={f.next} onChange={set('next')} /></label>
        {l && <label className="fl">Looked after by<select className="in" value={f.ownerId ?? ''} onChange={set('ownerId')}><option value="">Nobody</option>{team.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>}
        <label className="fl wide">Notes <i>(optional)</i><textarea className="in" rows={2} value={f.notes} onChange={set('notes')} maxLength={2000} /></label>
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
        <button className="btn" type="submit" disabled={busy}><Busy busy={busy}>{l ? 'Save' : 'Add lead'}</Busy></button>
        <button className="btn ghost" type="button" onClick={closeModal}>Cancel</button>
      </div>
    </form>
  );
}

/* ---------- one lead: where it is in the SOP, the step to finish, its history ---------- */
function StepAction({ l, run, busy, vpms }) {
  const { openModal } = usePortal();
  const [note, setNote] = useState('');
  const [temp, setTemp] = useState(l.temperature);
  const [amount, setAmount] = useState(String(l.invoiceAmount ?? l.value ?? ''));
  const [paid, setPaid] = useState(false);
  const [vpmId, setVpmId] = useState(l.vpmId ?? '');
  const [fuText, setFuText] = useState('');
  const [fuNext, setFuNext] = useState(() => ymd(new Date(Date.now() + 3 * 864e5)));
  const noteBox = <input className="in" value={note} onChange={e => setNote(e.target.value)} placeholder="A line for the record (optional)" maxLength={500} />;
  const go = (label, body) => <button className="btn" onClick={async () => { if (await ask(`${label}?\nRecords this step for ${l.society} and moves the lead on.`, { confirm: label })) void run(() => live.advanceLead(l.id, { note: note.trim(), ...body })); }} disabled={busy}><Busy busy={busy}>{label}</Busy> <ChevronRight size={14} /></button>;

  if (l.stage === 'approach') return <div className="step-act"><p>Reach the committee or the secretary, introduce Trinize and get a first meeting.</p>{noteBox}{go('First contact made')}</div>;
  if (l.stage === 'status') return (
    <div className="step-act">
      <p>How does the conversation stand after the first meeting?</p>
      <div className="seg wide" role="radiogroup" aria-label="Status">{['Hot', 'Warm', 'Cold'].map(t => <button key={t} type="button" className={temp === t ? 'on' : ''} onClick={() => setTemp(t)}>{t}</button>)}</div>
      {noteBox}{go('Record the status', { temperature: temp })}
    </div>
  );
  if (l.stage === 'followup') return (
    <div className="step-act">
      <p>Log each call or meeting and set the next follow-up. When they agree to go ahead, move on to the invoice.</p>
      <div className="fu-row">
        <input className="in" value={fuText} onChange={e => setFuText(e.target.value)} placeholder="What happened on this follow-up?" maxLength={2000} />
        <input className="in" type="date" value={fuNext} onChange={e => setFuNext(e.target.value)} aria-label="Next follow-up" />
        <button className="btn soft" disabled={busy || fuText.trim().length < 2} onClick={() => run(() => live.leadNote(l.id, { kind: 'followup', text: fuText.trim(), nextFollowUpAt: fuNext ? atNoon(fuNext) : null }), () => setFuText(''))}><MessageSquarePlus size={14} /> Log follow-up</button>
      </div>
      {go('They agreed — ready to invoice')}
    </div>
  );
  if (l.stage === 'invoice') return (
    <div className="step-act">
      <p>Raise the proforma invoice for the first term. It is kept on the lead; the society’s own invoices start once it is onboarded.</p>
      <div className="fu-row">
        <label className="fl" style={{ margin: 0 }}>Amount (₹)<input className="in num" inputMode="numeric" value={amount} onChange={e => setAmount(e.target.value.replace(/\D/g, '').slice(0, 9))} /></label>
        <label className="check" style={{ margin: 0, alignSelf: 'end' }}><input type="checkbox" checked={paid} onChange={e => setPaid(e.target.checked)} /><span>Already paid</span></label>
      </div>
      {noteBox}{go(l.invoiceRef ? 'Invoice ' + l.invoiceRef + ' sent' : 'Raise invoice' + (Number(amount) ? ' for ' + fmtI(Number(amount)) : ''), { amount: Number(amount) || undefined, paid })}
    </div>
  );
  if (l.stage === 'welcome') return <div className="step-act"><p>Send the welcome kit: the getting-started guide, the resident app links and the onboarding checklist.</p>{noteBox}{go('Welcome kit sent')}</div>;
  if (l.stage === 'vpm') return (
    <div className="step-act">
      <p>Allocate the property manager who will run this society from day one. Managers with room (under {VPM_CAPACITY} societies) are listed first, nearest to {l.city || 'the society'} first.</p>
      <select className="in" value={vpmId} onChange={e => setVpmId(e.target.value)} aria-label="Property manager">
        <option value="">Choose a property manager…</option>
        {suggestVpms(vpms, l.city ?? '', null).map(({ v, total, full, sameCity }) => <option key={v.id} value={v.id}>{v.name} · {total}/{VPM_CAPACITY} societies{full ? ' · full' : ''}{sameCity ? ` · ${sameCity} in ${l.city}` : ''}</option>)}
      </select>
      {noteBox}{go('Allocate', { vpmId: vpmId || undefined })}
    </div>
  );
  if (l.stage === 'onboarding') return (
    <div className="step-act">
      <p>Open the onboarding form, filled in from this lead. The society is created — and this lead marked onboarded — once its admin confirms by email.</p>
      <button className="btn" onClick={() => openModal(<Onboard lead={l} />)}><Building2 size={14} /> Open the onboarding form</button>
    </div>
  );
  return null;
}

function LeadModal({ id, steps, onChange }) {
  const { closeModal, openModal, toast, go, vpms } = usePortal();
  const [l, setL] = useState(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [losing, setLosing] = useState(false), [reason, setReason] = useState('');
  const [team, setTeam] = useState([]);
  const load = useCallback(() => live.lead(id).then(setL).catch(e => setError(e?.message ?? 'Couldn’t load the lead.')), [id]);
  // oxlint-disable-next-line react/set-state-in-effect -- reads from the server
  useEffect(() => { void load(); live.operators().then(setTeam).catch(() => {}); }, [load]);
  const run = async (f, after, gone = false) => {
    setBusy(true); setError('');
    try { await f(); after?.(); await Promise.all([gone ? null : load(), onChange()]); } catch (e) { setError(e?.message ?? 'Something went wrong.'); } finally { setBusy(false); }
  };
  if (!l) return error ? <Alert>{error}</Alert> : <div className="msub">Loading…</div>;
  const closed = l.stage === 'won' || l.stage === 'lost';
  const at = steps.findIndex(s => s.key === l.stage);
  return (
    <div className="lead-modal">
      <div className="lead-h">
        <div>
          <h2>{l.society}</h2>
          <div className="msub">{[l.city, l.kind, l.plots ? num(l.plots) + ' plots' : '', l.plan, l.value ? fmtL(l.value) + '/yr expected' : ''].filter(Boolean).join(' · ')}</div>
        </div>
        <div className="lead-tags">
          <Pill tone={TEMP_TONE[l.temperature]}>{l.temperature}</Pill>
          {l.stage === 'won' && <Pill tone="good">Onboarded</Pill>}
          {l.stage === 'lost' && <Pill tone="dim">Lost</Pill>}
        </div>
      </div>

      <ol className="sop" aria-label="SOP steps">
        {steps.map((s, n) => {
          const state = l.stage === 'won' || n < at ? 'done' : n === at ? 'on' : '';
          return <li key={s.key} className={state}><span>{state === 'done' ? <Check size={12} strokeWidth={3} /> : n + 1}</span><b>{s.name}</b></li>;
        })}
      </ol>

      <Alert>{error}</Alert>
      {!closed && <StepAction key={l.stage + l.updatedAt} l={l} run={run} busy={busy} vpms={vpms ?? []} />}
      {l.stage === 'won' && <div className="callout good"><Check size={16} /><div><b>Onboarded.</b> <button className="link" onClick={() => { closeModal(); go('a360', l.associationId); }}>Open the society’s account →</button></div></div>}
      {l.stage === 'lost' && <div className="callout bad"><XCircle size={16} /><div><b>Lost:</b> {l.lostReason}</div></div>}

      <div className="lead-facts">
        <div><span>Contact</span><b>{l.contactName || '—'}{l.contactRole ? ' · ' + l.contactRole : ''}</b><i>{[l.contactPhone, l.contactEmail].filter(Boolean).join(' · ') || 'no phone or email yet'}</i></div>
        <div><span>Looked after by</span><b>{l.ownerName ?? 'Nobody'}</b><i>{l.source ? 'Source: ' + l.source : ''}</i></div>
        <div><span>Next follow-up</span><b className={l.followUpDue ? 'due' : ''}>{l.nextFollowUpAt ? day(l.nextFollowUpAt) : '—'}</b><i>{l.followUpDue ? 'due' : ''}</i></div>
        <div><span>Invoice</span><b>{l.invoiceRef ?? '—'}</b><i>{l.invoiceAmount ? fmtI(l.invoiceAmount) + (l.paidAt ? ' · paid ' + day(l.paidAt) : ' · not paid yet') : ''}</i>
          {l.invoiceRef && !l.paidAt && <button className="btn sm soft" onClick={async () => { if (await ask(`Mark invoice ${l.invoiceRef} as paid?\n${l.society}${l.invoiceAmount ? ' · ' + fmtI(l.invoiceAmount) : ''} — record this only once the money has arrived.`, { confirm: 'Mark paid' })) void run(() => live.leadPaid(l.id)); }} disabled={busy}>Mark paid</button>}</div>
        <div><span>Welcome kit</span><b>{l.welcomeKitAt ? 'Sent ' + day(l.welcomeKitAt) : '—'}</b></div>
        <div><span>Property manager</span><b>{l.vpmName ?? '—'}</b></div>
      </div>

      <div className="lead-history">
        <h4>History</h4>
        <div className="add-note">
          <input className="in" value={note} onChange={e => setNote(e.target.value)} placeholder="Add a note…" maxLength={2000} onKeyDown={e => { if (e.key === 'Enter' && note.trim().length > 1) run(() => live.leadNote(l.id, { text: note.trim() }), () => setNote('')); }} />
          <button className="btn sm soft" disabled={busy || note.trim().length < 2} onClick={() => run(() => live.leadNote(l.id, { text: note.trim() }), () => setNote(''))}>Add</button>
        </div>
        <ul className="hist">
          {[...l.history].reverse().map((h, n) => <li key={n} className={h.kind}><b>{h.text}</b><span>{h.by} · {when(h.at)}</span></li>)}
        </ul>
      </div>

      <div className="flow-foot">
        {!closed && at > 0 && <button className="btn ghost sm" onClick={async () => { if (await ask(`Move ${l.society} back a step?\nThe lead returns to the previous stage.`, { confirm: 'Back a step' })) void run(() => live.leadBack(l.id)); }} disabled={busy}><ArrowLeft size={14} /> Back a step</button>}
        <button className="btn ghost sm" onClick={() => openModal(<LeadForm l={l} team={team} onDone={onChange} />)}><Pencil size={13} /> Edit details</button>
        <span className="spacer" />
        {l.stage === 'lost' && <button className="btn sm soft" onClick={async () => { if (await ask(`Reopen the lead for ${l.society}?\nIt goes back into the pipeline.`, { confirm: 'Reopen' })) void run(() => live.leadReopen(l.id)); }} disabled={busy}><RotateCcw size={13} /> Reopen</button>}
        {!closed && (losing ? (
          <span className="esc-now">
            <input className="in" value={reason} onChange={e => setReason(e.target.value)} placeholder="Why was it lost?" maxLength={300} autoFocus />
            <button className="btn sm danger" disabled={busy || reason.trim().length < 3} onClick={async () => { if (await ask(`Mark ${l.society} as lost?\nThe lead closes; you can reopen it later.`, { confirm: 'Mark lost', danger: true })) void run(() => live.leadLost(l.id, reason.trim()), () => setLosing(false)); }}>Mark lost</button>
          </span>
        ) : <button className="btn ghost sm danger-txt" onClick={() => setLosing(true)}><XCircle size={13} /> Lost</button>)}
        {l.stage !== 'won' && <button className="icon-act danger" title="Delete lead" aria-label="Delete lead" onClick={async () => { if (await ask(`Delete the lead for ${l.society}?\nIts history is deleted with it. This cannot be undone.`, { confirm: 'Delete', danger: true })) void run(async () => { await live.removeLead(l.id); closeModal(); toast('Lead deleted', l.society, 'check_mark_button'); }, undefined, true); }}><Trash2 size={15} /></button>}
      </div>
    </div>
  );
}

/* ---------- the funnel: how many leads are at (or past) each step, and what they are worth ---------- */
function Funnel({ steps, leads }) {
  const { showTip, hideTip } = usePortal();
  const reached = steps.map((s, n) => leads.filter(l => l.stage === 'won' || (l.step >= n && l.stage !== 'lost')));
  const max = Math.max(1, reached[0].length);
  return (
    <div className="funnel" role="img" aria-label={steps.map((s, n) => `${s.name}: ${reached[n].length}`).join(', ')}>
      {steps.map((s, n) => {
        const r = reached[n], value = r.reduce((a, l) => a + (l.value || 0), 0), here = leads.filter(l => l.stage === s.key).length;
        const pct = n ? Math.round((r.length / Math.max(1, reached[n - 1].length)) * 100) : 100;
        return (
          <div key={s.key} className="fn-row" onMouseMove={e => showTip(<><b>{s.name}</b>{r.length} reached · {here} here now · {fmtL(value)}/yr</>, e)} onMouseLeave={hideTip}>
            <span className="fn-l">{n + 1}. {s.name}</span>
            <span className="fn-track">{r.length > 0 && <span className="fn-bar" style={{ width: Math.max(8, (r.length / max) * 100) + '%', opacity: 1 - n * 0.08 }}><b className="num">{r.length}</b></span>}</span>
            <span className="fn-v num">{fmtL(value)}</span>
            <span className="fn-p num">{n ? pct + '%' : ''}</span>
          </div>
        );
      })}
    </div>
  );
}

export function Pipeline() {
  const { openModal } = usePortal();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [team, setTeam] = useState([]);
  const [now, setNow] = useState(() => Date.now());
  const load = useCallback(async () => {
    setNow(Date.now());
    try { setData(await live.leads()); setError(''); } catch (e) { setError(e?.message ?? 'Couldn’t load the pipeline.'); }
  }, []);
  // oxlint-disable-next-line react/set-state-in-effect -- reads from the server
  useEffect(() => { void load(); live.operators().then(setTeam).catch(() => {}); }, [load]);
  const steps = data?.steps ?? [], leads = data?.leads ?? [];
  const open = leads.filter(l => l.stage !== 'won' && l.stage !== 'lost');
  const due = open.filter(l => l.followUpDue);
  const unpaid = leads.filter(l => l.invoiceRef && !l.paidAt && l.stage !== 'lost');
  const won = leads.filter(l => l.stage === 'won'), lost = leads.filter(l => l.stage === 'lost');
  const add = () => openModal(<LeadForm team={team} onDone={load} />);
  const openLead = l => openModal(<LeadModal key={l.id} id={l.id} steps={steps} onChange={load} />);
  const editable = can('pipeline');

  return (
    <>
      <PageHead crumb="Sales" title="Sales pipeline">
        Every society the team is bringing in, through the SOP: <b>Approach client → Status → Follow-up → Invoice → Welcome kit → VPM allocation → Onboarding</b>. Click a lead to finish its current step.
      </PageHead>

      <div className="kpis">
        <Kpi label="Open leads" value={open.length} sub={fmtL(open.reduce((s, l) => s + (l.value || 0), 0)) + ' a year if all convert'} />
        <Kpi label="Follow-ups due" value={due.length} sub={due.length ? due.slice(0, 2).map(l => l.society.split(' ').slice(0, 2).join(' ')).join(', ') + (due.length > 2 ? '…' : '') : 'nothing overdue'} hot={due.length > 0} onClick={due.length ? () => openLead(due[0]) : undefined} />
        <Kpi label="Invoiced, not paid" value={fmtL(unpaid.reduce((s, l) => s + (l.invoiceAmount || 0), 0))} sub={unpaid.length + ' proforma invoice' + (unpaid.length === 1 ? '' : 's')} />
        <Kpi label="Won" value={won.length} sub={won.length + lost.length ? Math.round((won.length / (won.length + lost.length)) * 100) + '% of closed leads' : 'nothing closed yet'} />
      </div>

      {error && <Alert>{error}</Alert>}

      <div className="grid2">
        <div className="panel">
          <div className="panel-h"><div><h3>Conversion funnel</h3><div className="p-sub" style={{ marginBottom: 0 }}>Leads that reached each step, their expected annual value, and the share that made it from the step before</div></div></div>
          {leads.length ? <Funnel steps={steps} leads={leads} /> : <div className="empty" style={{ padding: '22px 0' }}>{data ? 'No leads yet.' : 'Loading…'}</div>}
        </div>
        <div className="panel">
          <div className="panel-h"><div><h3>Follow-ups</h3><div className="p-sub" style={{ marginBottom: 0 }}>Due first, then the next seven days</div></div></div>
          {(() => {
            const soon = open.filter(l => l.nextFollowUpAt && new Date(l.nextFollowUpAt).getTime() < now + 7 * 864e5).sort((p, q) => new Date(p.nextFollowUpAt) - new Date(q.nextFollowUpAt));
            return soon.length ? (
              <div className="fu-list">{soon.slice(0, 8).map(l => (
                <button key={l.id} className="fu-item" onClick={() => openLead(l)}>
                  <CalendarClock size={15} className={l.followUpDue ? 'due' : ''} />
                  <span><b>{l.society}</b><i>{l.stageName} · {l.contactName || 'no contact yet'}</i></span>
                  <span className={'fu-when' + (l.followUpDue ? ' due' : '')}>{l.followUpDue ? 'Due ' : ''}{day(l.nextFollowUpAt)}</span>
                </button>
              ))}</div>
            ) : <div className="empty" style={{ padding: '22px 0' }}>No follow-up is due this week.</div>;
          })()}
        </div>
      </div>

      <div className="panel">
        <div className="panel-h">
          <div><h3>The SOP board</h3><div className="p-sub" style={{ marginBottom: 0 }}>{open.length} open lead{open.length === 1 ? '' : 's'} · {won.length} won · {lost.length} lost</div></div>
          {editable && <button className="btn sm" onClick={add}><Plus size={14} /> Add lead</button>}
        </div>
        <div className="board">
          {steps.map((s, n) => {
            const here = open.filter(l => l.stage === s.key);
            return (
              <div key={s.key} className="board-col">
                <div className="board-h"><span className="bn">{n + 1}</span><b>{s.name}</b><i className="num">{here.length}</i></div>
                {here.map(l => (
                  <button key={l.id} className={'lead-card' + (l.followUpDue ? ' due' : '')} onClick={() => openLead(l)}>
                    <span className="lc-top"><b>{l.society}</b>{l.temperature === 'Hot' && <Flame size={13} className="hot" />}</span>
                    <span className="lc-sub">{[l.city, l.plots ? num(l.plots) + ' plots' : ''].filter(Boolean).join(' · ') || '—'}</span>
                    <span className="lc-foot">
                      <Pill tone={TEMP_TONE[l.temperature]}>{l.temperature}</Pill>
                      {l.value > 0 && <b className="num">{fmtL(l.value)}</b>}
                    </span>
                    {l.nextFollowUpAt && <span className={'lc-fu' + (l.followUpDue ? ' due' : '')}><CalendarClock size={11} /> {l.followUpDue ? 'Follow-up due ' : 'Next '}{day(l.nextFollowUpAt)}</span>}
                  </button>
                ))}
                {!here.length && <div className="board-empty">—</div>}
              </div>
            );
          })}
        </div>
        {(won.length > 0 || lost.length > 0) && (
          <div className="closed-row">
            {won.map(l => <button key={l.id} className="closed-chip won" onClick={() => openLead(l)}><Check size={12} /> {l.society}</button>)}
            {lost.map(l => <button key={l.id} className="closed-chip lost" onClick={() => openLead(l)} title={l.lostReason}><XCircle size={12} /> {l.society}</button>)}
          </div>
        )}
      </div>
    </>
  );
}
