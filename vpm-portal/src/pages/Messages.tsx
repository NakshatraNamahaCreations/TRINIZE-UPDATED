import { Check, PaperPlaneRight, Phone, Sparkle, Tray, ArrowCounterClockwise, ChatCircle } from '@phosphor-icons/react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { useWs } from '../auth/Workspace';
import { NewRequest } from '../components/NewRequest';
import { attempt, Avatar, confirmBox, Empty, Failed, Loading, Modal } from '../components/ui';
import { API_URL } from '../lib/api';
import { across, invalidate, scopeKey, useData } from '../lib/cache';
import { ago, fileUrl, span, when } from '../lib/format';
import { convo, draftReply, inbox, replyConvo, setConvoStatus, startConvo } from '../lib/vpm';

export function Messages() {
  const { scope, nameOf } = useWs();
  const { aid, id } = useParams();
  const go = useNavigate();
  const [params, setParams] = useSearchParams();
  const list = useData(scope.length ? scopeKey('inbox', scope) : null, () => across(scope, 'inbox', inbox));
  const [filter, setFilter] = useState<'Open' | 'All'>('Open');
  const [starting, setStarting] = useState<{ aid: string; userId: string; name: string } | null>(null);
  useEffect(() => {
    const to = params.get('to'), a = params.get('aid');
    if (to && a) { setStarting({ aid: a, userId: to, name: params.get('name') ?? 'the resident' }); setParams({}, { replace: true }); }
  }, [params, setParams]);
  useEffect(() => { const t = setInterval(() => invalidate('inbox'), 45_000); return () => clearInterval(t); }, []);
  const rows = [...(list.data ?? [])].filter(c => filter === 'All' || c.status === 'Open')
    // waiting on you first (the resident wrote last), then the newest
    .sort((a, b) => Number(b.lastFrom === 'resident' && b.status === 'Open') - Number(a.lastFrom === 'resident' && a.status === 'Open') || b.lastMessageAt.localeCompare(a.lastMessageAt));
  const many = scope.length > 1;
  return (
    <>
      <div className="page-head"><div className="t"><h1>Messages</h1><p>Residents’ messages to the society office. The ones waiting on your reply are at the top.</p></div></div>
      <div className="inbox">
        <div className="card inbox-list">
          <div className="row" style={{ padding: '12px 16px', borderBottom: '1px solid var(--line)' }}>
            <div className="seg">{(['Open', 'All'] as const).map(f => <button key={f} className={filter === f ? 'on' : ''} onClick={() => setFilter(f)}>{f}</button>)}</div>
            <span className="muted small" style={{ marginLeft: 'auto' }}>{rows.length} {rows.length === 1 ? 'conversation' : 'conversations'}</span>
          </div>
          {list.error && <div style={{ padding: 16 }}><Failed error={list.error} retry={list.reload} /></div>}
          {!list.data && !list.error && <div style={{ padding: 16 }}><Loading rows={4} h={60} /></div>}
          {list.data && !rows.length && <Empty title="No conversations">{filter === 'Open' ? 'Everything is answered.' : ''}</Empty>}
          {rows.map(c => {
            const waiting = c.status === 'Open' && c.lastFrom === 'resident';
            const mins = (Date.now() - new Date(c.lastMessageAt).getTime()) / 60000;
            return (
              <div key={c.aid + c.id} className={'conv' + (c.id === id ? ' on' : '')} onClick={() => go(`/messages/${c.aid}/${c.id}`, { state: { crumb: c.resident } })}>
                <Avatar name={c.resident} />
                <div style={{ minWidth: 0 }}>
                  <div className="who"><span className="ellipsis">{c.resident}</span>{c.unread > 0 && <span className="unread" />}<span className="at">{ago(c.lastMessageAt)}</span></div>
                  <div className="muted small ellipsis">{[many ? c.society : null, c.unit, c.topic].filter(Boolean).join(' · ')}</div>
                  <div className="small ellipsis" style={{ marginTop: 3 }}><b>{c.subject}</b> — {c.preview}</div>
                  {waiting && <div className={'small strong ' + (mins > 120 ? 'red' : 'amber')} style={{ marginTop: 2 }}>Waiting {span(Date.now() - new Date(c.lastMessageAt).getTime())}</div>}
                  {c.status === 'Closed' && <div className="small muted" style={{ marginTop: 2 }}>Done</div>}
                </div>
              </div>
            );
          })}
        </div>
        {aid && id ? <Thread key={aid + id} aid={aid} id={id} society={nameOf(aid)} /> : (
          <div className="card" style={{ display: 'grid', placeItems: 'center' }}><Empty title="Pick a conversation"><div className="mt-s"><ChatCircle size={36} /></div></Empty></div>
        )}
      </div>
      {starting && <StartDialog {...starting} onClose={() => setStarting(null)} />}
    </>
  );
}

function Thread({ aid, id, society }: { aid: string; id: string; society: string }) {
  const key = `convo:${aid}:${id}`;
  const c = useData(key, () => convo(aid, id));
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [logging, setLogging] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  // opening it marks the resident's messages read: the counts change
  useEffect(() => { if (c.data) { invalidate('me'); invalidate(`inbox:${aid}`); } }, [c.data, aid]);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [c.data?.messages.length]);
  if (c.error) return <div className="card card-pad"><Failed error={c.error} retry={c.reload} /></div>;
  if (!c.data) return <div className="card card-pad"><Loading rows={3} /></div>;
  const x = c.data;
  const after = () => invalidate(key, 'inbox', 'me');
  const send = async () => { setBusy(true); if (await attempt(() => replyConvo(aid, id, text.trim()))) { setText(''); after(); } setBusy(false); };
  const suggest = async () => {
    const last = [...x.messages].reverse().find(m => m.from === 'resident');
    setBusy(true);
    await attempt(async () => { const d = await draftReply(aid, `${x.subject}\n${last?.text ?? x.preview}`); setText(d.body); });
    setBusy(false);
  };
  return (
    <div className="card thread">
      <div className="thread-h">
        <Avatar name={x.resident} />
        <div style={{ minWidth: 0, flex: 1 }}><div className="strong">{x.resident}</div><div className="muted small">{[society, x.unit, x.subject].filter(Boolean).join(' · ')}</div></div>
        {x.phone && <a className="btn sm" href={`tel:+91${x.phone}`}><Phone size={15} />Call</a>}
        <button className="btn sm" onClick={() => setLogging(true)}><Tray size={15} />Log as request</button>
        {x.status === 'Open'
          ? <button className="btn sm" disabled={busy} onClick={() => void (async () => { if (!(await confirmBox('Mark this conversation as done?', { confirm: 'Mark done' }))) return; setBusy(true); if (await attempt(() => setConvoStatus(aid, id, 'Closed'), 'Marked done')) after(); setBusy(false); })()}><Check size={15} />Mark done</button>
          : <button className="btn sm" disabled={busy} onClick={() => void (async () => { if (!(await confirmBox('Reopen this conversation?', { confirm: 'Reopen' }))) return; setBusy(true); if (await attempt(() => setConvoStatus(aid, id, 'Open'), 'Reopened')) after(); setBusy(false); })()}><ArrowCounterClockwise size={15} />Reopen</button>}
      </div>
      <div className="thread-b">
        {x.messages.map(m => (
          <div key={m.id} className={'bubble' + (m.from === 'staff' ? ' me' : '')}>
            <div style={{ whiteSpace: 'pre-wrap' }}>{m.text}</div>
            {m.attachmentUrl && <a href={fileUrl(API_URL, m.attachmentUrl)} target="_blank" rel="noreferrer" style={{ color: 'inherit', textDecoration: 'underline' }}>Attachment</a>}
            <div className="at">{m.from === 'staff' ? `${m.by} · ` : ''}{when(m.at)}</div>
          </div>
        ))}
        <div ref={end} />
      </div>
      <div className="thread-f">
        <button className="btn ghost sm" disabled={busy} onClick={() => void suggest()} title="Draft a reply from what they wrote — edit it before sending"><Sparkle size={16} />Suggest a reply</button>
        <textarea className="input" value={text} onChange={e => setText(e.target.value)} placeholder={`Reply to ${x.resident.split(' ')[0]}…`} maxLength={2000}
          onKeyDown={e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && text.trim()) void send(); }} />
        <button className="btn primary" disabled={busy || !text.trim()} onClick={() => void send()} title="Send (Ctrl+Enter)"><PaperPlaneRight size={17} /></button>
      </div>
      {logging && <NewRequest preset={{ aid, title: x.subject, details: x.messages.filter(m => m.from === 'resident').map(m => m.text).join('\n'), unitId: x.unitId ?? undefined, reporterId: x.userId }}
        onClose={() => setLogging(false)} onDone={(a, ref) => { setLogging(false); void replyConvo(a, id, `Thanks — I’ve logged this as request ${ref}. You can follow it in the app.`).then(after).catch(() => {}); }} />}
    </div>
  );
}

function StartDialog({ aid, userId, name, onClose }: { aid: string; userId: string; name: string; onClose: () => void }) {
  const go = useNavigate();
  const [subject, setSubject] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true);
    let made: { id: string } | null = null;
    if (await attempt(async () => { made = await startConvo(aid, { userId, subject: subject.trim(), text: text.trim() }); }, 'Message sent')) {
      invalidate('inbox');
      onClose();
      if (made) go(`/messages/${aid}/${(made as { id: string }).id}`, { state: { crumb: name } });
    }
    setBusy(false);
  };
  return (
    <Modal title={`Message ${name}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy || !subject.trim() || !text.trim()} onClick={() => void send()}>Send</button></>}>
      <div className="form">
        <label className="field"><span>Subject</span><input className="input" autoFocus value={subject} onChange={e => setSubject(e.target.value)} maxLength={120} /></label>
        <label className="field"><span>Message</span><textarea className="input" value={text} onChange={e => setText(e.target.value)} maxLength={2000} /></label>
        <p className="small muted" style={{ margin: 0 }}>It appears in their Messages in the app.</p>
      </div>
    </Modal>
  );
}
