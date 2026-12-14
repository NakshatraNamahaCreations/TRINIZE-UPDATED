import { Plus, Trash, Link as LinkIcon, CalendarBlank } from '@phosphor-icons/react';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useWs } from '../auth/Workspace';
import { SocietyField, useDefaultAid } from '../components/NewRequest';
import { attempt, Chip, confirmBox, Empty, Failed, Loading, Modal } from '../components/ui';
import { across, invalidate, scopeKey, useData, type In } from '../lib/cache';
import { dayOf, isOpen, shortDay, todayYmd } from '../lib/format';
import { useTickets } from '../lib/hooks';
import { addMyNote, editNote, notes, removeNote, type Note, type TaskPriority } from '../lib/vpm';

const TABS = ['Today', 'Coming up', 'Done'] as const;
const changed = () => invalidate('notes');

export function Tasks() {
  const { scope } = useWs();
  const list = useData(scope.length ? scopeKey('notes', scope) : null, () => across(scope, 'notes', notes));
  const [tab, setTab] = useState<(typeof TABS)[number]>('Today');
  const [params, setParams] = useSearchParams();
  const [adding, setAdding] = useState(false);
  useEffect(() => { if (params.get('new') === '1') { setAdding(true); setParams({}, { replace: true }); } }, [params, setParams]);
  const today = todayYmd();
  const rows = list.data ?? [];
  const dueDay = (n: Note) => n.due?.slice(0, 10) ?? null;
  const inTab = (n: Note, t: (typeof TABS)[number]) => t === 'Done' ? n.done : !n.done && (t === 'Today' ? !!dueDay(n) && dueDay(n)! <= today : !dueDay(n) || dueDay(n)! > today);
  const PRI = { High: 0, Normal: 1, Low: 2 } as const;
  const shown = rows.filter(n => inTab(n, tab)).sort((a, b) => (tab === 'Done' ? b.createdAt.localeCompare(a.createdAt)
    : (dueDay(a) ?? '9999').localeCompare(dueDay(b) ?? '9999') || PRI[a.priority ?? 'Normal'] - PRI[b.priority ?? 'Normal']));
  return (
    <>
      <div className="page-head">
        <div className="t"><h1>Tasks</h1><p>Your own to-do list for each society. Only you see these.</p></div>
        <button className="btn primary" onClick={() => setAdding(true)}><Plus size={16} weight="bold" />Add task</button>
      </div>
      <div className="card card-pad">
        <div className="tabs">{TABS.map(t => <button key={t} className={'tab' + (tab === t ? ' on' : '')} onClick={() => setTab(t)}>{t}<span className="n">{rows.filter(n => inTab(n, t)).length}</span></button>)}</div>
        <div className="mt">
          {list.error && <Failed error={list.error} retry={list.reload} />}
          {!list.data && !list.error && <Loading rows={3} h={50} />}
          {list.data && !shown.length && <Empty title={tab === 'Today' ? 'Nothing due today' : tab === 'Done' ? 'Nothing done yet' : 'Nothing coming up'} />}
          {shown.map(n => <TaskRow key={n.id} n={n} many={scope.length > 1} today={today} />)}
        </div>
      </div>
      {adding && <TaskDialog onClose={() => setAdding(false)} />}
    </>
  );
}

function TaskRow({ n, many, today }: { n: In<Note>; many: boolean; today: string }) {
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>, ok?: string) => { setBusy(true); if (await attempt(fn, ok)) changed(); setBusy(false); };
  const due = n.due?.slice(0, 10);
  return (
    <div className={'task' + (n.done ? ' done' : '')}>
      <input type="checkbox" checked={n.done} disabled={busy} onChange={async e => { const done = e.target.checked; if (await confirmBox(done ? 'Mark this task as done?' : 'Mark this task as not done?', { confirm: done ? 'Done' : 'Not done' })) void run(() => editNote(n.aid, n.id, { done }), done ? 'Done' : undefined); }} aria-label="Done" />
      <div>
        <div className="ttl strong">{n.text}</div>
        <div className="small muted row wrap" style={{ gap: 8, marginTop: 3 }}>
          {many && <span>{n.society}</span>}
          {due && <span className={!n.done && due < today ? 'red strong' : ''}><CalendarBlank size={13} /> {due === today ? 'Today' : shortDay(dayOf(due))}{!n.done && due < today ? ' · overdue' : ''}</span>}
          {n.issueRef && <Link to={`/requests?open=${n.aid}:${n.issueRef}`} className="row" style={{ gap: 3 }}><LinkIcon size={13} />{n.issueRef}</Link>}
          {n.priority === 'High' && <Chip tone="red" plain>High</Chip>}
          {n.priority === 'Low' && <Chip plain>Low</Chip>}
        </div>
      </div>
      <button className="x" disabled={busy} title="Delete" onClick={async () => { if (await confirmBox('Delete this task?', { confirm: 'Delete', danger: true })) void run(() => removeNote(n.aid, n.id), 'Deleted'); }}><Trash size={17} /></button>
    </div>
  );
}

function TaskDialog({ onClose }: { onClose: () => void }) {
  const [aid, setAid] = useState(useDefaultAid());
  const { societies } = useWs();
  const tickets = useTickets(societies.filter(s => s.id === aid));
  const [text, setText] = useState('');
  const [due, setDue] = useState(todayYmd());
  const [priority, setPriority] = useState<TaskPriority>('Normal');
  const [ref, setRef] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    if (await attempt(() => addMyNote(aid, text.trim(), { due: due || null, priority, issueRef: ref || null }), 'Task added')) { changed(); onClose(); }
    setBusy(false);
  };
  return (
    <Modal title="Add task" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy || !text.trim()} onClick={() => void save()}>Add</button></>}>
      <div className="form">
        <SocietyField value={aid} onChange={a => { setAid(a); setRef(''); }} />
        <label className="field"><span>Task</span><input className="input" autoFocus value={text} onChange={e => setText(e.target.value)} maxLength={500} placeholder="e.g. Call SmartCare about the Tower 2 lift" /></label>
        <div className="two">
          <label className="field"><span>Due</span><input className="input" type="date" value={due} onChange={e => setDue(e.target.value)} /></label>
          <label className="field"><span>Priority</span><select className="select" value={priority} onChange={e => setPriority(e.target.value as TaskPriority)}><option>High</option><option>Normal</option><option>Low</option></select></label>
        </div>
        <label className="field"><span>About a request (optional)</span>
          <select className="select" value={ref} onChange={e => setRef(e.target.value)}>
            <option value="">None</option>
            {(tickets.data ?? []).filter(t => isOpen(t.status)).map(t => <option key={t.ref} value={t.ref}>{t.ref} · {t.title}</option>)}
          </select>
        </label>
      </div>
    </Modal>
  );
}
