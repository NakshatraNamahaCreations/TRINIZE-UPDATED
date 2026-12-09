import { CircleAlert, LoaderCircle, Mail } from 'lucide-react';
import { useState } from 'react';
import { useAuth, usePortal } from '../store/context';
import { emailAnswer } from '../lib/live';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Email an assistant answer or the summary: to yourself unless you type another address. Connected mode only. */
export function EmailAnswer({ subject: first, text: body }) {
  const { closeModal, toast } = usePortal();
  const { session } = useAuth();
  const [to, setTo] = useState('');
  const [subject, setSubject] = useState(first.slice(0, 150));
  const [text, setText] = useState(body.slice(0, 8000));
  const [busy, setBusy] = useState(false), [error, setError] = useState('');

  const send = async e => {
    e.preventDefault();
    const addr = to.trim();
    const err = addr && !EMAIL_RE.test(addr) ? 'Enter a valid email address, or leave it empty to send it to yourself.'
      : !subject.trim() ? 'Add a subject.' : !text.trim() ? 'There is nothing to send.' : '';
    setError(err);
    if (err || busy) return;
    setBusy(true);
    try {
      const r = await emailAnswer({ ...(addr ? { to: addr } : {}), subject: subject.trim(), text: text.trim() });
      if (!r.delivered && r.delivery === 'Failed') { setError(`The email to ${r.to} could not be sent${r.detail ? ': ' + r.detail : ''}.`); setBusy(false); return; }
      closeModal();
      toast(r.delivered ? `Emailed to ${r.to}` : `Noted for ${r.to}`, r.delivered ? 'It is in the activity log too.' : 'Email is not switched on for this server, so the message was only logged.', 'check_mark_button');
    } catch (x) { setError(x?.message ?? 'Something went wrong.'); setBusy(false); }
  };

  return (
    <form onSubmit={send} noValidate>
      <h2>Email this</h2>
      <div className="msub">Sent from Trinize, signed with your name. Leave the address empty to send it to yourself{session?.email ? ` (${session.email})` : ''}.</div>
      {error && <div className="form-alert bad" role="alert"><CircleAlert size={16} />{error}</div>}
      <div className="form-grid">
        <label className="fl wide">To <i>(optional)</i><input className="in" type="email" value={to} onChange={e => setTo(e.target.value)} maxLength={120} placeholder={session?.email ?? 'name@example.com'} autoFocus /></label>
        <label className="fl wide">Subject<input className="in" value={subject} onChange={e => setSubject(e.target.value)} maxLength={150} /></label>
        <label className="fl wide">Message<textarea className="in" rows={8} value={text} onChange={e => setText(e.target.value)} maxLength={8000} /></label>
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 16, flexWrap: 'wrap' }}>
        <button className="btn" type="submit" disabled={busy}>{busy ? <><LoaderCircle size={15} className="spin" /> Sending…</> : <><Mail size={15} /> Send email</>}</button>
        <button className="btn ghost" type="button" onClick={closeModal}>Cancel</button>
      </div>
    </form>
  );
}
