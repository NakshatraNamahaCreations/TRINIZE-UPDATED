import {
  Bell, Buildings, CalendarCheck, CaretRight, ChartBar, ChatCircle, Checks, Plus, MagnifyingGlass, Megaphone, SignOut, Sun, Tray, Truck, Users,
  CalendarPlus, ListChecks, NotePencil, Confetti, ClipboardText, List, X,
} from '@phosphor-icons/react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { useWs } from '../auth/Workspace';
import { across, cached, invalidate, scopeKey, useData } from '../lib/cache';
import { ago, todayYmd } from '../lib/format';
import { alerts, groupAlerts, notes, readAlert, readAllAlerts, searchSociety, type SearchHit } from '../lib/vpm';
import { Avatar, confirmBox, Failed } from './ui';

const TITLES: Record<string, string> = {
  '': 'Today', societies: 'Societies', visits: 'Visits', requests: 'Requests', tasks: 'Tasks', messages: 'Messages',
  vendors: 'Vendors', residents: 'Residents', notices: 'Notices & events', reports: 'Reports', inspections: 'Inspections',
};

export function Shell() {
  const { me, meError, societies, user, signOut, reloadMe } = useWs();
  const loc = useLocation();
  // on a phone the menu slides in over the page; it closes when a page is picked
  const [menu, setMenu] = useState(false);
  useEffect(() => { window.scrollTo(0, 0); setMenu(false); }, [loc.pathname]);
  useEffect(() => {
    if (!menu) return;
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenu(false); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [menu]);
  const needs = societies.reduce((n, s) => n + (s.needs ?? s.fresh + s.overdue), 0);
  const unread = societies.reduce((n, s) => n + (s.unread ?? 0), 0);
  // tasks due today or earlier, still open — across every society
  const tasks = useData(societies.length ? scopeKey('notes', societies) : null, () => across(societies, 'notes', notes));
  const today = todayYmd();
  const dueTasks = (tasks.data ?? []).filter(n => !n.done && n.due && n.due.slice(0, 10) <= today).length;

  const nav = (to: string, label: string, icon: ReactNode, count?: number, hot?: boolean) => (
    <NavLink to={to} end={to === '/'} className={({ isActive }) => 'nav' + (isActive ? ' active' : '')}>
      {icon}{label}{!!count && <span className={'count' + (hot ? ' hot' : '')}>{count}</span>}
    </NavLink>
  );
  return (
    <div className={'app' + (menu ? ' menu-open' : '')}>
      {menu && <div className="rail-scrim" onClick={() => setMenu(false)} aria-hidden />}
      <aside className="rail" aria-label="Menu">
        <div className="brand">
          <span className="brand-mark">T</span><div>Trinize<small>Property manager</small></div>
          <button className="rail-close" onClick={() => setMenu(false)} aria-label="Close menu"><X size={20} /></button>
        </div>
        <div className="rail-head"><div className="k">Manager workspace</div><div className="v">{societies.length ? `${societies.length} ${societies.length === 1 ? 'society' : 'societies'}` : '…'}</div></div>
        <nav>
          {nav('/', 'Today', <Sun size={19} />)}
          {nav('/societies', 'Societies', <Buildings size={19} />)}
          {nav('/visits', 'Visits', <CalendarCheck size={19} />, societies.reduce((n, s) => n + (s.visitRequests ?? 0), 0))}
          {nav('/inspections', 'Inspections', <ClipboardText size={19} />)}
          {nav('/requests', 'Requests', <Tray size={19} />, needs, true)}
          {nav('/tasks', 'Tasks', <Checks size={19} />, dueTasks)}
          {nav('/messages', 'Messages', <ChatCircle size={19} />, unread)}
          <div className="rail-group">Manage</div>
          {nav('/vendors', 'Vendors', <Truck size={19} />)}
          {nav('/residents', 'Residents', <Users size={19} />)}
          {nav('/notices', 'Notices & events', <Megaphone size={19} />, societies.reduce((n, s) => n + (s.posts ?? 0), 0))}
          {nav('/reports', 'Reports', <ChartBar size={19} />)}
        </nav>
        <div className="rail-me">
          <Avatar name={user?.name} />
          <div style={{ minWidth: 0 }}><b className="ellipsis">{user?.name}</b><span>Property manager{societies.length ? ` · ${societies.length}` : ''}</span>
            {me?.reportsTo !== undefined && <span className="ellipsis" title={me.reportsTo ? `${me.reportsTo.name} · ${me.reportsTo.title}` : undefined}>{me.reportsTo ? `Reports to ${me.reportsTo.name}` : 'Your manager isn’t set yet'}</span>}</div>
          <button onClick={async () => { if (await confirmBox('Sign out?\nYou’ll need a one-time code to sign in again.', { confirm: 'Sign out' })) signOut(); }} title="Sign out" aria-label="Sign out"><SignOut size={18} /></button>
        </div>
      </aside>
      <div className="main">
        <TopBar onMenu={() => setMenu(true)} />
        <main className="page">
          {meError && !me ? <Failed error={meError} retry={reloadMe} /> : !me ? <div className="skeleton" style={{ minHeight: 300 }} /> : <Outlet />}
        </main>
      </div>
    </div>
  );
}

function TopBar({ onMenu }: { onMenu: () => void }) {
  const { societies, pick, setPick } = useWs();
  const loc = useLocation();
  const [searching, setSearching] = useState(false);
  useEffect(() => { setSearching(false); }, [loc.pathname, loc.search]);
  const parts = loc.pathname.split('/').filter(Boolean);
  const section = TITLES[parts[0] ?? ''] ?? '';
  const crumb = (loc.state as { crumb?: string } | null)?.crumb;
  return (
    <header className={'top' + (searching ? ' searching' : '')}>
      <button className="iconbtn menu-btn" onClick={onMenu} aria-label="Open menu"><List size={20} /></button>
      <div className="crumbs">{parts.length > 1 && crumb ? <>{section}<CaretRight size={13} /><b>{crumb}</b></> : <b>{section}</b>}</div>
      <div className="grow" />
      {societies.length > 1 && (
        <select className="select society-pick" value={pick} onChange={e => setPick(e.target.value)} aria-label="Society">
          <option value="all">All my societies</option>
          {societies.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      )}
      <Search onClose={() => setSearching(false)} />
      <button className="iconbtn search-btn" onClick={() => { setSearching(true); setTimeout(() => document.querySelector<HTMLInputElement>(".top .search input")?.focus(), 0); }} aria-label="Search"><MagnifyingGlass size={19} /></button>
      <Alerts />
      <NewMenu />
    </header>
  );
}

function Search({ onClose }: { onClose: () => void }) {
  const { scope, nameOf } = useWs();
  const go = useNavigate();
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<(SearchHit & { aid: string })[] | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === '/' && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement)) { e.preventDefault(); box.current?.querySelector('input')?.focus(); }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);
  useEffect(() => {
    if (q.trim().length < 2) { setHits(null); return; }
    let on = true;
    const t = setTimeout(() => {
      void Promise.all(scope.map(s => cached(`search:${s.id}:${q.trim().toLowerCase()}`, () => searchSociety(s.id, q.trim())).then(r => r.map(h => ({ ...h, aid: s.id }))).catch(() => [])))
        .then(r => { if (on) setHits(r.flat().filter(h => h.kind !== 'Page' && h.kind !== 'Bill')); });
    }, 250);
    return () => { on = false; clearTimeout(t); };
  }, [q, scope]);
  useEffect(() => {
    const off = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setHits(null); };
    document.addEventListener('mousedown', off);
    return () => document.removeEventListener('mousedown', off);
  }, []);
  const open = (h: SearchHit & { aid: string }) => {
    setHits(null); setQ('');
    if (h.kind === 'Work order') go(`/requests?open=${h.aid}:${h.label}`);
    else if (h.kind === 'Vendor') go(`/vendors?q=${encodeURIComponent(h.label)}`);
    else go(`/residents?q=${encodeURIComponent(h.label)}`);
  };
  return (
    <div className="search" ref={box}>
      <MagnifyingGlass size={16} />
      <input className="input" placeholder="Search requests, flats, vendors…  /" value={q} onChange={e => setQ(e.target.value)} onKeyDown={e => { if (e.key === 'Escape') { setQ(''); setHits(null); onClose(); } }} />
      <button className="search-close" onClick={() => { setQ(''); setHits(null); onClose(); }} aria-label="Close search"><X size={18} /></button>
      {hits && (
        <div className="search-pop">
          {hits.length === 0 ? <div className="muted small" style={{ padding: 10 }}>Nothing matches “{q}”.</div> : hits.map((h, i) => (
            <button key={i} onClick={() => open(h)}>
              <div className="strong">{h.label} <span className="muted small">· {h.kind === 'Work order' ? 'Request' : h.kind}</span></div>
              <div className="muted small ellipsis">{h.sub}{scope.length > 1 ? ` · ${nameOf(h.aid)}` : ''}</div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function Alerts() {
  const [open, setOpen] = useState(false);
  const list = useData('alerts', alerts);
  const go = useNavigate();
  const box = useRef<HTMLDivElement>(null);
  const grouped = useMemo(() => groupAlerts(list.data ?? []).slice(0, 30), [list.data]);
  const unread = grouped.filter(a => !a.read).length;
  useEffect(() => {
    const t = setInterval(() => invalidate('alerts'), 60_000);
    const off = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', off);
    return () => { clearInterval(t); document.removeEventListener('mousedown', off); };
  }, []);
  const follow = async (a: (typeof grouped)[number]) => {
    setOpen(false);
    await Promise.all(a.unreadIds.map(id => readAlert(id).catch(() => {})));
    invalidate('alerts');
    const ref = /ISS-\d+/.exec(a.href ?? a.title)?.[0];
    if (ref) go(`/requests?find=${ref}`);
    else if (/message|conversation/i.test(a.kind + a.title)) go('/messages');
    else if (/visit/i.test(a.kind + a.title)) go('/visits');
  };
  return (
    <div style={{ position: 'relative' }} ref={box}>
      <button className="iconbtn" onClick={() => setOpen(o => !o)} aria-label="Alerts"><Bell size={19} />{unread > 0 && <span className="dot" />}</button>
      {open && (
        <div className="menu alerts">
          <div className="row" style={{ padding: '6px 10px' }}>
            <b>Alerts</b>
            {unread > 0 && <button className="btn sm ghost" style={{ marginLeft: 'auto', width: 'auto' }} onClick={async () => { if (!(await confirmBox(`Mark all ${unread} alerts as read?`, { confirm: 'Mark all read' }))) return; await readAllAlerts().catch(() => {}); invalidate('alerts'); }}>Mark all read</button>}
          </div>
          {list.error && <div className="muted small" style={{ padding: 10 }}>{list.error}</div>}
          {!grouped.length && !list.error && <div className="muted small" style={{ padding: 10 }}>Nothing new.</div>}
          {grouped.map(a => (
            <div key={a.id} className={'a' + (a.read ? '' : ' unread')} onClick={() => void follow(a)}>
              <b>{a.title}</b>{a.ids.length > 1 && <span className="muted small"> ×{a.ids.length}</span>}
              <div className="small muted">{a.body}</div>
              <div className="small muted">{ago(a.createdAt)}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function NewMenu() {
  const [open, setOpen] = useState(false);
  const go = useNavigate();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const off = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', off);
    return () => document.removeEventListener('mousedown', off);
  }, []);
  const item = (icon: ReactNode, label: string, to: string) => <button onClick={() => { setOpen(false); go(to); }}>{icon}{label}</button>;
  return (
    <div style={{ position: 'relative' }} ref={box}>
      <button className="btn primary" onClick={() => setOpen(o => !o)}><Plus size={16} weight="bold" />New</button>
      {open && (
        <div className="menu">
          {item(<Tray size={18} />, 'Log a request', '/requests?new=1')}
          {item(<ListChecks size={18} />, 'Add a task', '/tasks?new=1')}
          {item(<CalendarPlus size={18} />, 'Add to a visit', '/visits?new=1')}
          {item(<ClipboardText size={18} />, 'Start an inspection', '/inspections?new=1')}
          {item(<NotePencil size={18} />, 'Write a notice', '/notices?new=notice')}
          {item(<Confetti size={18} />, 'Create an event', '/notices?new=event')}
        </div>
      )}
    </div>
  );
}
