import { ChatCircleText, EyeSlash, NotePencil, Heart, Robot, ShieldCheck, ShieldWarning, Sparkle, UserMinus, Warning } from '@phosphor-icons/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { TableCard } from '../components/TableCard';
import { TemplatePicker, TemplatesDrawer, useTemplates } from '../components/Templates';
import { postsLive, postVisibilityLive, type FeedPost, type ModTemplate } from '../lib/live';
import { ApiError, LIVE } from '../lib/api';
import { confirmBox, promptBox } from '../lib/dialog';
import { useToast } from '../components/toast-context';
import { Avatar, Empty, IconTile, PageHead, Pill, Stat } from '../components/ui';
import { sevTone, userTone } from '../lib/format';
import { GUIDANCE, type ModAction, type ModItem } from '../store/data';
import { useStore } from '../store/context';

const ACTIONS: [ModAction, string][] = [['Allowed', 'Allow'], ['Warned author', 'Warn'], ['Rewrite suggested', 'Suggest rewrite'], ['Hidden', 'Hide']];
const REASONS = ['Hostile language', 'Spam / marketplace', 'Privacy', 'Off-topic'];

function ModCard({ m, templates }: { m: ModItem; templates: ModTemplate[] }) {
  const { state, actions } = useStore();
  // what the moderator should know about the author before deciding
  const author = state.users.find(u => u.n === m.by);
  const earlier = state.resolvedMods.filter(r => r.by === m.by).length;
  const alsoOpen = state.modqueue.filter(x => x.state === 'open' && x.by === m.by && x.id !== m.id).length;
  const [reason, setReason] = useState('');
  const [guidance, setGuidance] = useState(GUIDANCE[m.rec] ?? GUIDANCE.default);
  const reasonRef = useRef<HTMLInputElement>(null);

  const act = async (a: ModAction) => {
    const label = ACTIONS.find(([x]) => x === a)?.[1] ?? a;
    if (!(await confirmBox(`${label} — this ${m.kind.toLowerCase()} by ${m.by}?\nThe decision is recorded and the author is told.`, { confirm: label, danger: a === 'Hidden' }))) return;
    const ok = actions.moderate(m.id, a, reason.trim(), guidance.trim() || GUIDANCE[a]);
    if (!ok) reasonRef.current?.focus();
  };

  return (
    <div className="modcard">
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <IconTile icon={m.kind.includes('chat') ? Robot : m.kind.includes('Gratitude') ? Heart : ChatCircleText} tone={sevTone(m.sev)} size={30} />
        <Pill tone={sevTone(m.sev)}>{m.cat} · {m.sev}</Pill>
        <span style={{ fontSize: 11.5, color: 'var(--ink3)' }}>{m.kind} · {m.when} · {m.ctx}</span>
      </div>
      <div className="who-cell" style={{ fontSize: 12.5, color: 'var(--ink2)', marginTop: 10 }}>
        <Avatar name={m.by} size={26} /><span><b style={{ color: 'var(--ink)' }}>{m.by}</b> · {m.unit}</span>
        {author && <Pill tone={userTone(author.status)} dot>{author.status}</Pill>}
      </div>
      <div className="num" style={{ fontSize: 11.5, color: 'var(--ink3)', marginTop: 6 }}>
        <span className="cell-id">{m.id}</span> · {author ? `${author.warns} earlier warning${author.warns === 1 ? '' : 's'}` : 'Not a current resident'} · {earlier} earlier decision{earlier === 1 ? '' : 's'}{alsoOpen > 0 && ` · ${alsoOpen} more waiting in this queue`}
      </div>
      <div className={'quote' + (m.sev !== 'High' ? ' warn' : '')}>“{m.text}”</div>
      <div style={{ fontSize: 12, color: 'var(--ink2)' }}><b style={{ color: 'var(--acc-ink)' }}>AI analysis:</b> {m.ai}</div>

      <div style={{ marginTop: 12 }}>
        <div className="lbl">Internal reason · audit log only — never shown to the resident</div>
        <input ref={reasonRef} className="a-in" value={reason} onChange={e => setReason(e.target.value)} placeholder="Why you are taking this action…" />
        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', marginTop: 6 }}>
          {REASONS.map(r => <button key={r} className="a-btn ghost xs" onClick={() => setReason(r)}>{r}</button>)}
        </div>
      </div>
      <div style={{ marginTop: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', marginBottom: 4 }}>
          <div className="lbl" style={{ marginBottom: 0 }}>Message to the resident</div>
          <TemplatePicker templates={templates} action={m.rec} onPick={setGuidance} />
        </div>
        <textarea className="a-in" style={{ minHeight: 52 }} value={guidance} onChange={e => setGuidance(e.target.value)} />
      </div>
      <div className="modrow">
        {ACTIONS.map(([a, label]) => (
          <button key={a} className={'a-btn' + (m.rec === a ? '' : ' ghost')} onClick={() => act(a)}>
            {m.rec === a && <Sparkle size={13} />}{label}
          </button>
        ))}
      </div>
      <div className="flow-note" style={{ marginTop: 10 }}>The highlighted action is what the AI recommends — you decide. The internal reason goes to the audit log; only the message above reaches the resident.</div>
    </div>
  );
}

/**
 * Every post in the community feed, not only the flagged ones (QA S-04): the committee can read what residents see,
 * and hide a post (or put it back) — always with a reason, which goes to the audit log; the author is told.
 */
function Feed() {
  const toast = useToast();
  const [rows, setRows] = useState<FeedPost[] | null>(null);
  const [err, setErr] = useState('');
  const load = useCallback(() => { postsLive().then(r => { setRows(r); setErr(''); }).catch(e => setErr(e instanceof ApiError ? e.message : 'Couldn’t load the feed.')); }, []);
  useEffect(load, [load]);
  const toggle = async (p: FeedPost) => {
    const hide = p.state !== 'hidden';
    const reason = await promptBox(hide ? `Hide ${p.ref}?
It disappears from the residents’ feed. The author is told it was removed; your reason goes to the audit log.` : `Show ${p.ref} again?
It returns to the residents’ feed. Your reason goes to the audit log.`,
      '', { placeholder: hide ? 'e.g. Privacy — shows a neighbour’s number plate' : 'e.g. Reviewed with the author', required: true, confirm: hide ? 'Hide post' : 'Show again' });
    if (!reason?.trim()) return;
    try { await postVisibilityLive(p.ref, !hide, reason.trim()); toast(hide ? `${p.ref} hidden` : `${p.ref} is visible again`); load(); }
    catch (e) { toast(e instanceof ApiError ? e.message : 'That didn’t go through.'); }
  };
  if (err) return <div className="panel"><Empty icon={Warning} title="Couldn’t load the feed" body={err} /></div>;
  if (!rows) return <div className="panel"><Empty icon={ChatCircleText} title="Loading the feed…" body="" /></div>;
  return (
    <TableCard rows={rows} noun="post" search={p => [p.ref, p.by, p.title, p.body, p.unit ?? '']} placeholder="Search posts by author, flat or text"
      filters={[{ key: 'state', label: 'State', get: p => (p.state === 'published' ? 'Visible' : p.state === 'held' ? 'Held for review' : 'Hidden') }]}
      csv={{ name: 'community-posts', head: ['Ref', 'Author', 'Flat', 'Title', 'State', 'Replies', 'Reactions', 'Posted'], row: p => [p.ref, p.by, p.unit ?? '', p.title, p.state, p.replies, p.reactions, p.createdAt] }}>{(page, sl) => (<div className="a-tbl-wrap">
      <table className="a-tbl">
        <tbody>
          <tr><th className="sl">Sl. no.</th><th>Post</th><th>Author</th><th>State</th><th>Activity</th><th /></tr>
          {page.map((p, rowNo) => (
            <tr key={p.id} style={p.state === 'hidden' ? { opacity: 0.6 } : undefined}>
              <td className="sl num">{sl(rowNo)}</td>
              <td><span className="cell-id num">{p.ref}</span><div className="cell-t" style={{ fontWeight: 600 }}>{p.title}</div>{p.body.trim() !== p.title.trim() && <div className="cell-m">{p.body.length > 160 ? p.body.slice(0, 157) + '…' : p.body}</div>}</td>
              <td data-l="Author"><span className="who-cell"><Avatar name={p.by} size={26} />{p.by}</span>{p.unit && <div className="cell-m num">{p.unit}</div>}</td>
              <td data-l="State"><Pill tone={p.state === 'published' ? 'good' : p.state === 'held' ? 'warn' : 'bad'}>{p.state === 'published' ? 'Visible' : p.state === 'held' ? 'Held' : 'Hidden'}</Pill></td>
              <td data-l="Activity" className="num">{p.replies} replies · {p.reactions} reactions<div className="cell-m">{new Date(p.createdAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</div></td>
              <td><button className="a-btn ghost sm" onClick={() => toggle(p)}>{p.state === 'hidden' ? 'Show again' : 'Hide'}</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length && <Empty icon={ChatCircleText} title="No posts yet" body="Posts residents write in Discussions appear here." />}
    </div>)}</TableCard>
  );
}

export function Moderation() {
  const { state } = useStore();
  const [tab, setTab] = useState<'open' | 'done' | 'feed'>('open');
  const [sev, setSev] = useState<'All' | ModItem['sev']>('All');
  const open = state.modqueue.filter(m => m.state === 'open');
  const queue = open.filter(m => sev === 'All' || m.sev === sev);
  const done = state.resolvedMods;
  const flagged = state.users.filter(u => u.status !== 'Active').length;
  const tpl = useTemplates();
  const [manage, setManage] = useState(false);

  return (
    <>
      <PageHead title="Discussions & moderation" sub="Items flagged by the server-side safety check or reported by residents. Every decision requires a reason and is written to the audit log. For private AI chats, only the flagged excerpt is visible — never the full conversation." />
      <div className="stats">
        <Stat icon={ShieldWarning} label="Needs review" value={open.length} tone={open.length ? 'warn' : undefined} />
        <Stat icon={Warning} label="High severity" value={open.filter(m => m.sev === 'High').length} tone={open.some(m => m.sev === 'High') ? 'bad' : undefined} />
        <Stat icon={ShieldCheck} label="Decided" value={done.length} tone="good" />
        <Stat icon={EyeSlash} label="Hidden or removed" value={done.filter(m => /hid|remov/i.test(m.action)).length} />
        <Stat icon={UserMinus} label="Residents warned or restricted" value={flagged} tone={flagged ? 'warn' : undefined} />
      </div>
      <div className="toolbar">
        <div className="filters">
          <button className={tab === 'open' ? 'on' : ''} onClick={() => setTab('open')}>Needs review · {open.length}</button>
          <button className={tab === 'done' ? 'on' : ''} onClick={() => setTab('done')}>Resolved · {done.length}</button>
          {LIVE && <button className={tab === 'feed' ? 'on' : ''} onClick={() => setTab('feed')}>All posts</button>}
        </div>
        <button className="a-btn ghost" style={{ marginLeft: 'auto' }} onClick={() => setManage(true)}><NotePencil size={14} />Suggestion templates</button>
        {tab === 'open' && open.length > 0 && (
          <select className="a-in" value={sev} onChange={e => setSev(e.target.value as typeof sev)} aria-label="Severity">
            {['All', 'High', 'Medium', 'Low'].map(s => <option key={s} value={s}>{s === 'All' ? 'Any severity' : s + ' severity'}</option>)}
          </select>
        )}
      </div>
      {tab === 'open' && (queue.length
        ? queue.map(m => <ModCard key={m.id} m={m} templates={tpl.list} />)
        : <div className="panel"><Empty icon={ShieldCheck} title={open.length ? 'Nothing at this severity' : 'Queue is clear'} body={open.length ? 'Choose another severity to see the rest of the queue.' : 'New flags from the resident app arrive here.'} /></div>)}
      {tab === 'done' && (
        <TableCard rows={done} noun="decision" search={m => [m.id, m.by, m.text, m.action, m.admin]} placeholder="Search decisions by author, text or action"
          filters={[{ key: 'action', label: 'Decision', get: m => m.action }, { key: 'by', label: 'Author', get: m => m.by }]}
          csv={{ name: 'moderation-decisions', head: ['Ref', 'Author', 'Excerpt', 'Decision', 'Decided by', 'When'], row: m => [m.id, m.by, m.text, m.action, m.admin, m.when] }}>{(page, sl) => (<div className="a-tbl-wrap">
          <table className="a-tbl">
            <tbody>
              <tr><th className="sl">Sl. no.</th><th>Item</th><th>Author</th><th>Decision</th><th>When</th></tr>
              {page.map((m, rowNo) => (
                <tr key={m.id + m.when}>
                  <td className="sl num">{sl(rowNo)}</td>
                  <td><span className="cell-id num">{m.id}</span><div className="cell-t" style={{ fontWeight: 500 }}>{m.text}</div></td>
                  <td data-l="Author"><span className="who-cell"><Avatar name={m.by} size={26} />{m.by}</span></td>
                  <td data-l="Decision"><Pill tone={m.action === 'Allowed' ? 'good' : /warn/i.test(m.action) ? 'warn' : /hid|remov/i.test(m.action) ? 'bad' : 'acc'}>{m.action}</Pill></td>
                  <td data-l="When">{m.when}{m.admin && <div className="cell-m">by {m.admin}</div>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!done.length && <Empty icon={ShieldCheck} title="No decisions yet" body="Items you decide move here, with the action taken." />}
        </div>)}</TableCard>
      )}
      {tab === 'feed' && <Feed />}
      {manage && <TemplatesDrawer onClose={() => setManage(false)} onChange={tpl.setList} />}
    </>
  );
}
