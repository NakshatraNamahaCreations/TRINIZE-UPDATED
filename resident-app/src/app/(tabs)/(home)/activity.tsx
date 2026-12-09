import { LinearGradient } from 'expo-linear-gradient';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { useUI } from '@/components/Overlay';
import { Btn, Card, CountUp, FadeIn, Header, Icon, Meta, Screen, Txt, type IconName } from '@/components/ui';
import { useT, type Key } from '@/i18n';
import { LIVE } from '@/lib/api';
import { fetchActiveDays, fetchAskedQuestions, fetchSentNotes, type ActiveDays } from '@/lib/live2';
import { useFocusEffect } from '@/lib/refresh';
import { ME, myStats } from '@/store/data';
import { useStore } from '@/store/store';
import { C } from '@/theme';
import type { ImpactFocus } from './impact';

/* One impact number from Home, opened on a page of its own: everything behind it from the resident's first day —
   every note they sent, every question they asked, every day they opened the app. */

type Row = { key: string; text: string; meta: string; at?: string };
const KINDS: Record<ImpactFocus, { icon: IconName; label: Key; body: Key; grad: [string, string]; fg: string }> = {
  gratitudes: { icon: 'heart', label: 'home.impact.gratitudes', body: 'activity.grat.b', grad: ['#7C3AED', '#A855F7'], fg: C.acc },
  chats: { icon: 'chatbubble-ellipses', label: 'home.impact.chats', body: 'activity.chats.b', grad: ['#0369A1', '#0EA5E9'], fg: '#0369A1' },
  days: { icon: 'flame', label: 'home.impact.days', body: 'activity.days.b', grad: ['#D97706', '#F59E0B'], fg: '#D97706' },
};

const date = (iso: string) => new Date(iso.length === 10 ? iso + 'T00:00:00' : iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
const stamp = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
const monthOf = (iso: string) => new Date(iso.length === 10 ? iso + 'T00:00:00' : iso).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });

export default function Activity() {
  const router = useRouter();
  const { kind: raw } = useLocalSearchParams<{ kind?: ImpactFocus }>();
  const kind: ImpactFocus = raw && raw in KINDS ? raw : 'gratitudes';
  const k = KINDS[kind];
  const { state } = useStore();
  const { openSheet } = useUI();
  const { t, tx } = useT();
  const my = myStats(state);

  const [rows, setRows] = useState<Row[] | null>(null);
  const [total, setTotal] = useState<number | null>(null);
  const [more, setMore] = useState(false);
  const [days, setDays] = useState<ActiveDays | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  // what this phone already has: the demo, or the server not answering (an older server has no history to give)
  const local = useCallback((): Row[] => kind === 'gratitudes'
    ? state.gratitudes.filter(g => g.by === ME.name).map((g, i) => ({ key: 'g' + i, text: `“${g.text}”`, meta: `→ ${tx('to', g.to)} · ${tx('gcat', g.cat)} · ${g.when}` }))
    : kind === 'chats'
      ? [...state.chat.log.flatMap(m => (m.who === 'me' ? [m.text] : [])).reverse(), ...state.me.pastChats].map((q, i) => ({ key: 'c' + i, text: q, meta: '' }))
      : [], [kind, state.gratitudes, state.chat.log, state.me.pastChats, tx]);

  const load = useCallback(async (before?: string) => {
    if (!LIVE) return;
    setBusy(true);
    try {
      if (kind === 'days') {
        setDays(await fetchActiveDays());
      } else {
        const page = kind === 'gratitudes'
          ? await fetchSentNotes(before).then(p => ({ ...p, rows: p.items.map(n => ({ key: n.id, at: n.createdAt, text: `“${n.text}”`, meta: `→ ${tx('to', n.to)} · ${tx('gcat', n.category)} · ${date(n.createdAt)}` })) }))
          : await fetchAskedQuestions(before).then(p => ({ ...p, rows: p.items.map(q => ({ key: q.id, at: q.createdAt, text: q.text, meta: stamp(q.createdAt) })) }));
        setRows(prev => (before && prev ? [...prev, ...page.rows] : page.rows));
        setTotal(page.total);
        setMore(page.more);
      }
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }, [kind, tx]);

  // on opening, and again when pulled to refresh
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  // a note sent from this page's own sheet never leaves the page, so focus doesn't fire: read again once it lands
  const sentCount = state.gratitudes.length;
  const seen = useRef(sentCount);
  useEffect(() => {
    if (kind !== 'gratitudes' || seen.current === sentCount) return;
    seen.current = sentCount;
    void load();
  }, [kind, sentCount, load]);

  const list = rows ?? local();
  const count = kind === 'days' ? (days?.total ?? my.days) : (total ?? my[kind]);
  const since = days?.since ?? state.me.since;
  const last = list[list.length - 1]?.at;

  // newest first, under a heading for each month
  const groups: { month: string; rows: Row[] }[] = [];
  for (const r of list) {
    const m = r.at ? monthOf(r.at) : '';
    const g = groups[groups.length - 1];
    if (g && g.month === m) g.rows.push(r); else groups.push({ month: m, rows: [r] });
  }

  return (
    <Screen header={<Header title={t(k.label)} back="/" bell />}>
      <FadeIn>
        <LinearGradient colors={k.grad} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={s.hero}>
          <View style={s.heroIcon}><Icon name={k.icon} size={22} color="#fff" /></View>
          <View style={{ flex: 1 }}>
            <CountUp value={count} style={{ fontSize: 28, color: '#fff' }} />
            <Txt w={700} style={{ color: '#fff', fontSize: 13.5 }}>{t(k.label)}</Txt>
            {!!since && <Txt w={500} style={{ color: 'rgba(255,255,255,.9)', fontSize: 12, marginTop: 2 }}>{t('activity.since', { date: date(since) })}</Txt>}
          </View>
        </LinearGradient>
      </FadeIn>
      <Meta style={{ marginHorizontal: 18, marginTop: 10 }}>{t(k.body)}</Meta>
      {failed && <Meta style={{ marginHorizontal: 18, marginTop: 6, color: C.warn }}>{t('activity.offline')}</Meta>}

      {kind === 'days' ? <DaysView data={days} fallback={{ streak: state.me.streak, best: state.me.best, last14: state.me.last14 }} busy={busy} /> : (
        <>
          {busy && rows === null && <ActivityIndicator color={k.fg} style={{ marginTop: 24 }} />}
          {!(busy && rows === null) && list.length === 0 && (
            <Card><Meta style={{ paddingVertical: 6 }}>{t(kind === 'gratitudes' ? 'impact.grat.empty' : 'activity.chats.empty')}</Meta></Card>
          )}
          {groups.map(g => (
            <Card key={g.month + g.rows[0]!.key}>
              {!!g.month && <Txt w={800} style={s.month}>{g.month.toUpperCase()}</Txt>}
              {g.rows.map((r, i) => (
                <View key={r.key} style={[s.item, i === g.rows.length - 1 && { borderBottomWidth: 0 }]}>
                  {kind === 'chats' && <Icon name="chatbubble-outline" size={14} color={C.ink3} style={{ marginTop: 2 }} />}
                  <View style={{ flex: 1 }}>
                    <Txt style={{ fontSize: 13, lineHeight: 19 }}>{r.text}</Txt>
                    {!!r.meta && <Meta style={{ marginTop: 3 }}>{r.meta}</Meta>}
                  </View>
                </View>
              ))}
            </Card>
          ))}
          {more && !!last && (
            <Btn variant="soft" label={busy ? t('activity.loading') : t('activity.older')} disabled={busy} onPress={() => void load(last)} style={{ alignSelf: 'center', marginTop: 12 }} />
          )}
          <View style={{ marginHorizontal: 14, marginTop: 14 }}>
            {kind === 'gratitudes'
              ? <Btn full variant="gradient" icon="heart" label={t('home.sendGratitude')} onPress={() => openSheet('gratitude')} />
              : <Btn full variant="gradient" icon="sparkles" label={t('impact.chats.open')} onPress={() => router.navigate('/assistant')} />}
          </View>
        </>
      )}
    </Screen>
  );
}

/** Streaks, then a calendar for every month from the first day to this one, newest first. */
function DaysView({ data, fallback, busy }: { data: ActiveDays | null; fallback: { streak: number; best: number; last14: boolean[] }; busy: boolean }) {
  const { t } = useT();
  const daysN = (n: number) => (n === 1 ? t('impact.day1') : t('impact.daysN', { n }));
  const streak = data?.streak ?? fallback.streak, best = data?.best ?? fallback.best;

  // without the server's list (the demo), the last 14 days are what the phone knows
  const [indiaToday] = useState(() => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10));
  const today = data?.today ?? indiaToday;
  const on = new Set(data?.days ?? fallback.last14.flatMap((x, i) => (x ? [shift(today, i - 13)] : [])));
  const first = data?.since ?? (fallback.last14.some(Boolean) ? shift(today, -13) : today);

  const months: { y: number; m: number }[] = [];
  for (let y = +today.slice(0, 4), m = +today.slice(5, 7) - 1; ; m--) {
    if (m < 0) { m = 11; y--; }
    months.push({ y, m });
    if (y < +first.slice(0, 4) || (y === +first.slice(0, 4) && m <= +first.slice(5, 7) - 1) || months.length >= 120) break;
  }

  return (
    <>
      <View style={s.streaks}>
        <View style={s.streakBox}><Meta>{t('impact.streak')}</Meta><Txt w={800} style={{ fontSize: 16, color: '#D97706' }}>{daysN(streak)}</Txt></View>
        <View style={s.streakBox}><Meta>{t('impact.best')}</Meta><Txt w={800} style={{ fontSize: 16 }}>{daysN(best)}</Txt></View>
      </View>
      {busy && !data && <ActivityIndicator color="#D97706" style={{ marginTop: 18 }} />}
      {months.map(({ y, m }) => {
        const key = `${y}-${String(m + 1).padStart(2, '0')}`;
        const inMonth = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
        const lead = (new Date(Date.UTC(y, m, 1)).getUTCDay() + 6) % 7; // weeks start on Monday
        const active = [...on].filter(d => d.startsWith(key)).length;
        return (
          <Card key={key}>
            <View style={s.monthHead}>
              <Txt w={800} style={s.month}>{monthOf(key + '-01').toUpperCase()}</Txt>
              <Meta>{daysN(active)}</Meta>
            </View>
            <View style={s.week}>
              {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => <Txt key={i} w={700} style={s.wd}>{d}</Txt>)}
            </View>
            <View style={s.week}>
              {Array.from({ length: lead }, (_, i) => <View key={'x' + i} style={s.cell} />)}
              {Array.from({ length: inMonth }, (_, i) => {
                const d = `${key}-${String(i + 1).padStart(2, '0')}`;
                const lit = on.has(d), isToday = d === today, out = d < first || d > today;
                return (
                  <View key={d} style={s.cell}>
                    <View style={[s.day, lit && s.dayOn, isToday && s.today, out && { opacity: 0.35 }]}>
                      <Txt w={lit ? 800 : 500} style={{ fontSize: 11.5, color: lit ? '#fff' : C.ink2 }}>{i + 1}</Txt>
                    </View>
                  </View>
                );
              })}
            </View>
          </Card>
        );
      })}
    </>
  );
}

/** a YYYY-MM-DD date moved by n days */
function shift(day: string, n: number) {
  const d = new Date(day + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

const s = StyleSheet.create({
  hero: { marginTop: 12, marginHorizontal: 14, borderRadius: 16, padding: 16, flexDirection: 'row', alignItems: 'center', gap: 14 },
  heroIcon: { width: 46, height: 46, borderRadius: 23, backgroundColor: 'rgba(255,255,255,.2)', alignItems: 'center', justifyContent: 'center' },
  month: { fontSize: 12, letterSpacing: 0.6, color: C.ink3, marginBottom: 4 },
  monthHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 },
  item: { flexDirection: 'row', gap: 8, paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: C.line },
  streaks: { flexDirection: 'row', gap: 8, marginHorizontal: 14, marginTop: 12 },
  streakBox: { flex: 1, backgroundColor: '#fff', borderRadius: 12, paddingVertical: 10, paddingHorizontal: 12, borderWidth: 1, borderColor: C.line },
  week: { flexDirection: 'row', flexWrap: 'wrap' },
  wd: { width: `${100 / 7}%`, textAlign: 'center', fontSize: 11, color: C.ink3, paddingVertical: 4 },
  cell: { width: `${100 / 7}%`, alignItems: 'center', paddingVertical: 3 },
  day: { width: 30, height: 30, borderRadius: 8, backgroundColor: C.dimBg, alignItems: 'center', justifyContent: 'center' },
  dayOn: { backgroundColor: '#F59E0B' },
  today: { borderWidth: 2, borderColor: '#B45309' },
});
