import { useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { PageTop, Tag } from '@/components/vpm/Kit';
import { EmptyState, FadeIn, Icon, Meta, Txt, type IconName } from '@/components/ui';
import { useT, type Key } from '@/i18n';
import { ApiError } from '@/lib/api';
import { addDays, clock, dayMonth, todayIst, weekdayOf } from '@/lib/manager';
import { useFocusEffect } from '@/lib/refresh';
import { siteBoard, vpmMe, type SiteDay } from '@/lib/vpm';
import { C } from '@/theme';

type Past = SiteDay & { aid: string; society: string; societyName: string };
const WEEKS = 8;
/** '2 h 10 min' */
const between = (a: string, b: string) => { const m = Math.max(0, Math.round((Date.parse(b) - Date.parse(a)) / 60000)); return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`; };

/** The visits of the last eight weeks across the manager's societies: how long they were on site, and whether residents got the report. */
export default function VpmPastVisits() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { t } = useT();
  const [list, setList] = useState<Past[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const today = todayIst(), from = addDays(today, -WEEKS * 7);
      const me = await vpmMe();
      const parts = await Promise.all(me.societies.map(async so => (await siteBoard(so.id, from, WEEKS * 7)).days
        // what happened: checked in to, marked done or cancelled — not a regular slot nothing was stored for
        .filter(d => d.date < today && (!!d.id || !!d.checkedInAt))
        .map(d => ({ ...d, aid: so.id, society: so.short, societyName: so.name }))));
      setList(parts.flat().sort((a, b) => b.date.localeCompare(a.date) || a.societyName.localeCompare(b.societyName)));
      setErr('');
    } catch (e) { setErr(e instanceof ApiError ? e.message : t('live.failed')); } finally { setLoading(false); }
  }, [t]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  const back = () => (router.canGoBack() ? router.back() : router.navigate('/manage/visits'));

  const state = (d: Past): { label: string; icon: IconName; fg: string; bg: string } => {
    if (d.status === 'Cancelled') return { label: t('vpm.cancelled'), icon: 'close-circle-outline', fg: C.bad, bg: C.badBg };
    if (d.checkedOutAt && d.reportPublishedAt === null) return { label: t('pmx.past.draft'), icon: 'time-outline', fg: C.warn, bg: C.warnBg };
    if (d.checkedOutAt) return { label: t('pmx.past.sent'), icon: 'checkmark', fg: C.good, bg: C.goodBg };
    if (d.checkedInAt) return { label: t('pmx.past.open'), icon: 'alert-circle-outline', fg: C.bad, bg: C.badBg };
    if (d.status === 'Done') return { label: t('pmx.past.noReport'), icon: 'remove-circle-outline', fg: C.ink2, bg: C.dimBg };
    return { label: t('pmx.past.missed'), icon: 'alert-circle-outline', fg: C.warn, bg: C.warnBg };
  };

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <PageTop title={t('pmx.past.title')} onBack={back} />
      <ScrollView contentContainerStyle={{ paddingBottom: 24 + insets.bottom }} refreshControl={<RefreshControl refreshing={loading} onRefresh={load} tintColor={C.acc} />}>
        <Meta style={{ fontSize: 13.5, paddingHorizontal: 18, marginBottom: 12 }}>{t('pmx.past.sub', { n: WEEKS })}</Meta>
        {!!err && !list && <EmptyState icon="cloud-offline-outline" title={err} action={t('pmx.retry')} onAction={() => void load()} />}
        {list && !list.length && <EmptyState icon="calendar-outline" title={t('pmx.past.none')} />}
        {(list ?? []).map((d, i) => {
          const st = state(d);
          return (
            <FadeIn key={d.aid + d.date} delay={Math.min(i, 8) * 30}>
              <Pressable onPress={() => router.push({ pathname: '/manage/[aid]/visit/[date]', params: { aid: d.aid, date: d.date, name: d.societyName } })} accessibilityRole="button"
                style={({ pressed }) => [s.row, pressed && { opacity: 0.85 }]}>
                <View style={s.date}>
                  <Txt w={800} style={{ fontSize: 11, color: C.ink2 }}>{t(('vpm.dy.' + weekdayOf(d.date)) as Key).toUpperCase()}</Txt>
                  <Txt w={800} style={{ fontSize: 14 }}>{dayMonth(d.date)}</Txt>
                </View>
                <View style={{ flex: 1 }}>
                  <Txt w={800} style={{ fontSize: 14.5 }} numberOfLines={1}>{d.societyName}</Txt>
                  <Meta style={{ marginTop: 2 }} numberOfLines={1}>
                    {d.checkedInAt && d.checkedOutAt ? t('pmx.past.onSite', { dur: between(d.checkedInAt, d.checkedOutAt) }) : t('pm.fromTo', { from: clock(d.start), to: clock(d.end) })}
                    {' · '}{t('pm.items', { n: d.items.length })}
                  </Meta>
                  <View style={{ marginTop: 6 }}><Tag icon={st.icon} label={st.label} fg={st.fg} bg={st.bg} /></View>
                </View>
                <Icon name="chevron-forward" size={17} color={C.ink3} />
              </Pressable>
            </FadeIn>
          );
        })}
      </ScrollView>
    </View>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, marginHorizontal: 16, marginBottom: 10, backgroundColor: '#fff', borderRadius: 18, borderWidth: 1, borderColor: C.line, padding: 12 },
  date: { width: 58, alignItems: 'center', paddingVertical: 6, borderRadius: 12, backgroundColor: C.bg },
});
