import { MailCheck, RotateCw, X } from 'lucide-react';
import { useState } from 'react';
import { ask } from './Ask';
import * as live from '../lib/live';
import { usePortal } from '../store/context';
import { Pill } from './ui';

/* Onboard, renew, convert, reactivate and remove wait for the society contact to confirm by email.
   These show what is waiting, and let the operator send the link again or withdraw the request. */

const TONE = { Awaiting: 'warn', Confirmed: 'good', Declined: 'bad', Failed: 'bad', Expired: 'dim', Cancelled: 'dim' };
const LABEL = { Awaiting: 'Awaiting confirmation', Confirmed: 'Confirmed', Declined: 'Declined', Failed: 'Could not apply', Expired: 'Lapsed', Cancelled: 'Withdrawn' };
const at = iso => new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
const left = iso => {
  const h = Math.round((new Date(iso).getTime() - Date.now()) / 3600e3);
  return h <= 0 ? 'lapsed' : h < 24 ? h + 'h left' : Math.floor(h / 24) + 'd ' + (h % 24) + 'h left';
};

export const ConfirmPill = ({ status }) => <Pill tone={TONE[status] ?? 'dim'}>{LABEL[status] ?? status}</Pill>;

function useActs(c) {
  const { reload, toast, awaiting } = usePortal();
  const [busy, setBusy] = useState('');
  const run = async (what, f) => {
    setBusy(what);
    try { const r = await f(); await reload(); return r; } catch (e) { toast(e?.message ?? 'Something went wrong.', undefined, 'warning'); } finally { setBusy(''); }
  };
  return {
    busy,
    resend: async () => (await ask(`Send the confirmation link again?\n${c.title} — the society contact gets a fresh email to confirm it.`, { confirm: 'Send again' })) && run('resend', async () => { const r = await live.resendConfirmation(c.id); awaiting(r); }),
    cancel: async () => (await ask(`Withdraw this request?\n${c.title} — the link stops working and nothing is changed.`, { confirm: 'Withdraw', danger: true })) && run('cancel', async () => { await live.cancelConfirmation(c.id); toast('Request withdrawn', c.title + ' · nothing was changed', 'check_mark_button'); }),
  };
}

function Acts({ c, small }) {
  const { busy, resend, cancel } = useActs(c);
  const open = c.status === 'Awaiting' || c.status === 'Expired';
  if (!open) return null;
  return (
    <div className="row-acts">
      <button className={'btn sm ' + (small ? 'soft' : '')} onClick={resend} disabled={!!busy}><RotateCw size={13} className={busy === 'resend' ? 'spin' : ''} /> {c.status === 'Expired' ? 'Send a new link' : 'Send again'}</button>
      {c.status === 'Awaiting' && <button className="btn sm ghost" onClick={cancel} disabled={!!busy}><X size={13} /> Withdraw</button>}
    </div>
  );
}

/** on a society's page: the request it is waiting on */
export function AwaitingBanner({ c }) {
  if (!c) return null;
  const notSent = c.delivery && c.delivery !== 'Sent' && c.delivery !== 'Delivered';
  return (
    <div className="await-banner" role="status">
      <span className="await-ic"><MailCheck size={18} /></span>
      <div className="await-body">
        <b>Waiting for {c.contactName || 'the society contact'} to confirm: {c.title}</b>
        <span>Emailed to {c.email} by {c.requestedBy} on {at(c.createdAt)} · {left(c.expiresAt)}{notSent ? (c.delivery === 'Logged' ? ' · no mail provider: the link is in the server log' : ' · the email was not sent') : ''}</span>
        <ul>{c.summary.map(s => <li key={s}>{s}</li>)}</ul>
      </div>
      <Acts c={c} />
    </div>
  );
}

/** every request, newest first */
export function ConfirmationsList({ rows, empty = 'Nothing is waiting for a society to confirm.' }) {
  if (!rows.length) return <div className="empty" style={{ padding: '20px 0' }}>{empty}</div>;
  return (
    <div className="confirm-list">
      {rows.map(c => (
        <div key={c.id} className={'confirm-row ' + c.status.toLowerCase()}>
          <div className="cr-main">
            <div className="cr-top"><b>{c.title}</b>{c.action !== 'onboard' && c.action !== 'remove' && <span className="cr-soc">· {c.society}</span>}<ConfirmPill status={c.status} /></div>
            <div className="cr-sub">
              {c.contactName || c.email} ({c.email}) · asked by {c.requestedBy} {at(c.createdAt)}
              {c.status === 'Awaiting' ? ' · ' + left(c.expiresAt) : c.decidedAt ? ' · answered ' + at(c.decidedAt) : ''}
              {c.status === 'Failed' && c.outcome ? ' · ' + c.outcome : ''}
            </div>
            <div className="cr-sum">{c.summary.join(' · ')}</div>
          </div>
          <Acts c={c} small />
        </div>
      ))}
    </div>
  );
}
