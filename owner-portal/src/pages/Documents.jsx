import { FileText, Image, Trash2, Upload } from 'lucide-react';
import { useState } from 'react';
import { Pill } from '../components/ui';
import * as live from '../lib/live';
import { usePortal } from '../store/context';
import { Alert, Busy } from './AccountActions';
import { ACCEPT, DOC_KINDS, fileProblem, size } from '../lib/docs';

const day = iso => new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });

/* A society's papers: its agreement with Trinize, registration, KYC, bank proof. PDFs and photos only. */

const nameOf = f => f.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim().slice(0, 120);
const expiry = d => {
  if (!d.validUntil) return null;
  const days = Math.ceil((new Date(d.validUntil).getTime() - Date.now()) / 864e5);
  return days < 0 ? <Pill tone="bad">Expired {day(d.validUntil)}</Pill> : days <= 60 ? <Pill tone="warn">Ends {day(d.validUntil)}</Pill> : <Pill tone="good">Valid to {day(d.validUntil)}</Pill>;
};

function AddDocument({ a, onDone }) {
  const { closeModal, toast } = usePortal();
  const [file, setFile] = useState(null);
  const [kind, setKind] = useState(a.documents?.some(d => d.kind === 'Agreement') ? 'Other' : 'Agreement');
  const [name, setName] = useState('');
  const [until, setUntil] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const pick = e => { const f = e.target.files?.[0] ?? null; setFile(f); setError(fileProblem(f)); if (f && !name) setName(nameOf(f)); };
  const submit = async e => {
    e.preventDefault();
    const err = fileProblem(file) || (name.trim().length < 1 ? 'Give the document a name.' : '');
    setError(err);
    if (err || busy) return;
    setBusy(true);
    try {
      const up = await live.uploadFile(file);
      await live.addDocument(a.id, { kind, name: name.trim(), url: up.url, bytes: up.bytes, ...(until ? { validUntil: new Date(until + 'T23:59:00+05:30').toISOString() } : {}) });
      await onDone();
      closeModal();
      toast(kind === 'Other' ? 'Document added' : kind + ' added', name.trim() + ' · ' + a.n, 'page_facing_up');
    } catch (e2) { setError(e2?.message ?? 'Something went wrong.'); setBusy(false); }
  };
  return (
    <form onSubmit={submit} noValidate>
      <h2>Add a document</h2>
      <div className="msub">Keep {a.n}’s agreement and papers with the account. PDFs and photos up to 8 MB.</div>
      <Alert>{error}</Alert>
      <label className={'drop' + (file ? ' has' : '')}>
        <input type="file" accept={ACCEPT} onChange={pick} />
        <Upload size={20} />
        {file ? <><b>{file.name}</b><span>{size(file.size)} · choose another to replace it</span></> : <><b>Choose a file</b><span>PDF, JPEG, PNG, WebP or HEIC</span></>}
      </label>
      <div className="form-grid" style={{ marginTop: 12 }}>
        <label className="fl">Type<select className="in" value={kind} onChange={e => setKind(e.target.value)}>{DOC_KINDS.map(k => <option key={k}>{k}</option>)}</select></label>
        <label className="fl">{kind === 'Agreement' ? 'Agreement ends on' : 'Valid until'} <i>(optional)</i><input className="in" type="date" value={until} onChange={e => setUntil(e.target.value)} /></label>
        <label className="fl wide">Name<input className="in" value={name} onChange={e => setName(e.target.value)} maxLength={120} placeholder="e.g. Service agreement 2026–27" /></label>
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 14, flexWrap: 'wrap' }}>
        <button className="btn" type="submit" disabled={busy}><Busy busy={busy}>Upload document</Busy></button>
        <button className="btn ghost" type="button" onClick={closeModal}>Cancel</button>
      </div>
    </form>
  );
}

function RemoveDocument({ d, onDone }) {
  const { closeModal, toast } = usePortal();
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const go = async () => {
    setBusy(true);
    try { await live.removeDocument(d.id); await onDone(); closeModal(); toast('Document removed', d.name, 'check_mark_button'); } catch (e) { setError(e?.message ?? 'Something went wrong.'); setBusy(false); }
  };
  return (
    <>
      <h2>Remove “{d.name}”?</h2>
      <div className="msub">It is taken off this society’s documents. Upload it again if you need it back.</div>
      <Alert>{error}</Alert>
      <div style={{ display: 'flex', gap: 8 }}>
        <button className="btn danger" onClick={go} disabled={busy}><Busy busy={busy}>Remove</Busy></button>
        <button className="btn ghost" onClick={closeModal}>Keep it</button>
      </div>
    </>
  );
}

/** on Association 360 */
export function DocumentsPanel({ a, onChange }) {
  const { openModal } = usePortal();
  const docs = a.documents ?? [];
  const agreement = docs.find(d => d.kind === 'Agreement');
  return (
    <div className="panel" id="documents">
      <div className="panel-h">
        <div><h3>Documents & agreement</h3><div className="p-sub" style={{ marginBottom: 0 }}>{agreement ? 'Agreement on file' : <span style={{ color: 'var(--warn)' }}>No signed agreement on file yet</span>} · {docs.length} document{docs.length === 1 ? '' : 's'}</div></div>
        <button className="btn sm" onClick={() => openModal(<AddDocument a={a} onDone={onChange} />)}><Upload size={14} /> Add document</button>
      </div>
      {docs.length ? (
        <div className="doc-list">
          {docs.map(d => (
            <div key={d.id} className="doc-row">
              <span className={'doc-ic ' + (/\.pdf$/i.test(d.url) ? 'pdf' : 'img')}>{/\.pdf$/i.test(d.url) ? <FileText size={17} /> : <Image size={17} />}</span>
              <div className="doc-main">
                <a href={d.url} target="_blank" rel="noopener noreferrer"><b>{d.name}</b></a>
                <span>{d.kind} · {size(d.bytes)} · added by {d.uploadedBy} on {day(d.createdAt)}</span>
              </div>
              {expiry(d)}
              <button className="icon-act danger" onClick={() => openModal(<RemoveDocument d={d} onDone={onChange} />)} aria-label={'Remove ' + d.name} title="Remove"><Trash2 size={15} /></button>
            </div>
          ))}
        </div>
      ) : <div className="empty" style={{ padding: '18px 0' }}>Upload the signed agreement, the registration certificate and KYC papers so the whole team can find them.</div>}
      <div className="f-note">Anyone with a document’s link can open it, so share links only with people who should see the paper.</div>
    </div>
  );
}
