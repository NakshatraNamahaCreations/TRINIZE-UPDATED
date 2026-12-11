import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { Meta, Txt } from '@/components/ui';
import { useT, type Key } from '@/i18n';
import { when, type Status, type Tat } from '@/lib/vpm';
import { C } from '@/theme';

/* The complaint TAT ladder (backend lib/tat.ts), as the property manager sees it: who answers for a complaint nobody has
   acted on yet. L1 Property Manager for the first `hours.l1` hours, L2 Manager for the next `hours.l2`, L3 COO from
   `l1 + l2` hours — then the TAT is breached. It stops climbing once action is underway.
   `tat` is left out by an older server: everything here renders nothing without it. */

type T = ReturnType<typeof useT>['t'];
type Level = 1 | 2 | 3;

/** each level's colours: the chip's background, its accent (dot, rail, border) and its text */
export const TAT_TONE: Record<Level, { bg: string; fg: string; ink: string }> = {
  1: { bg: '#E6F3FA', fg: '#1B78B4', ink: '#1B78B4' },
  // the amber is darkened for the words only, so small text stays readable on the pale amber
  2: { bg: '#FFF4DF', fg: '#D98200', ink: '#A35F00' },
  3: { bg: '#FDE7EC', fg: '#D2334E', ink: '#C0273F' },
};
/** the default names, for a server that doesn't send `names` (all three levels, Level 1 first) */
const DEFAULT_NAME: Record<Level, string> = { 1: 'Property Manager', 2: 'Manager', 3: 'Chief Operating Officer (COO)' };
const DONE: Status[] = ['Resolved', 'Closed'];

const lvl = (n: number): Level => (n >= 3 ? 3 : n <= 1 ? 1 : 2);
/** "Chief Operating Officer (COO)" → "COO"; a name without an abbreviation stays as it is */
export const shortName = (name: string | null | undefined) => {
  const s = (name ?? '').trim();
  return s.match(/\(([^()]+)\)\s*$/)?.[1]?.trim() || s;
};
/** still climbing: not actioned and not fixed */
const waitingOf = (tat: Tat, status: Status) => !tat.actioned && !DONE.includes(status);
const nameAt = (tat: Tat, n: Level) => {
  const named = Array.isArray(tat.names) ? tat.names[n - 1] : undefined;
  if (typeof named === 'string' && named.trim()) return named;
  return n === lvl(tat.level) && tat.name ? tat.name : DEFAULT_NAME[n];
};

/** "1 h 20 m", "45 m", "2 h" until `iso`; null when it has passed or can't be read */
function left(iso: string | null, t: T) {
  const ms = iso ? Date.parse(iso) - Date.now() : NaN;
  if (!Number.isFinite(ms) || ms <= 0) return null;
  const all = Math.ceil(ms / 60000), h = Math.floor(all / 60), m = all % 60;
  return h ? (m ? t('tat.dur.hm', { h, m }) : t('tat.dur.h', { h })) : t('tat.dur.m', { m });
}

/** the TAT state in words, for a screen reader reading a request card */
export function tatWords(tat: Tat | null | undefined, status: Status, t: T) {
  if (!tat) return '';
  if (waitingOf(tat, status)) return `${t('tat.a11y', { n: lvl(tat.level), name: tat.name ?? '' })}${lvl(tat.level) === 3 ? '. ' + t('tat.breached') : ''}`;
  return tat.breached ? t('tat.breached') : '';
}

/**
 * The badge on a request in a list. Waiting: "L2 · Manager" in its level's colour, and at L3 a red "SLA breached".
 * Once action is underway: only a muted "SLA breached" if it was breached; otherwise nothing.
 */
export function TatBadge({ tat, status, style }: { tat?: Tat | null; status: Status; style?: StyleProp<ViewStyle> }) {
  const { t } = useT();
  if (!tat) return null;
  if (waitingOf(tat, status)) {
    const n = lvl(tat.level), tone = TAT_TONE[n];
    return (
      <View style={[s.row, style]}>
        <View style={[s.chip, { backgroundColor: tone.bg }]}>
          <View style={[s.dot, { backgroundColor: tone.fg }]} />
          <Txt w={800} style={[s.chipText, { color: tone.ink }]}>{`L${n} · ${shortName(tat.name)}`}</Txt>
        </View>
        {n === 3 && <View style={[s.chip, { backgroundColor: TAT_TONE[3].fg }]}><Txt w={800} style={[s.chipText, { color: '#fff' }]}>{t('tat.breached')}</Txt></View>}
      </View>
    );
  }
  if (!tat.breached) return null;
  return (
    <View style={[s.row, style]}>
      <View style={[s.chip, { backgroundColor: C.dimBg }]}><Txt w={800} style={[s.chipText, { color: C.ink2 }]}>{t('tat.breached')}</Txt></View>
    </View>
  );
}

/** The request page's "Response TAT" card: the three levels as a ladder, the one reached marked, and where it stands. */
export function TatLadder({ tat, status, style }: { tat?: Tat | null; status: Status; style?: StyleProp<ViewStyle> }) {
  const { t } = useT();
  if (!tat) return null;
  const at = lvl(tat.level);
  const waiting = waitingOf(tat, status);
  const l1 = Number(tat.hours?.l1), l2 = Number(tat.hours?.l2);
  const known = Number.isFinite(l1) && Number.isFinite(l2);
  const hoursOf: Record<Level, [Key, number]> = { 1: ['tat.h1', l1], 2: ['tat.h2', l2], 3: ['tat.h3', l1 + l2] };

  let line: { text: string; fg: string } | null = null;
  if (waiting && at < 3) {
    const nx = (at + 1) as Level, by = left(tat.nextAt, t), name = shortName(nameAt(tat, nx));
    line = { text: by ? t('tat.next', { n: nx, name, left: by }) : t('tat.nextNow', { n: nx, name }), fg: TAT_TONE[nx].ink };
  } else if (waiting) {
    line = { text: t('tat.top', { name: shortName(tat.name) }), fg: TAT_TONE[3].ink };
  } else {
    line = { text: tat.actionAt ? t('tat.since', { time: when(tat.actionAt) }) : t('tat.underway'), fg: C.good };
  }

  return (
    <View style={[s.card, style]}>
      <Txt w={800} style={{ fontSize: 15.5, marginBottom: 10 }} accessibilityRole="header">{t('tat.title')}</Txt>
      {([1, 2, 3] as Level[]).map(n => {
        const tone = TAT_TONE[n], reached = n <= at, here = n === at;
        const [hKey, h] = hoursOf[n];
        return (
          <View key={n} style={s.step}>
            <View style={s.rail}>
              <View style={[s.num, reached ? { backgroundColor: tone.fg, borderColor: tone.fg } : { borderColor: C.line }]}>
                <Txt w={800} style={{ fontSize: 12, color: reached ? '#fff' : C.ink3 }}>{n}</Txt>
              </View>
              {n < 3 && <View style={[s.bar, { backgroundColor: n < at ? TAT_TONE[(n + 1) as Level].fg : C.line }]} />}
            </View>
            <View style={[s.body, here && { backgroundColor: tone.bg, borderColor: tone.fg }]}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <Txt w={800} style={{ fontSize: 13.5, color: reached ? tone.ink : C.ink2 }}>{t('tat.level', { n })} · {nameAt(tat, n)}</Txt>
                {here && <View style={[s.now, { backgroundColor: tone.fg }]}><Txt w={800} style={{ fontSize: 10.5, color: '#fff' }}>{t(waiting ? 'tat.now' : 'tat.reached')}</Txt></View>}
              </View>
              {known && <Txt w={700} style={{ fontSize: 12, color: reached ? tone.ink : C.ink3, marginTop: 1 }}>{t(hKey, { n: h })}</Txt>}
              <Meta style={{ fontSize: 12, lineHeight: 16, marginTop: 2 }}>{t(('tat.d' + n) as Key)}</Meta>
            </View>
          </View>
        );
      })}
      <View style={s.foot}>
        <Txt w={700} style={{ fontSize: 13, color: line.fg, flexShrink: 1 }}>{line.text}</Txt>
        {!waiting && tat.breached && <View style={[s.chip, { backgroundColor: C.dimBg }]}><Txt w={800} style={[s.chipText, { color: C.ink2 }]}>{t('tat.breached')}</Txt></View>}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, alignSelf: 'flex-start' },
  chipText: { fontSize: 11, letterSpacing: 0.2 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  card: { marginHorizontal: 16, backgroundColor: '#fff', borderRadius: 20, borderWidth: 1, borderColor: C.line, padding: 16,
    shadowColor: '#2A1A6E', shadowOpacity: 0.05, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 1 },
  step: { flexDirection: 'row', gap: 10 },
  rail: { width: 24, alignItems: 'center' },
  num: { width: 24, height: 24, borderRadius: 12, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center', backgroundColor: '#fff', marginTop: 8 },
  bar: { flex: 1, width: 2, marginVertical: 2, borderRadius: 1 },
  body: { flex: 1, borderRadius: 12, borderWidth: 1, borderColor: 'transparent', paddingHorizontal: 10, paddingVertical: 7, marginBottom: 6 },
  now: { borderRadius: 999, paddingHorizontal: 6, paddingVertical: 1 },
  foot: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginTop: 4, paddingTop: 10, borderTopWidth: 1, borderTopColor: C.line },
});
