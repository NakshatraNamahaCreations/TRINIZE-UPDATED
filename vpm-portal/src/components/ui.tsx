import {
  ArrowsDownUp, Bug, CaretDoubleUp, CaretUp, Drop, Fan, Lightning, Minus, Plug, ShieldCheck, Siren, Trash, Wrench, X, type Icon,
} from '@phosphor-icons/react';
import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { initials, STATUS_LABEL, STATUS_TONE, tint } from '../lib/format';
import type { Status, Ticket } from '../lib/vpm';

export function Chip({ tone = '', plain, children }: { tone?: string; plain?: boolean; children: ReactNode }) {
  return <span className={`chip ${tone}${plain ? ' plain' : ''}`}>{children}</span>;
}
export const StatusChip = ({ s }: { s: Status }) => <Chip tone={STATUS_TONE[s]}>{STATUS_LABEL[s]}</Chip>;
export function Pri({ p }: { p: Ticket['priority'] }) {
  const I = p === 'Emergency' ? Siren : p === 'High' ? CaretDoubleUp : p === 'Medium' ? CaretUp : Minus;
  return <span className={`pri ${p}`}><I size={14} weight="bold" />{p}</span>;
}
const CAT_ICON: Record<string, Icon> = {
  Electrical: Lightning, Plumbing: Drop, Lifts: ArrowsDownUp, Sanitation: Trash, HVAC: Fan, 'Pest control': Bug, Appliance: Plug, Security: ShieldCheck,
};
export function CatIcon({ category, hot }: { category: string; hot?: boolean }) {
  const I = CAT_ICON[category] ?? Wrench;
  return <span className={`cat-ico${hot ? ' hot' : ''}`}><I size={17} /></span>;
}
export const Avatar = ({ name, lg }: { name: string | null | undefined; lg?: boolean }) => <span className={`avatar ${tint(name)}${lg ? ' lg' : ''}`}>{initials(name)}</span>;

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="empty"><b>{title}</b>{children}</div>;
}
export function Loading({ rows = 1, h = 90 }: { rows?: number; h?: number }) {
  return <div className="stack">{Array.from({ length: rows }, (_, i) => <div key={i} className="skeleton" style={{ minHeight: h }} />)}</div>;
}
export function Failed({ error, retry }: { error: string; retry?: () => void }) {
  return <div className="notice bad"><span style={{ flex: 1 }}>{error}</span>{retry && <button className="btn sm" onClick={retry}>Try again</button>}</div>;
}

/** A headline number. With `to`, the whole card opens the list behind the number. */
export function Kpi({ icon, label, value, sub, alert, to, children }: { icon?: ReactNode; label: string; value: ReactNode; sub?: ReactNode; alert?: boolean; to?: string; children?: ReactNode }) {
  const body = (
    <>
      <div className="k">{icon}{label}</div>
      <div className="v">{value}</div>
      {children}
      {sub && <div className="s">{sub}</div>}
    </>
  );
  const cls = `card kpi${alert ? ' alert' : ''}`;
  return to ? <Link to={to} className={cls + ' go'}>{body}</Link> : <div className={cls}>{body}</div>;
}

function useEscape(onClose: () => void) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
}
export function Drawer({ eyebrow, title, onClose, children }: { eyebrow?: ReactNode; title: ReactNode; onClose: () => void; children: ReactNode }) {
  useEscape(onClose);
  return (
    <div className="scrim" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <aside className="drawer" role="dialog" aria-modal="true">
        <div className="drawer-h">
          <div style={{ minWidth: 0 }}>{eyebrow && <div className="eyebrow">{eyebrow}</div>}<h2>{title}</h2></div>
          <button className="x" onClick={onClose} aria-label="Close"><X size={20} /></button>
        </div>
        <div className="drawer-b">{children}</div>
      </aside>
    </div>
  );
}
export function Modal({ title, onClose, children, footer, wide }: { title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  useEscape(onClose);
  return (
    <div className="scrim center" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal" role="dialog" aria-modal="true" style={wide ? { width: 'min(720px, 100%)' } : undefined}>
        <div className="modal-h"><h2>{title}</h2><button className="x" onClick={onClose} aria-label="Close"><X size={18} /></button></div>
        <div className="modal-b">{children}</div>
        {footer && <div className="modal-f">{footer}</div>}
      </div>
    </div>
  );
}

/* ---------- a short message at the bottom of the screen ---------- */
let show: (text: string, bad?: boolean) => void = () => {};
export const toast = (text: string, bad = false) => show(text, bad);
export function ToastHost() {
  const [t, setT] = useState<{ text: string; bad: boolean; id: number } | null>(null);
  useEffect(() => {
    show = (text, bad = false) => setT({ text, bad, id: Date.now() });
    return () => { show = () => {}; };
  }, []);
  useEffect(() => {
    if (!t) return;
    const h = setTimeout(() => setT(null), t.bad ? 5000 : 2800);
    return () => clearTimeout(h);
  }, [t]);
  return t ? <div className={`toast${t.bad ? ' bad' : ''}`} role="status">{t.text}</div> : null;
}

/* ---------- "are you sure?" before a change ----------
   await confirmBox('Approve the estimate?\nThe vendor can go ahead.', { confirm: 'Approve' }) — true when confirmed.
   The first line is the question; anything after a line break explains it. */
type Ask = { q: string; body?: string; confirm: string; danger: boolean; settle: (yes: boolean) => void };
let pushAsk: ((a: Ask) => void) | null = null;
export function confirmBox(message: string, o: { confirm?: string; danger?: boolean } = {}): Promise<boolean> {
  const [q, ...rest] = message.trim().split('\n');
  return new Promise(settle => {
    const a = { q: q!, body: rest.join(' ').trim() || undefined, confirm: o.confirm ?? 'Confirm', danger: !!o.danger, settle };
    if (pushAsk) pushAsk(a); else settle(window.confirm(message));
  });
}
export function AskHost() {
  const [list, setList] = useState<Ask[]>([]);
  useEffect(() => { pushAsk = a => setList(l => [...l, a]); return () => { pushAsk = null; }; }, []);
  const cur = list[0];
  if (!cur) return null;
  const done = (yes: boolean) => { cur.settle(yes); setList(l => l.slice(1)); };
  // its own layer: it must sit above the phone-width side menu and any drawer or modal it was asked from
  return (
    <div className="ask-layer"><Modal title={cur.q} onClose={() => done(false)}
      footer={<><button className="btn ghost" onClick={() => done(false)}>Cancel</button>
        <button className={`btn ${cur.danger ? 'danger-solid' : 'primary'}`} autoFocus onClick={() => done(true)}>{cur.confirm}</button></>}>
      {cur.body ? <p style={{ margin: 0, color: 'var(--ink-2)' }}>{cur.body}</p> : null}
    </Modal></div>
  );
}

/** run a change: shows the server's reason if it is refused; returns whether it worked */
export async function attempt(fn: () => Promise<unknown>, ok?: string) {
  try {
    await fn();
    if (ok) toast(ok);
    return true;
  } catch (e) {
    toast((e as Error).message || 'Something went wrong.', true);
    return false;
  }
}
