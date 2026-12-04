import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { addDays, todayIst, weekdayOf } from './manager';
import { alerts, inbox, notes, siteBoard, vpmMe, type Alert, type Attention, type Convo, type GateAlert, type Note, type SiteBoard, type SiteDay, type Society } from './vpm';

/* What the property manager's five tabs share: who they are, their societies, the visit boards, residents'
   messages, their own tasks and alerts — read once for all the tabs, and again whenever a tab comes back
   into view (at most every few seconds), so the badges on the bar and the screens agree. */

export type Me = { user: { name: string; phone?: string | null }; societies: Society[]; attention: Attention[]; week: { hours: number; visits: number } | null; band: { min: number; max: number } | null; gateAlerts: GateAlert[] };
export type HubConvo = Convo & { aid: string; society: string };
export type HubNote = Note & { aid: string; society: string };
export type HubVisit = SiteDay & { aid: string; society: string; societyName: string };

type Hub = {
  me: Me | null; boards: Record<string, SiteBoard>; convos: HubConvo[]; tasks: HubNote[]; alerts: Alert[];
  loading: boolean; failed: string | null;
  /** read everything again; `force` skips the few-seconds guard (pull to refresh, after a change) */
  reload: (force?: boolean) => Promise<void>;
  setTasks: (f: (l: HubNote[]) => HubNote[]) => void;
};
const Ctx = createContext<Hub | null>(null);

/** a read that gives up: a server that never answers must not hold every later refresh behind it */
const LIMIT_MS = 15_000;
const within = <T,>(p: Promise<T>, ms = LIMIT_MS): Promise<T> => new Promise<T>((resolve, reject) => {
  const h = setTimeout(() => reject(new Error('Can’t reach the server. Check your connection and pull down to try again.')), ms);
  p.then(v => { clearTimeout(h); resolve(v); }, e => { clearTimeout(h); reject(e); });
});

/** Monday of this India-time week, YYYY-MM-DD: the visit boards start there so the week strip has its past days */
export const mondayIst = () => { const d = todayIst(); return addDays(d, -((weekdayOf(d) + 6) % 7)); };

export function VpmHubProvider({ children, onError }: { children: ReactNode; onError: (msg: string) => void }) {
  const [me, setMe] = useState<Me | null>(null);
  const [boards, setBoards] = useState<Record<string, SiteBoard>>({});
  const [convos, setConvos] = useState<HubConvo[]>([]);
  const [tasks, setTasksState] = useState<HubNote[]>([]);
  const [list, setAlerts] = useState<Alert[]>([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const last = useRef(0);
  const running = useRef<Promise<void> | null>(null);

  const reload = useCallback(async (force = false) => {
    if (running.current) return running.current;
    if (!force && Date.now() - last.current < 4000) return;
    const work = (async () => {
      setLoading(true);
      try {
        const m = await within(vpmMe());
        setMe({ user: m.user, societies: m.societies, attention: m.attention ?? [], week: m.week ?? null, band: m.band ?? null, gateAlerts: m.gateAlerts ?? [] });
        setFailed(null);
        const from = mondayIst();
        // each society on its own: one that fails leaves the others' numbers in place
        const per = await Promise.all(m.societies.map(async so => {
          const [b, c, n] = await Promise.all([
            within(siteBoard(so.id, from, 21)).catch(() => null),
            within(inbox(so.id)).catch(() => null),
            within(notes(so.id)).catch(() => null),
          ]);
          return { so, b, c, n };
        }));
        setBoards(prev => Object.fromEntries(per.map(({ so, b }) => [so.id, b ?? prev[so.id]]).filter(([, b]) => !!b)));
        setConvos(prev => per.flatMap(({ so, c }) => c ? c.map(x => ({ ...x, aid: so.id, society: so.short })) : prev.filter(p => p.aid === so.id))
          .sort((a, b) => Date.parse(b.lastMessageAt) - Date.parse(a.lastMessageAt)));
        setTasksState(prev => per.flatMap(({ so, n }) => n ? n.map(x => ({ ...x, aid: so.id, society: so.short })) : prev.filter(p => p.aid === so.id)));
        alerts().then(setAlerts).catch(() => {});
        last.current = Date.now();
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        setFailed(msg);
        onError(msg);
      } finally {
        setLoading(false);
        running.current = null;
      }
    })();
    running.current = work;
    return work;
  }, [onError]);

  const setTasks = useCallback((f: (l: HubNote[]) => HubNote[]) => setTasksState(f), []);
  const value = useMemo(() => ({ me, boards, convos, tasks, alerts: list, loading, failed, reload, setTasks }), [me, boards, convos, tasks, list, loading, failed, reload, setTasks]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useHub() {
  const h = useContext(Ctx);
  if (!h) throw new Error('useHub outside VpmHubProvider');
  return h;
}

/** every visit day on the boards, with its society, oldest first */
export function allVisits(h: Pick<Hub, 'me' | 'boards'>): HubVisit[] {
  return (h.me?.societies ?? []).flatMap(so => (h.boards[so.id]?.days ?? []).map(d => ({ ...d, aid: so.id, society: so.short, societyName: so.name })))
    .sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start));
}
/** a conversation where the resident wrote last and nobody has answered */
export const waitingReply = (c: Convo) => c.status === 'Open' && c.lastFrom === 'resident';
/** visit items still to do and done: the progress of a visit */
export const progressOf = (d: SiteDay) => ({ done: d.items.filter(i => i.status === 'Done' || i.status === 'Follow-up').length, all: d.items.length });
