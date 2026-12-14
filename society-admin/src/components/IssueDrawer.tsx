import { ChatText, Lightning, ListChecks, LockSimple, MapPin, Timer, User, Wrench, X } from '@phosphor-icons/react';
import { useEffect, useState } from 'react';
import { confirmBox } from '../lib/dialog';
import { mergeTimeline } from '../lib/timeline';
import { NEXT_LABEL, VENDOR_TRADE, VENDORS, type Issue } from '../store/data';
import { useStore } from '../store/context';
import { priTone } from '../lib/format';
import { LIVE } from '../lib/api';
import { liveVendors, liveVendorTrade } from '../lib/live';
import { Pill } from './ui';
import { TatBadge, TatLadder } from './Tat';
import { WorkOrderPanel } from './WorkOrderPanel';

export function IssueDrawer({ issue: i, onClose }: { issue: Issue; onClose: () => void }) {
  const { actions } = useStore();
  const [note, setNote] = useState('');
  const [internal, setInternal] = useState(false);
  // connected, the choices are the society's own vendors from the server
  // connected, only this society's own vendors — an empty list when it has none yet, never the demo's
  const all = LIVE ? liveVendors() : VENDORS;
  const trade = (v: string) => (LIVE ? liveVendorTrade(v) : VENDOR_TRADE[v]);
  // vendors of the issue's own trade first, and one of them chosen — never simply the second vendor in the list, which
  // sent a lift to the housekeeping vendor and a streetlight to the plumber (test report B06). No vendor of that trade:
  // nothing is chosen, and the office picks one on purpose.
  const fits = (v: string) => (trade(v) ?? '').toLowerCase() === i.cat.toLowerCase();
  const vendors = [...all.filter(fits), ...all.filter(v => !fits(v))];
  const [vendor, setVendor] = useState(vendors.find(fits) ?? '');
  const resolved = i.status === 'Resolved' || i.status === 'Closed';
  // a reopened request still carries its old vendor: handing it to another one needs a reason (staff note + audit log)
  const had = i.vendor && i.vendor !== '—' ? i.vendor : '';
  const changing = i.status === 'Acknowledged' && !!had && !!vendor && vendor !== had;
  const [why, setWhy] = useState('');
  const whyShort = changing && why.trim().length < 5;
  const next = NEXT_LABEL[i.status];

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = ''; };
  }, [onClose]);

  const advance = async () => {
    if (!(await confirmBox(`${next} — ${i.id}?\nThe status changes and the resident is told.`, { confirm: next ?? 'Confirm' }))) return;
    actions.advanceIssue(i.id, { note: note.trim(), internal, vendor, reason: changing ? why.trim() : undefined });
    onClose();
  };
  const addNote = () => {
    if (actions.addIssueNote(i.id, note.trim(), internal)) onClose();
  };

  return (
    <>
      <div className="drawer-veil" onClick={onClose} />
      <aside className="drawer" role="dialog" aria-modal="true" aria-label={i.id + ' details'}>
        <button className="d-close" onClick={onClose} aria-label="Close"><X size={18} /></button>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <Pill tone={resolved ? 'good' : 'acc'}>{i.status}</Pill>
          <Pill tone={priTone(i.pri)}>{i.pri}</Pill>
          {i.slaState === 'over' && <Pill tone="bad">Overdue</Pill>}
          <TatBadge tat={i.tat} status={i.status} />
        </div>
        <h2>{i.title}</h2>
        <div className="num" style={{ fontSize: 12, color: 'var(--ink3)', marginBottom: 12 }}>{i.id} · {i.cat} · raised {i.when}</div>
        <div className="d-row"><span><User size={16} />Raised by</span><b>{i.by} · {i.unit}</b></div>
        <div className="d-row"><span><MapPin size={16} />Location</span><b>{i.loc}</b></div>
        <div className="d-row"><span><Wrench size={16} />Assigned vendor</span><b>{i.vendor}</b></div>
        <div className="d-row"><span><Timer size={16} />Due</span><b style={i.slaState === 'over' ? { color: 'var(--bad)' } : undefined}>{i.sla}</b></div>

        <TatLadder tat={i.tat} status={i.status} />

        {!!i.updates?.length && (
          <>
            <h3 className="d-h"><ChatText size={17} />From the resident</h3>
            {i.updates.map((u, k) => (
              <div key={k} className="res-update">
                {u.text && <div>{u.text}</div>}
                {u.photo && <a href={u.photo} target="_blank" rel="noreferrer"><img src={u.photo} alt="Photo from the resident" loading="lazy" /></a>}
                {/* preload metadata only: the clip itself loads when someone presses play */}
                {u.video && <video src={u.video} controls preload="metadata" playsInline aria-label="Video from the resident" />}
                <span className="when">{u.w}</span>
              </div>
            ))}
          </>
        )}

        <h3 className="d-h"><ListChecks size={17} />Timeline</h3>
        <div className="atl">
          {mergeTimeline(i).map((e, k) => e.kind === 'internal' ? (
            <div key={k} className="tstep internal">
              <b><LockSimple size={12} /> Internal note</b>
              <span className="when">{e.w}</span>
              <div>{e.n}</div>
            </div>
          ) : (
            <div key={k} className={'tstep ' + (e.last && !resolved ? 'cur' : 'done')}>
              <b>{e.s}</b>
              <span className="when">{e.w}</span>
              {e.n && <div>{e.n}</div>}
            </div>
          ))}
        </div>

        {LIVE && <WorkOrderPanel issueRef={i.id} />}

        {resolved ? (
          <div className="flow-note" style={{ marginTop: 14 }}>Resolved · resident was asked to rate the fix privately. Reopening returns it to the queue.</div>
        ) : (
          <>
            <h3 className="d-h"><Lightning size={17} />Take action</h3>
            {i.status === 'Acknowledged' && (
              <div style={{ marginBottom: 8 }}>
                <select className="a-in" value={vendor} onChange={e => setVendor(e.target.value)} aria-label="Vendor to assign">
                  {!vendor && <option value="">Choose a vendor…</option>}
                  {vendors.map(v => <option key={v} value={v}>{v}{trade(v) ? ` — ${trade(v)}${fits(v) ? '' : ' (different trade)'}` : ''}</option>)}
                </select>
                {changing && (
                  <div style={{ marginTop: 8 }}>
                    <label className="fld">Why change the vendor? (was {had})
                      <textarea className="a-in" value={why} onChange={e => setWhy(e.target.value)} maxLength={300}
                        placeholder="e.g. Didn’t turn up twice; quote too high" /></label>
                    <div className="flow-note" style={{ marginTop: 4 }}>Kept in the request’s internal notes and the audit log. The resident doesn’t see it.</div>
                  </div>
                )}
              </div>
            )}
            <textarea className="a-in" value={note} onChange={e => setNote(e.target.value)} placeholder="Add an update… (visible to the resident)" />
            <label className="chk">
              <input type="checkbox" checked={internal} onChange={e => setInternal(e.target.checked)} />
              Internal note — hide from resident
            </label>
            <div className="d-actions">
              {next && <button className="a-btn" onClick={advance} disabled={(i.status === 'Acknowledged' && !vendor) || whyShort} title={i.status === 'Acknowledged' && !vendor ? 'Choose a vendor first' : whyShort ? 'Say why the vendor is being changed' : undefined}>{next}</button>}
              <button className="a-btn ghost" onClick={addNote}>Add update only</button>
            </div>
            <div className="flow-note">Advancing status notifies the resident (privacy-safe) and writes to the audit log.</div>
          </>
        )}
      </aside>
    </>
  );
}
