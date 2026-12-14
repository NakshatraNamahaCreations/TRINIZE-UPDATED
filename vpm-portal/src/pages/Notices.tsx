import { Confetti, Megaphone, NotePencil, PushPin, Sparkle, ClipboardText, Check, X } from '@phosphor-icons/react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { useWs } from '../auth/Workspace';
import { SocietyField, useDefaultAid } from '../components/NewRequest';
import { attempt, Chip, confirmBox, Empty, Failed, Loading, Modal, toast } from '../components/ui';
import { across, invalidate, scopeKey, useData } from '../lib/cache';
import { dayOf, shortDay, todayYmd, when } from '../lib/format';
import { useBoards } from '../lib/hooks';
import { createEvent, decidePost, draftNotice, eventsOf, pendingPosts, pinNotice, residentsOf, sendNoticeVia, sentNotices, towers, type BroadcastResult, type Channel, type Resident } from '../lib/vpm';

type Feed = { at: string; kind: 'Notice' | 'Event' | 'Visit report'; title: string; body: string; society: string; aid: string; extra?: ReactNode };

export function Notices() {
  const { scope } = useWs();
  const [params, setParams] = useSearchParams();
  const notices = useData(scope.length ? scopeKey('notices', scope) : null, () => across(scope, 'notices', sentNotices));
  const events = useData(scope.length ? scopeKey('events', scope) : null, () => across(scope, 'events', eventsOf));
  const posts = useData(scope.length ? scopeKey('posts', scope) : null, () => across(scope, 'posts', pendingPosts));
  const boards = useBoards();
  const [show, setShow] = useState<'All' | Feed['kind']>('All');
  const [dialog, setDialog] = useState<null | 'notice' | 'event'>(null);
  useEffect(() => { const n = params.get('new'); if (n === 'notice' || n === 'event') { setDialog(n); setParams({}, { replace: true }); } }, [params, setParams]);
  const many = scope.length > 1;

  const feed = useMemo(() => {
    const out: Feed[] = [];
    for (const n of notices.data ?? []) out.push({
      at: n.sentAt ?? n.createdAt, kind: 'Notice', title: n.title, body: n.body, society: n.society, aid: n.aid,
      extra: <>
        {n.priority === 'Important' && <Chip tone="red" plain>Important</Chip>}
        {n.source && n.source !== 'manual' && <Chip plain>Automatic</Chip>}
        <span className="muted small">{n.audienceLabel} · read by {n.stats.read} of {n.stats.recipients}</span>
        {!n.expired && n.announcementId && <button className={'btn sm' + (n.pinned ? ' on' : '')} style={{ marginLeft: 'auto' }} onClick={async () => (await confirmBox(n.pinned ? `Unpin “${n.title}”?` : `Pin “${n.title}” to the top of the residents’ board?`, { confirm: n.pinned ? 'Unpin' : 'Pin' })) && void attempt(() => pinNotice(n.aid, n.id, !n.pinned), n.pinned ? 'Unpinned' : 'Pinned to the top of the board').then(ok => ok && invalidate('notices'))}><PushPin size={15} />{n.pinned ? 'Pinned' : 'Pin'}</button>}
      </>,
    });
    for (const e of events.data ?? []) out.push({
      at: e.startsAt, kind: 'Event', title: e.title, body: e.description, society: e.society, aid: e.aid,
      extra: <span className="muted small">{when(e.startsAt)} · {e.location} · {e.going} going{e.capacity ? ` of ${e.capacity}` : ''}{e.waitlist ? ` · ${e.waitlist} waiting` : ''}</span>,
    });
    for (const b of boards.data ?? []) for (const d of b.days) if (d.reportPublishedAt) out.push({
      at: d.reportPublishedAt, kind: 'Visit report', title: `Visit report · ${shortDay(dayOf(d.date))}`, body: d.report ?? '', society: b.society, aid: b.aid,
    });
    return out.sort((a, b) => b.at.localeCompare(a.at));
  }, [notices.data, events.data, boards.data]);
  const shown = feed.filter(f => show === 'All' || f.kind === show);
  const ICON = { Notice: Megaphone, Event: Confetti, 'Visit report': ClipboardText };
  const error = notices.error ?? events.error;

  return (
    <>
      <div className="page-head">
        <div className="t"><h1>Notices & events</h1><p>What residents see on their notice board: your notices, events, and visit reports.</p></div>
        <button className="btn" onClick={() => setDialog('event')}><Confetti size={17} />New event</button>
        <button className="btn primary" onClick={() => setDialog('notice')}><NotePencil size={17} />New notice</button>
      </div>

      {(posts.data?.length ?? 0) > 0 && (
        <div className="card card-pad" style={{ marginBottom: 16 }}>
          <div className="card-h"><h2>Residents’ posts waiting for you</h2><span className="aside">residents see them once you approve</span></div>
          <div className="list">
            {posts.data!.map(p => (
              <div key={p.aid + p.id} className="li" style={{ alignItems: 'flex-start' }}>
                <div className="body">
                  <div style={{ whiteSpace: 'pre-wrap' }}>{p.text}</div>
                  <div className="sub">{p.by}{p.unit ? `, ${p.unit}` : ''}{many ? ` · ${p.society}` : ''} · {when(p.createdAt)}{p.reason && p.reason !== 'Needs approval' ? <span className="red"> · {p.reason}</span> : ''}</div>
                </div>
                <button className="btn sm" onClick={async () => (await confirmBox('Approve this post?\nResidents can see it straight away.', { confirm: 'Approve' })) && void attempt(() => decidePost(p.aid, p.id, true), 'Approved — residents can see it').then(ok => ok && invalidate('posts', 'me'))}><Check size={15} />Approve</button>
                <button className="btn sm danger" onClick={async () => { if (!(await confirmBox('Turn down this post?\nResidents won’t see it, and the author is told.', { confirm: 'Turn down', danger: true }))) return; const why = prompt('Tell the resident why (optional):') ?? undefined; void attempt(() => decidePost(p.aid, p.id, false, why || undefined), 'Turned down — the resident is told').then(ok => ok && invalidate('posts', 'me')); }}><X size={15} />Turn down</button>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="card card-pad">
        <div className="tabs">{(['All', 'Notice', 'Event', 'Visit report'] as const).map(k => <button key={k} className={'tab' + (show === k ? ' on' : '')} onClick={() => setShow(k)}>{k === 'All' ? 'Everything' : k + 's'}</button>)}</div>
        <div className="mt">
          {error && <Failed error={error} />}
          {(!notices.data || !events.data) && !error && <Loading rows={3} h={70} />}
          {notices.data && events.data && !shown.length && <Empty title="Nothing here yet" />}
          <div className="list">
            {shown.map((f, i) => {
              const I = ICON[f.kind];
              return (
                <div key={i} className="li" style={{ alignItems: 'flex-start' }}>
                  <span className="cat-ico"><I size={17} /></span>
                  <div className="body">
                    <div className="row wrap" style={{ gap: 8 }}><span className="title">{f.title}</span><Chip plain>{f.kind}</Chip>{many && <span className="muted small">{f.society}</span>}<span className="muted small" style={{ marginLeft: 'auto' }}>{f.kind === 'Event' ? (f.at.slice(0, 10) >= todayYmd() ? 'coming up' : '') : when(f.at)}</span></div>
                    <div className="small" style={{ whiteSpace: 'pre-wrap', marginTop: 4, color: 'var(--ink-2)', maxHeight: 120, overflow: 'hidden' }}>{f.body}</div>
                    {f.extra && <div className="row wrap mt-s">{f.extra}</div>}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
      {dialog === 'notice' && <NoticeDialog onClose={() => setDialog(null)} />}
      {dialog === 'event' && <EventDialog onClose={() => setDialog(null)} />}
    </>
  );
}

function NoticeDialog({ onClose }: { onClose: () => void }) {
  const [aid, setAid] = useState(useDefaultAid());
  const blocks = useData(aid ? `towers:${aid}` : null, () => towers(aid));
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [important, setImportant] = useState(false);
  const [only, setOnly] = useState<string[]>([]);
  // everyone, some towers, or the residents picked by name or flat
  const [who, setWho] = useState<'all' | 'towers' | 'people'>('all');
  const people = useData(aid && who === 'people' ? `residents:${aid}` : null, () => residentsOf(aid));
  const [picked, setPicked] = useState<Resident[]>([]);
  const [find, setFind] = useState('');
  const needle = find.trim().toLowerCase();
  // one row per person (someone with two flats is listed once), not the ones already picked
  const matches = !needle ? [] : [...new Map((people.data ?? [])
    .filter(r => r.memberStatus === 'active' && !picked.some(p => p.userId === r.userId) && (r.name.toLowerCase().includes(needle) || r.unit.toLowerCase().includes(needle)))
    .map(r => [r.userId, r] as const)).values()].slice(0, 8);
  const toTowers = who === 'towers' && only.length > 0;
  const toPeople = who === 'people';
  const [channels, setChannels] = useState<Channel[]>(['portal', 'push']);
  const [idea, setIdea] = useState('');
  const [busy, setBusy] = useState(false);
  const draft = async () => {
    setBusy(true);
    await attempt(async () => { const d = await draftNotice(aid, idea.trim()); setTitle(d.title); setBody(d.body); });
    setBusy(false);
  };
  const send = async () => {
    setBusy(true);
    let res: BroadcastResult | null = null;
    if (await attempt(async () => { res = await sendNoticeVia(aid, { title: title.trim(), body: body.trim(), important, towers: toTowers ? only : null, people: toPeople ? picked.map(p => p.userId) : null, channels }); })) {
      const st = (res as BroadcastResult | null)?.stats;
      toast(st ? `Sent to ${st.recipients} residents${st.failed ? ` · ${st.failed} couldn’t be reached` : ''}` : 'Notice sent to residents');
      invalidate('notices');
      onClose();
    }
    setBusy(false);
  };
  return (
    <Modal title="New notice" onClose={onClose} wide footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy || !title.trim() || !body.trim() || !channels.length || (toPeople && !picked.length) || (who === 'towers' && !only.length)} onClick={() => void send()}>{toPeople && picked.length ? `Send to ${picked.length === 1 ? picked[0]!.name : picked.length + ' residents'}` : 'Send to residents'}</button></>}>
      <div className="form">
        <SocietyField value={aid} onChange={a => { setAid(a); setOnly([]); setPicked([]); setFind(''); }} />
        <div className="panel">
          <div className="row"><Sparkle size={17} /><b>Draft it for me</b><span className="muted small">check the result — facts it wasn’t given come back in [brackets]</span></div>
          <div className="row mt-s"><input className="input" value={idea} onChange={e => setIdea(e.target.value)} placeholder="e.g. Water off in Tower 2 on Saturday 10am–2pm for tank cleaning" /><button className="btn" disabled={busy || idea.trim().length < 5} onClick={() => void draft()}>Draft</button></div>
        </div>
        <label className="field"><span>Title</span><input className="input" value={title} onChange={e => setTitle(e.target.value)} maxLength={120} /></label>
        <label className="field"><span>Message</span><textarea className="input" style={{ minHeight: 140 }} value={body} onChange={e => setBody(e.target.value)} maxLength={4000} /></label>
        <div className="field"><span>Who gets it</span>
          <div className="row wrap">
            <button className={'btn sm' + (who === 'all' ? ' on' : '')} onClick={() => setWho('all')}>Everyone</button>
            {(blocks.data?.length ?? 0) > 1 && <button className={'btn sm' + (who === 'towers' ? ' on' : '')} onClick={() => setWho('towers')}>Some towers</button>}
            <button className={'btn sm' + (who === 'people' ? ' on' : '')} onClick={() => setWho('people')}>Pick residents</button>
          </div>
          {who === 'towers' && (
            <div className="row wrap mt-s">
              {blocks.data!.map(t => <button key={t} className={'btn sm' + (only.includes(t) ? ' on' : '')} onClick={() => setOnly(o => (o.includes(t) ? o.filter(x => x !== t) : [...o, t]))}>{t}</button>)}
            </div>
          )}
          {who === 'people' && (
            <div className="mt-s">
              {picked.length > 0 && (
                <div className="row wrap" style={{ marginBottom: 8 }}>
                  {picked.map(p => <button key={p.userId} className="btn sm on" title="Remove" onClick={() => setPicked(l => l.filter(x => x.userId !== p.userId))}>{p.name} · {p.unit}<X size={13} /></button>)}
                </div>
              )}
              <input className="input" value={find} onChange={e => setFind(e.target.value)} placeholder="Search by name or flat, e.g. Neha or T2-0704" maxLength={60} />
              {people.error && <div className="red small mt-s">Couldn’t load the residents — try again.</div>}
              {needle && people.data && (
                <div className="list mt-s" style={{ maxHeight: 240, overflow: 'auto' }}>
                  {matches.map(r => (
                    <button key={r.userId} type="button" className="li" style={{ width: '100%', textAlign: 'left', cursor: 'pointer', background: 'none', border: 0 }} onClick={() => { setPicked(l => [...l, r]); setFind(''); }}>
                      <div className="body"><div className="title">{r.name}</div><div className="sub">{r.unit} · {r.role}</div></div>
                      <span className="muted small">Add</span>
                    </button>
                  ))}
                  {!matches.length && <div className="muted small">No resident matches that.</div>}
                </div>
              )}
              <div className="muted small mt-s">Only the people you pick get it — on their notice board and by the ways you choose below.</div>
            </div>
          )}
        </div>
        <div className="field"><span>Send it by</span>
          <div className="row wrap">
            {([['portal', 'Notice board in the app'], ['push', 'App alert'], ['email', 'Email']] as const).map(([k, l]) => (
              <button key={k} className={'btn sm' + (channels.includes(k) ? ' on' : '')} onClick={() => setChannels(c => (c.includes(k) ? c.filter(x => x !== k) : [...c, k]))}>{channels.includes(k) && <Check size={14} />}{l}</button>
            ))}
          </div>
        </div>
        <label className="row" style={{ cursor: 'pointer' }}><input type="checkbox" checked={important} onChange={e => setImportant(e.target.checked)} />Important — residents must acknowledge it</label>
      </div>
    </Modal>
  );
}

function EventDialog({ onClose }: { onClose: () => void }) {
  const [aid, setAid] = useState(useDefaultAid());
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [location, setLocation] = useState('');
  const [date, setDate] = useState(todayYmd());
  const [time, setTime] = useState('18:00');
  const [minutes, setMinutes] = useState(120);
  const [capacity, setCapacity] = useState(100);
  const [busy, setBusy] = useState(false);
  const startsAt = new Date(`${date}T${time}`);
  const ok = title.trim().length >= 3 && location.trim() && startsAt.getTime() > Date.now();
  const save = async () => {
    setBusy(true);
    if (await attempt(() => createEvent(aid, { title: title.trim(), description: description.trim(), location: location.trim(), startsAt: startsAt.toISOString(), minutes, capacity }), 'Event created — residents are told')) { invalidate('events'); onClose(); }
    setBusy(false);
  };
  return (
    <Modal title="New event" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy || !ok} onClick={() => void save()}>Create event</button></>}>
      <div className="form">
        <SocietyField value={aid} onChange={setAid} />
        <label className="field"><span>Event</span><input className="input" autoFocus value={title} onChange={e => setTitle(e.target.value)} maxLength={120} placeholder="e.g. Diwali get-together" /></label>
        <label className="field"><span>About it</span><textarea className="input" value={description} onChange={e => setDescription(e.target.value)} maxLength={2000} /></label>
        <label className="field"><span>Where</span><input className="input" value={location} onChange={e => setLocation(e.target.value)} maxLength={120} placeholder="e.g. Clubhouse lawn" /></label>
        <div className="two">
          <label className="field"><span>Date</span><input className="input" type="date" min={todayYmd()} value={date} onChange={e => setDate(e.target.value)} /></label>
          <label className="field"><span>Starts</span><input className="input" type="time" value={time} onChange={e => setTime(e.target.value)} /></label>
        </div>
        <div className="two">
          <label className="field"><span>Length (minutes)</span><input className="input" type="number" min={15} max={1440} value={minutes} onChange={e => setMinutes(Number(e.target.value) || 60)} /></label>
          <label className="field"><span>Places</span><input className="input" type="number" min={1} max={5000} value={capacity} onChange={e => setCapacity(Number(e.target.value) || 1)} /></label>
        </div>
      </div>
    </Modal>
  );
}
