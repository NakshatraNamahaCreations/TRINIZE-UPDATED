import {
  Alarm, ArrowCounterClockwise, ArrowsClockwise, CalendarPlus, ChatText, CheckCircle, Eye, HandPalm, LockSimple, Phone, Play, Receipt, Truck, Wrench,
} from '@phosphor-icons/react';
import { useState } from 'react';
import { API_URL, upload } from '../lib/api';
import { invalidate, useData } from '../lib/cache';
import { fileUrl, hhmm, isOpen, rupees, shortDay, dayOf, span, targetHours, when } from '../lib/format';
import {
  addInvoice, addNote, addSiteItem, decideEstimate, invoicesFor, messages, move, postUpdate, sendMessage, setEstimate, setInvoice, setPriority, ticket, vendorProgress, vendors,
  type Status, type Ticket, type VendorState,
} from '../lib/vpm';
import { useBoard } from '../lib/hooks';
import { attempt, Avatar, confirmBox, Chip, Drawer, Failed, Loading, Modal, Pri, StatusChip } from './ui';
import { TatLadder } from './Tat';

const PRIORITIES: Ticket['priority'][] = ['Low', 'Medium', 'High', 'Emergency'];
const VENDOR_STEPS: Exclude<VendorState, 'Assigned'>[] = ['Accepted', 'Scheduled', 'Visited', 'Completed'];

export function RequestDrawer({ aid, refNo, society, onClose }: { aid: string; refNo: string; society: string; onClose: () => void }) {
  const key = `issue:${aid}:${refNo}`;
  const t = useData(key, () => ticket(aid, refNo));
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<null | 'vendor' | 'hold' | 'fixed' | 'visit' | 'estimate'>(null);
  const changed = () => invalidate(key, 'issues', 'me', 'board', 'imsg:' + aid + ':' + refNo);
  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    setBusy(true);
    const done = await attempt(fn, ok);
    setBusy(false);
    if (done) changed();
    return done;
  };
  const go = (to: Status, o: Parameters<typeof move>[3] = {}, ok?: string) => run(() => move(aid, refNo, to, o), ok ?? `Moved to ${to}`);

  if (t.error && !t.data) return <Drawer title={refNo} onClose={onClose}><Failed error={t.error} retry={t.reload} /></Drawer>;
  if (!t.data) return <Drawer eyebrow={`${refNo} · ${society}`} title="…" onClose={onClose}><Loading rows={3} /></Drawer>;
  const x = t.data;
  const late = isOpen(x.status) && x.status !== 'On Hold' && new Date(x.slaDueAt).getTime() < Date.now();
  const target = targetHours(x);

  return (
    <Drawer eyebrow={`${x.ref} · ${society}`} title={x.title} onClose={onClose}>
      <div className="row wrap">
        <StatusChip s={x.status} />
        <Pri p={x.priority} />
        <Chip plain>{x.category}</Chip>
        {/* the priority deadline's escalation to the committee; with the TAT ladder on, "Escalated" belongs to the ladder */}
        {x.escalated && <Chip tone="red" plain>{x.tat ? 'Committee told' : 'Escalated'}</Chip>}
        {late
          ? <span className="red strong small row" style={{ gap: 4 }}><Alarm size={15} />Past its {target} h target by {span(Date.now() - new Date(x.slaDueAt).getTime())}</span>
          : isOpen(x.status) && x.status !== 'On Hold' && <span className="muted small row" style={{ gap: 4 }}><Alarm size={15} />Target {when(x.slaDueAt)}</span>}
      </div>

      {/* what can happen next, from where it is now */}
      <div className="row wrap">
        {x.status === 'Submitted' && <button className="btn primary" disabled={busy} onClick={async () => { if (await confirmBox(`Pick up ${refNo}?\nThe resident is told you’re on it.`, { confirm: 'Pick it up' })) void go('Acknowledged', {}, 'Picked up — the resident is told'); }}><Eye size={17} />Pick it up</button>}
        {(x.status === 'Acknowledged' || x.status === 'On Hold') && <button className="btn primary" disabled={busy} onClick={() => setDialog('vendor')}><Truck size={17} />{x.vendor ? 'Send back to a vendor' : 'Assign a vendor'}</button>}
        {(x.status === 'Assigned' || x.status === 'On Hold') && x.vendor && <button className="btn" disabled={busy} onClick={async () => { if (await confirmBox(`Mark ${refNo} as work started?\nThe resident sees that work has begun.`, { confirm: 'Work started' })) void go('In Progress', {}, 'Work started'); }}><Play size={17} />Work started</button>}
        {['Acknowledged', 'Assigned', 'In Progress', 'On Hold'].includes(x.status) && <button className={x.status === 'Acknowledged' || x.status === 'On Hold' ? 'btn' : 'btn primary'} disabled={busy} onClick={() => setDialog('fixed')}><CheckCircle size={17} />Mark as fixed</button>}
        {(x.status === 'Assigned' || x.status === 'In Progress') && <button className="btn" disabled={busy} onClick={() => setDialog('vendor')}><ArrowsClockwise size={17} />Change vendor</button>}
        {['Acknowledged', 'Assigned', 'In Progress'].includes(x.status) && <button className="btn" disabled={busy} onClick={() => setDialog('hold')}><HandPalm size={17} />On hold</button>}
        {isOpen(x.status) && <button className="btn" disabled={busy} onClick={() => setDialog('visit')}><CalendarPlus size={17} />Add to a visit</button>}
        {x.status === 'Resolved' && <button className="btn primary" disabled={busy} onClick={async () => { if (await confirmBox(`Close ${refNo}?\nIt leaves your open list.`, { confirm: 'Close' })) void go('Closed', {}, 'Closed'); }}><CheckCircle size={17} />Close</button>}
        {x.status === 'Resolved' && <button className="btn" disabled={busy} onClick={async () => { if (await confirmBox(`Reopen ${refNo}?\nIt goes back on your open list as not fixed yet.`, { confirm: 'Reopen' })) void go('Acknowledged', { note: 'Reopened — not fixed yet' }, 'Reopened'); }}><ArrowCounterClockwise size={17} />Reopen</button>}
      </div>

      <TatLadder tat={x.tat} status={x.status} />

      <div className="panel grid g2">
        <div>
          <div className="strong" style={{ marginBottom: 10 }}>Reported by</div>
          {x.reporter ? (
            <div className="row">
              <Avatar name={x.reporter} />
              <div><div className="strong">{x.reporter}</div><div className="muted small">{[x.unit, society].filter(Boolean).join(' · ')}</div></div>
            </div>
          ) : <div className="muted">Logged by the office{x.unit ? ` · ${x.unit}` : ''}</div>}
          {x.reporterPhone && <a className="btn sm mt-s" href={`tel:+91${x.reporterPhone}`}><Phone size={15} />+91 {x.reporterPhone}</a>}
        </div>
        <div>
          <div className="strong" style={{ marginBottom: 10 }}>Details</div>
          <dl className="dl">
            <dt>Raised</dt><dd>{when(x.createdAt)}</dd>
            <dt>Where</dt><dd>{x.location || (x.scope === 'common' ? 'Common area' : x.unit ?? '—')}{x.scope === 'common' ? ' · common area' : ''}</dd>
            {x.asset && <><dt>Asset</dt><dd>{x.asset}</dd></>}
            <dt>Vendor</dt><dd>{x.vendor ? <>{x.vendor}{x.vendorState ? ` · ${x.vendorState}` : ''}{x.scheduledAt ? ` · ${when(x.scheduledAt)}` : ''}</> : <span className="muted">Not assigned</span>}</dd>
            <dt>Priority</dt>
            <dd><select className="select" style={{ height: 30, width: 150 }} value={x.priority} disabled={busy || !isOpen(x.status)} onChange={async e => { const p = e.target.value as Ticket['priority']; if (await confirmBox(`Change ${refNo}’s priority to ${p}?\nIts response target changes with it.`, { confirm: 'Change it' })) void run(() => setPriority(aid, refNo, p), 'Priority changed'); }}>
              {PRIORITIES.map(p => <option key={p}>{p}</option>)}
            </select></dd>
          </dl>
          {x.updates[0]?.text && <div className="small mt-s" style={{ color: 'var(--ink-2)' }}>“{x.updates[0].text}”</div>}
          {x.accessNote && <div className="small muted mt-s">Access: {x.accessNote}</div>}
        </div>
      </div>

      {x.vendor && ['Assigned', 'In Progress', 'On Hold'].includes(x.status) && (
        <div className="panel">
          <div className="row wrap">
            <Wrench size={18} /><b>Vendor’s progress</b><span className="muted small">— what {x.vendor} told you</span>
            <div className="seg" style={{ marginLeft: 'auto' }}>
              {VENDOR_STEPS.map(s => <button key={s} className={x.vendorState === s ? 'on' : ''} disabled={busy} onClick={async () => { if (await confirmBox(`Record the vendor as “${s}”?`, { confirm: 'Record it' })) void run(() => vendorProgress(aid, refNo, s), `Vendor: ${s}`); }}>{s}</button>)}
            </div>
          </div>
        </div>
      )}

      <div className="panel">
        <div className="row wrap">
          <Receipt size={18} /><b>Cost</b>
          <span className="muted small">Estimate {rupees(x.costEstimate)}{x.costActual != null ? ` · final ${rupees(x.costActual)}` : ''}</span>
          {x.approval === 'pending' && <Chip tone="amber">Waiting for the society’s yes</Chip>}
          {x.ownerApproval === 'pending' && <Chip tone="amber">Waiting for the flat owner</Chip>}
          {x.approval === 'approved' && <Chip tone="green">Approved</Chip>}
          {x.approval === 'rejected' && <Chip tone="red">Rejected</Chip>}
          {x.estimateFile && <a className="small" href={fileUrl(API_URL, x.estimateFile)} target="_blank" rel="noreferrer">Quote</a>}
          <div style={{ marginLeft: 'auto' }} className="row">
            {x.approval === 'pending' && <>
              <button className="btn sm" disabled={busy} onClick={async () => { if (await confirmBox(`Approve the estimate of ${rupees(x.costEstimate)}?\nThe vendor can go ahead with the work.`, { confirm: 'Approve' })) void run(() => decideEstimate(aid, refNo, 'approved'), 'Estimate approved'); }}>Approve</button>
              <button className="btn sm danger" disabled={busy} onClick={async () => { if (await confirmBox(`Reject the estimate of ${rupees(x.costEstimate)}?\nThe vendor will need to send a new one.`, { confirm: 'Reject', danger: true })) void run(() => decideEstimate(aid, refNo, 'rejected'), 'Estimate rejected'); }}>Reject</button>
            </>}
            {isOpen(x.status) && <button className="btn sm" disabled={busy} onClick={() => setDialog('estimate')}>{x.costEstimate != null ? 'Change estimate' : 'Add estimate'}</button>}
          </div>
        </div>
      </div>

      {x.vendor && <Bills aid={aid} refNo={refNo} onDone={changed} />}

      <Composer aid={aid} refNo={refNo} reporter={x.reporter} onDone={changed} />
      <VendorThread aid={aid} refNo={refNo} hasVendor={!!x.vendor} />
      <Timeline x={x} />

      {dialog === 'vendor' && <VendorDialog aid={aid} x={x} onClose={() => setDialog(null)} onDone={async (vendorId, reason, note) => {
        // a job with another vendor already: it pauses, then goes to the new one (the server keeps the reason as a staff note)
        const ok = await run(async () => {
          if (x.status === 'Assigned' || x.status === 'In Progress') await move(aid, refNo, 'On Hold', { note: 'Changing vendor' });
          await move(aid, refNo, 'Assigned', { vendorId, reason: reason || undefined, note: note || undefined });
        }, 'Vendor assigned — the resident is told');
        if (ok) setDialog(null);
      }} />}
      {dialog === 'hold' && <NoteDialog title="Put on hold" label="What is it waiting for?" placeholder="e.g. a spare part, the committee’s approval, access to the flat" required
        onClose={() => setDialog(null)} onDone={async note => { if (await go('On Hold', { note }, 'On hold — the resident is told')) setDialog(null); }} />}
      {dialog === 'fixed' && <NoteDialog title="Mark as fixed" label="What was done? The resident sees this and is asked to confirm." placeholder="e.g. Replaced the faulty contactor; lift tested and running." required
        onClose={() => setDialog(null)} onDone={async note => { if (await go('Resolved', { note }, 'Marked fixed — the resident is asked to confirm')) setDialog(null); }} />}
      {dialog === 'estimate' && <EstimateDialog x={x} onClose={() => setDialog(null)} onDone={async (amount, scope, file) => { if (await run(() => setEstimate(aid, refNo, amount, scope, file), 'Estimate saved')) setDialog(null); }} />}
      {dialog === 'visit' && <VisitDialog aid={aid} x={x} onClose={() => setDialog(null)} onDone={async (date, time) => {
        if (await run(() => addSiteItem(aid, { date, time: time || undefined, title: x.title, kind: 'Follow-up', issueRef: refNo, location: x.location || undefined }), `Added to the visit on ${shortDay(dayOf(date))}`)) setDialog(null);
      }} />}
    </Drawer>
  );
}

function Composer({ aid, refNo, reporter, onDone }: { aid: string; refNo: string; reporter: string | null; onDone: () => void }) {
  const [text, setText] = useState('');
  const [mode, setMode] = useState<'public' | 'note'>('public');
  const [busy, setBusy] = useState(false);
  const post = async () => {
    if (!text.trim()) return;
    setBusy(true);
    const ok = await attempt(() => (mode === 'public' ? postUpdate(aid, refNo, text.trim()) : addNote(aid, refNo, text.trim())), mode === 'public' ? 'Update posted — the resident is told' : 'Note saved');
    setBusy(false);
    if (ok) { setText(''); onDone(); }
  };
  const first = reporter?.split(' ')[0];
  return (
    <div>
      <div className="strong" style={{ marginBottom: 8 }}>Add an update</div>
      <textarea className="input" value={text} onChange={e => setText(e.target.value)} maxLength={mode === 'public' ? 500 : 1000}
        placeholder={mode === 'public' ? `Write an update${first ? ' for ' + first : ''} — they see it in the app` : 'A private note for you and the office — residents never see it'} />
      <div className="row mt-s">
        <div className="seg">
          <button className={mode === 'public' ? 'on' : ''} onClick={() => setMode('public')}><Eye size={16} />Resident can see</button>
          <button className={mode === 'note' ? 'on' : ''} onClick={() => setMode('note')}><LockSimple size={16} />Internal note</button>
        </div>
        <button className="btn primary" style={{ marginLeft: 'auto' }} disabled={busy || !text.trim()} onClick={() => void post()}>Post</button>
      </div>
    </div>
  );
}

/** messages on the request between the office, the resident and the vendor */
function VendorThread({ aid, refNo, hasVendor }: { aid: string; refNo: string; hasVendor: boolean }) {
  const key = `imsg:${aid}:${refNo}`;
  const list = useData(key, () => messages(aid, refNo));
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  if (!list.data?.length && !hasVendor) return null;
  const send = async () => {
    setBusy(true);
    const ok = await attempt(() => sendMessage(aid, refNo, text.trim()));
    setBusy(false);
    if (ok) { setText(''); invalidate(key); }
  };
  return (
    <div>
      <div className="row" style={{ marginBottom: 8 }}><ChatText size={18} /><b>Messages on this request</b><span className="muted small">with the resident and the vendor</span></div>
      <div className="panel stack" style={{ gap: 8 }}>
        {!list.data?.length && <div className="muted small">No messages yet.</div>}
        {list.data?.map(m => (
          <div key={m.id} className="small"><b>{m.by ?? (m.from === 'vendor' ? 'Vendor' : m.from === 'resident' ? 'Resident' : 'Office')}</b> <span className="muted">· {when(m.at)}</span><div>{m.text}</div></div>
        ))}
        <div className="row">
          <input className="input" value={text} onChange={e => setText(e.target.value)} placeholder="Write a message…" onKeyDown={e => { if (e.key === 'Enter' && text.trim()) void send(); }} />
          <button className="btn" disabled={busy || !text.trim()} onClick={() => void send()}>Send</button>
        </div>
      </div>
    </div>
  );
}

function Timeline({ x }: { x: Ticket }) {
  type E = { at: string; text: string; by: string; note?: boolean };
  const events: E[] = [
    ...x.timeline.map(e => ({ at: e.at, text: e.note ? `${e.status}: ${e.note}` : e.status === 'Submitted' ? 'Raised' : `Moved to ${e.status}`, by: '' })),
    ...x.updates.filter(u => u.text).map(u => ({ at: u.at, text: u.text, by: x.reporter ? `${x.reporter} (resident)` : 'Resident' })),
    ...x.internalNotes.map(n => ({ at: n.at, text: n.text, by: n.by ? `${n.by} · internal note` : 'Internal note', note: true })),
  ].sort((a, b) => b.at.localeCompare(a.at));
  return (
    <div>
      <div className="strong" style={{ marginBottom: 6 }}>Timeline</div>
      {events.map((e, i) => (
        <div key={i} className="ev">
          <span className={'ico' + (e.note ? ' note' : '')}>{e.note ? <LockSimple size={15} /> : <Wrench size={15} />}</span>
          <div><div>{e.text}</div><div className="meta">{[e.by, when(e.at)].filter(Boolean).join(' · ')}</div></div>
        </div>
      ))}
      {x.updates.some(u => u.photoUrl) && (
        <div className="row wrap mt-s">{x.updates.filter(u => u.photoUrl).map((u, i) => <a key={i} href={fileUrl(API_URL, u.photoUrl)} target="_blank" rel="noreferrer"><img src={fileUrl(API_URL, u.photoUrl)} alt="Update" style={{ width: 96, height: 72, objectFit: 'cover', borderRadius: 8 }} /></a>)}</div>
      )}
    </div>
  );
}

function VendorDialog({ aid, x, onClose, onDone }: { aid: string; x: Ticket; onClose: () => void; onDone: (vendorId: string, reason: string, note: string) => void }) {
  const list = useData(`vendors:${aid}`, () => vendors(aid));
  const [pick, setPick] = useState(x.status === 'On Hold' && x.vendorId ? x.vendorId : '');
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const changing = !!x.vendorId && pick !== '' && pick !== x.vendorId;
  const sorted = [...(list.data ?? [])].sort((a, b) => Number(b.category === x.category) - Number(a.category === x.category) || a.openJobs - b.openJobs);
  return (
    <Modal title={x.vendor ? 'Choose the vendor' : 'Assign a vendor'} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!pick || (changing && reason.trim().length < 5) || (pick === x.vendorId && (x.status === 'Assigned' || x.status === 'In Progress'))} onClick={() => onDone(pick, changing ? reason.trim() : '', note.trim())}>Assign</button></>}>
      <div className="form">
        {list.error && <Failed error={list.error} />}
        {!list.data && !list.error && <Loading />}
        {list.data && !list.data.length && <div className="notice warn">This society has no vendors yet. Add one on the Vendors page.</div>}
        <div className="stack" style={{ gap: 8, maxHeight: 320, overflowY: 'auto' }}>
          {sorted.map(v => (
            <label key={v.id} className="panel row" style={{ cursor: 'pointer', borderColor: pick === v.id ? 'var(--accent-2)' : undefined }}>
              <input type="radio" name="vendor" checked={pick === v.id} onChange={() => setPick(v.id)} />
              <div style={{ flex: 1 }}><div className="strong">{v.name}{v.id === x.vendorId ? <span className="muted small"> · current</span> : ''}</div><div className="muted small">{v.category} · {v.openJobs} open {v.openJobs === 1 ? 'job' : 'jobs'}{v.rating != null ? ` · ★ ${v.rating}` : ''}</div></div>
            </label>
          ))}
        </div>
        {changing && <label className="field"><span>Why change the vendor? (kept as a staff note)</span><input className="input" value={reason} onChange={e => setReason(e.target.value)} placeholder="e.g. No response for two days" /></label>}
        <label className="field"><span>Note for the resident (optional)</span><input className="input" value={note} onChange={e => setNote(e.target.value)} placeholder="e.g. Technician will come tomorrow morning" maxLength={500} /></label>
      </div>
    </Modal>
  );
}

function NoteDialog({ title, label, placeholder, required, onClose, onDone }: { title: string; label: string; placeholder: string; required?: boolean; onClose: () => void; onDone: (note: string) => void }) {
  const [note, setNote] = useState('');
  return (
    <Modal title={title} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={required && !note.trim()} onClick={() => onDone(note.trim())}>{title}</button></>}>
      <label className="field"><span>{label}</span><textarea className="input" autoFocus value={note} onChange={e => setNote(e.target.value)} placeholder={placeholder} maxLength={500} /></label>
    </Modal>
  );
}

function EstimateDialog({ x, onClose, onDone }: { x: Ticket; onClose: () => void; onDone: (amount: number, scope: 'unit' | 'common', file: string | null | undefined) => void }) {
  const [amount, setAmount] = useState(x.costEstimate != null ? String(x.costEstimate) : '');
  const [scope, setScope] = useState<'unit' | 'common'>(x.scope);
  /** the quote or bill picture: a /files/… path once uploaded; undefined leaves the one already there */
  const [file, setFile] = useState<string | null | undefined>(undefined);
  const [uploading, setUploading] = useState(false);
  const n = Number(amount);
  const pick = async (f: File) => {
    setUploading(true);
    await attempt(async () => setFile((await upload(f)).replace(/^https?:\/\/[^/]+/, '')));
    setUploading(false);
  };
  const shown = file === undefined ? x.estimateFile : file;
  return (
    <Modal title="Repair estimate" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!(n > 0) || uploading} onClick={() => onDone(Math.round(n), scope, file)}>Save</button></>}>
      <div className="form">
        <label className="field"><span>Amount (₹)</span><input className="input" inputMode="numeric" autoFocus value={amount} onChange={e => setAmount(e.target.value.replace(/[^\d]/g, ''))} /></label>
        <div className="field"><span>Who pays and approves</span>
          <div className="seg">
            <button className={scope === 'common' ? 'on' : ''} onClick={() => setScope('common')}>Society (common area)</button>
            <button className={scope === 'unit' ? 'on' : ''} onClick={() => setScope('unit')}>Flat owner (inside the flat)</button>
          </div>
        </div>
        <div className="field"><span>Quote or bill (photo, optional)</span>
          <div className="row">
            {shown ? <a href={fileUrl(API_URL, shown)} target="_blank" rel="noreferrer"><img src={fileUrl(API_URL, shown)} alt="Quote" style={{ width: 64, height: 64, objectFit: 'cover', borderRadius: 8 }} /></a> : null}
            <label className="btn sm"><Receipt size={15} />{uploading ? 'Uploading…' : shown ? 'Replace' : 'Attach photo'}<input type="file" accept="image/*" hidden onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void pick(f); }} /></label>
            {shown && <button className="btn sm ghost" onClick={() => setFile(null)}>Remove</button>}
          </div>
        </div>
        <p className="small muted" style={{ margin: 0 }}>Over the society’s limit, the work waits for approval before it can start. A repair inside a flat waits for the owner’s yes, and they see this picture.</p>
      </div>
    </Modal>
  );
}

/** the vendor's bills on this job: entered by the manager, then approved and paid (an approved bill becomes the actual cost) */
function Bills({ aid, refNo, onDone }: { aid: string; refNo: string; onDone: () => void }) {
  const key = `bills:${aid}:${refNo}`;
  const list = useData(key, () => invoicesFor(aid, refNo));
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [photo, setPhoto] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const after = () => { invalidate(key); onDone(); };
  const add = async () => {
    setBusy(true);
    if (await attempt(() => addInvoice(aid, refNo, Math.round(Number(amount)), note.trim(), photo ?? undefined), 'Bill recorded')) { setAmount(''); setNote(''); setPhoto(null); after(); }
    setBusy(false);
  };
  const set = async (id: string, status: 'Approved' | 'Paid' | 'Rejected') => { setBusy(true); if (await attempt(() => setInvoice(aid, id, status), `Bill ${status.toLowerCase()}`)) after(); setBusy(false); };
  const TONE = { Pending: 'amber', Approved: 'blue', Paid: 'green', Rejected: 'red' } as const;
  return (
    <div className="panel">
      <div className="row"><Receipt size={18} /><b>Vendor’s bills</b><span className="muted small">an approved bill becomes the job’s actual cost</span></div>
      <div className="stack mt-s" style={{ gap: 6 }}>
        {list.data?.map(b => (
          <div key={b.id} className="row wrap" style={{ borderTop: '1px solid var(--line-2)', paddingTop: 6 }}>
            <b>{rupees(b.amount)}</b><span className="small muted">{b.vendor}{b.note ? ` · ${b.note}` : ''}</span>
            {b.fileUrl && <a className="small" href={fileUrl(API_URL, b.fileUrl)} target="_blank" rel="noreferrer">Bill</a>}
            <Chip tone={TONE[b.status]}>{b.status}</Chip>
            <div className="row" style={{ marginLeft: 'auto' }}>
              {b.status === 'Pending' && <><button className="btn sm" disabled={busy} onClick={async () => { if (await confirmBox(`Approve this bill?\n${b.vendor} · ${rupees(b.amount)} — it moves on to be paid.`, { confirm: 'Approve' })) void set(b.id, 'Approved'); }}>Approve</button><button className="btn sm danger" disabled={busy} onClick={async () => { if (await confirmBox(`Reject this bill?\n${b.vendor} · ${rupees(b.amount)} — the vendor will need to send a new one.`, { confirm: 'Reject', danger: true })) void set(b.id, 'Rejected'); }}>Reject</button></>}
              {b.status === 'Approved' && <button className="btn sm" disabled={busy} onClick={async () => { if (await confirmBox(`Mark this bill as paid?\n${b.vendor} · ${rupees(b.amount)} — only once the money has gone to the vendor.`, { confirm: 'Mark paid' })) void set(b.id, 'Paid'); }}>Mark paid</button>}
            </div>
          </div>
        ))}
        {list.data && !list.data.length && <div className="small muted">No bills yet.</div>}
      </div>
      <div className="row wrap mt-s">
        <input className="input" style={{ width: 130 }} inputMode="numeric" placeholder="Amount ₹" value={amount} onChange={e => setAmount(e.target.value.replace(/[^\d]/g, ''))} />
        <input className="input" style={{ flex: 1, minWidth: 160 }} placeholder="Note (optional), e.g. invoice no." value={note} onChange={e => setNote(e.target.value)} maxLength={500} />
        <label className="btn sm">{photo ? photo.name.slice(0, 16) : 'Photo'}<input type="file" accept="image/*,application/pdf" hidden onChange={e => setPhoto(e.target.files?.[0] ?? null)} /></label>
        <button className="btn sm primary" disabled={busy || !(Number(amount) > 0)} onClick={() => void add()}>Add bill</button>
      </div>
    </div>
  );
}

function VisitDialog({ aid, x, onClose, onDone }: { aid: string; x: Ticket; onClose: () => void; onDone: (date: string, time: string) => void }) {
  const b = useBoard(aid);
  const today = b.data?.[0]?.today ?? '';
  const days = (b.data?.[0]?.days ?? []).filter(d => d.status === 'Planned' && !d.checkedOutAt && (d.date >= today || !!d.checkedInAt));
  const [date, setDate] = useState('');
  const [time, setTime] = useState('');
  const chosen = date || days[0]?.date || '';
  return (
    <Modal title="Add to a visit" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!chosen} onClick={() => onDone(chosen, time)}>Add to the visit</button></>}>
      <div className="form">
        <p className="muted" style={{ margin: 0 }}>“{x.title}” goes on the visit’s checklist, linked to {x.ref}.</p>
        {b.error && <Failed error={b.error} />}
        {!b.data && !b.error && <Loading />}
        {b.data && !days.length && <div className="notice warn">No visit is planned in the next four weeks. Set the regular visit on the Visits page first.</div>}
        {days.length > 0 && (
          <div className="two">
            <label className="field"><span>Visit</span>
              <select className="select" value={chosen} onChange={e => setDate(e.target.value)}>
                {days.map(d => <option key={d.date} value={d.date}>{shortDay(dayOf(d.date))} · {hhmm(d.start)}–{hhmm(d.end)}</option>)}
              </select>
            </label>
            <label className="field"><span>Time (optional)</span><input className="input" type="time" value={time} onChange={e => setTime(e.target.value)} /></label>
          </div>
        )}
      </div>
    </Modal>
  );
}
