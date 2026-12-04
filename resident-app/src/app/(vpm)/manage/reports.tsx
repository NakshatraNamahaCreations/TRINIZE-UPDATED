import { useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, Share, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useUI } from '@/components/Overlay';
import { Head, health, PageTop, Panel, Tag } from '@/components/vpm/Kit';
import { Btn, EmptyState, FadeIn, Icon, Meta, Txt, type IconName } from '@/components/ui';
import { useT } from '@/i18n';
import { ApiError } from '@/lib/api';
import { useFocusEffect } from '@/lib/refresh';
import type { Society } from '@/lib/vpm';
import { byCategory, figures, loadPortfolio, one, requestsCsv, weekly, type PRow } from '@/lib/vpmPortfolio';
import { C } from '@/theme';

const RAISED = '#7C55F7', FIXED = '#12A36B';
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dm = (t: number) => { const d = new Date(t); return `${d.getDate()} ${MON[d.getMonth()]}`; };

/** How the manager's societies are doing over the last 30 days, all of them together and side by side. */
export default function VpmReports() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { t, tx } = useT();
  const { toast } = useUI();
  const [data, setData] = useState<{ societies: Society[]; rows: PRow[]; at: number } | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try { const p = await loadPortfolio(); setData({ ...p, at: Date.now() }); setErr(''); }
    catch (e) { setErr(e instanceof ApiError ? e.message : t('live.failed')); }
    finally { setLoading(false); }
  }, [t]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  const back = () => (router.canGoBack() ? router.back() : router.navigate('/manage'));

  const now = data?.at ?? 0;
  const rows = data?.rows ?? [];
  const all = figures(rows, now);
  const atRisk = (data?.societies ?? []).filter(so => health(so).rank === 0).length;
  const weeks = weekly(rows, now);
  const top = Math.max(1, ...weeks.flatMap(w => [w.raised, w.resolved]));
  const cats = byCategory(rows, now).slice(0, 7);
  const catTop = Math.max(1, ...cats.map(c => c[1]));
  // worst first: most past target, then the lowest stars
  const socs = (data?.societies ?? []).map(so => ({ so, f: figures(rows.filter(r => r.aid === so.id), now), h: health(so) }))
    .sort((a, b) => b.f.late - a.f.late || a.h.rank - b.h.rank || (a.f.rating ?? 5) - (b.f.rating ?? 5));

  const exportCsv = async () => {
    if (!data) return;
    const { csv, count } = requestsCsv(data.rows, now);
    if (!count) { toast(t('pmx.rep.csvNone'), 'information-circle'); return; }
    await Share.share({ title: t('pmx.rep.csvTitle'), message: csv }).catch(() => {});
  };

  const kpis: { label: string; value: string; sub: string; icon: IconName; fg: string; bg: string }[] = [
    { label: t('pmx.rep.resolved'), value: String(all.resolved), sub: t('pmx.rep.last30'), icon: 'checkmark-done', fg: C.good, bg: C.goodBg },
    { label: t('pmx.rep.open'), value: String(all.open), sub: t('pmx.rep.pastN', { n: all.late }), icon: 'mail-unread-outline', fg: all.late ? C.warn : C.acc, bg: all.late ? C.warnBg : C.accBg },
    { label: t('pmx.rep.avgFix'), value: all.avgDays === null ? '—' : t('pmx.rep.days', { n: Math.round(all.avgDays * 10) / 10 }), sub: t('pmx.rep.last30'), icon: 'timer-outline', fg: '#3B6EF0', bg: '#E3ECFE' },
    { label: t('pmx.rep.rating'), value: all.rating === null ? '—' : `${one(all.rating)} / 5`, sub: t('pmx.rep.ratingsN', { n: all.ratings }), icon: 'star', fg: '#B54708', bg: C.warnBg },
    { label: t('pmx.rep.societies'), value: String(data?.societies.length ?? 0), sub: t('pmx.rep.atRiskN', { n: atRisk }), icon: 'business-outline', fg: atRisk ? C.bad : C.ink2, bg: atRisk ? C.badBg : C.dimBg },
  ];

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <PageTop title={t('pmx.rep.title')} onBack={back} />
      <ScrollView contentContainerStyle={{ paddingBottom: 24 + insets.bottom }} refreshControl={<RefreshControl refreshing={loading} onRefresh={load} tintColor={C.acc} />}>
        <Meta style={{ fontSize: 13.5, paddingHorizontal: 18, marginBottom: 12 }}>{t('pmx.rep.sub')}</Meta>
        {!!err && !data && <EmptyState icon="cloud-offline-outline" title={err} action={t('pmx.retry')} onAction={() => void load()} />}
        {data && !data.societies.length && <EmptyState icon="business-outline" title={t('mgr.none')} body={t('mgr.noneB')} />}

        {data && data.societies.length > 0 && <>
          <View style={s.grid}>
            {kpis.map((k, i) => (
              <FadeIn key={k.label} delay={i * 40} style={s.kpiWrap}>
                <View style={s.kpi} accessible accessibilityLabel={`${k.label}: ${k.value}. ${k.sub}`}>
                  <View style={[s.kpiIc, { backgroundColor: k.bg }]}><Icon name={k.icon} size={16} color={k.fg} /></View>
                  <Txt w={800} style={{ fontSize: 22, marginTop: 8 }}>{k.value}</Txt>
                  <Txt w={700} style={{ fontSize: 12.5 }} numberOfLines={1}>{k.label}</Txt>
                  <Meta style={{ fontSize: 11.5 }} numberOfLines={1}>{k.sub}</Meta>
                </View>
              </FadeIn>
            ))}
          </View>

          <Btn variant="ghost" icon="download-outline" label={t('pmx.rep.csv')} onPress={() => void exportCsv()} style={{ marginHorizontal: 16, marginBottom: 4, minHeight: 46, borderRadius: 14 }} />

          <Head title={t('pmx.rep.trend')} />
          <Panel>
            <Meta style={{ marginBottom: 10 }}>{t('pmx.rep.perWeek')}</Meta>
            <View style={s.chart} accessible accessibilityLabel={weeks.map(w => `${dm(w.to)}: ${t('pmx.rep.raisedN', { n: w.raised })}, ${t('pmx.rep.resolvedN', { n: w.resolved })}`).join('. ')}>
              {weeks.map(w => (
                <View key={w.to} style={s.week}>
                  <View style={s.bars}>
                    <View style={[s.bar, { height: Math.max(2, (w.raised / top) * 96), backgroundColor: RAISED }]} />
                    <View style={[s.bar, { height: Math.max(2, (w.resolved / top) * 96), backgroundColor: FIXED }]} />
                  </View>
                  <Meta style={{ fontSize: 9.5, marginTop: 4 }} numberOfLines={1}>{dm(w.to)}</Meta>
                </View>
              ))}
            </View>
            <View style={s.legend}>
              <View style={s.legendI}><View style={[s.dot, { backgroundColor: RAISED }]} /><Meta>{t('pmx.rep.raised')}</Meta></View>
              <View style={s.legendI}><View style={[s.dot, { backgroundColor: FIXED }]} /><Meta>{t('pmx.rep.resolvedL')}</Meta></View>
            </View>
          </Panel>

          <Head title={t('pmx.rep.byCat')} />
          <Panel>
            <Meta style={{ marginBottom: 8 }}>{t('pmx.rep.raised30')}</Meta>
            {!cats.length && <Meta>{t('pmx.rep.noneRaised')}</Meta>}
            {cats.map(([c, n]) => (
              <View key={c} style={s.catRow}>
                <Txt w={600} style={{ width: 118, fontSize: 12.5 }} numberOfLines={1}>{tx('cat', c)}</Txt>
                <View style={s.track}><View style={[s.fill, { width: `${(n / catTop) * 100}%` }]} /></View>
                <Txt w={800} style={{ width: 28, textAlign: 'right', fontSize: 12.5 }}>{n}</Txt>
              </View>
            ))}
          </Panel>

          <Head title={t('pmx.rep.compare')} />
          <Meta style={{ paddingHorizontal: 18, marginTop: -6, marginBottom: 10 }}>{t('pmx.rep.worstFirst')}</Meta>
          {socs.map(({ so, f, h }, i) => (
            <FadeIn key={so.id} delay={Math.min(i, 6) * 40}>
              <Pressable onPress={() => router.push({ pathname: '/manage/[aid]/dashboard', params: { aid: so.id, name: so.short } })} accessibilityRole="button"
                accessibilityLabel={`${so.name}. ${t(h.key)}. ${t('pmx.rep.open')} ${f.open}. ${t('pmx.rep.pastTarget')} ${f.late}.`}
                style={({ pressed }) => [s.soc, pressed && { opacity: 0.88 }]}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <View style={{ flex: 1 }}>
                    <Txt w={800} style={{ fontSize: 15.5 }} numberOfLines={1}>{so.name}</Txt>
                    <Meta numberOfLines={1}>{so.city}</Meta>
                  </View>
                  <Tag icon={h.icon} label={t(h.key)} fg={h.fg} bg={h.bg} />
                </View>
                <View style={s.nums}>
                  <Num n={String(f.open)} label={t('pmx.rep.open')} />
                  <Num n={String(f.late)} label={t('pmx.rep.pastTarget')} fg={f.late ? C.bad : undefined} />
                  <Num n={String(f.resolved)} label={t('pmx.rep.resolved30')} />
                  <Num n={one(f.avgDays)} label={t('pmx.rep.daysFix')} />
                  <Num n={one(f.rating)} label={t('pmx.rep.ratingS')} />
                </View>
              </Pressable>
            </FadeIn>
          ))}
          <Meta style={{ fontSize: 11.5, paddingHorizontal: 18, marginTop: 4 }}>{t('pmx.rep.how')}</Meta>
        </>}
      </ScrollView>
    </View>
  );
}

function Num({ n, label, fg }: { n: string; label: string; fg?: string }) {
  return (
    <View style={{ flex: 1 }}>
      <Txt w={800} style={{ fontSize: 16, color: fg ?? C.ink }}>{n}</Txt>
      <Txt w={600} style={{ fontSize: 10.5, color: C.ink2 }} numberOfLines={2}>{label}</Txt>
    </View>
  );
}

const s = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: 11, marginBottom: 8 },
  kpiWrap: { width: '50%', padding: 5 },
  kpi: { backgroundColor: '#fff', borderRadius: 18, borderWidth: 1, borderColor: C.line, padding: 14 },
  kpiIc: { width: 30, height: 30, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  chart: { flexDirection: 'row', alignItems: 'flex-end', height: 118 },
  week: { flex: 1, alignItems: 'center' },
  bars: { flexDirection: 'row', alignItems: 'flex-end', gap: 3, height: 96 },
  bar: { width: 9, borderTopLeftRadius: 3, borderTopRightRadius: 3 },
  legend: { flexDirection: 'row', gap: 16, marginTop: 10 },
  legendI: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  catRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 5 },
  track: { flex: 1, height: 8, borderRadius: 4, backgroundColor: C.dimBg, overflow: 'hidden' },
  fill: { height: 8, borderRadius: 4, backgroundColor: RAISED },
  soc: { marginHorizontal: 16, marginBottom: 10, backgroundColor: '#fff', borderRadius: 20, borderWidth: 1, borderColor: C.line, padding: 14 },
  nums: { flexDirection: 'row', gap: 6, marginTop: 12, paddingTop: 10, borderTopWidth: 1, borderTopColor: C.line },
});
