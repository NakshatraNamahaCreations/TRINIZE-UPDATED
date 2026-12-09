import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { health, kit, TabTop, Tag } from '@/components/vpm/Kit';
import { EmptyState, FadeIn, Icon, Meta, Txt } from '@/components/ui';
import { useT, type Key } from '@/i18n';
import { addDays, clock, dayMonth, todayIst, weekdayOf } from '@/lib/manager';
import { myRatings, type MyRatings } from '@/lib/vpm';
import { allVisits, useHub, type HubVisit } from '@/lib/vpmHub';
import { C } from '@/theme';

/** The societies the manager looks after: how each is doing, and when they are next there. */
export default function VpmSocieties() {
  const router = useRouter();
  const { t } = useT();
  const hub = useHub();
  const { me, loading, reload } = hub;
  const [ratings, setRatings] = useState<MyRatings | null>(null);
  useFocusEffect(useCallback(() => { void reload(); }, [reload]));
  // the stars come on their own: a server without them leaves the figure as a dash, not the page empty
  useEffect(() => { myRatings().then(setRatings).catch(() => setRatings(null)); }, []);

  const list = me?.societies ?? [];
  const visits = allVisits(hub);
  const today = todayIst();
  const nextLine = (aid: string) => {
    const mine = visits.filter(v => v.aid === aid);
    const live = mine.find(v => !!v.checkedInAt && !v.checkedOutAt);
    if (live) return { live: true, text: t('pm.today.onSiteNow') };
    const n: HubVisit | undefined = mine.find(v => v.status === 'Planned' && v.date >= today && !v.checkedOutAt);
    if (!n) return { live: false, text: t('pm.soc.noVisit') };
    const day = n.date === today ? t('vpm.today') : n.date === addDays(today, 1) ? t('pm.tomorrow') : `${t(('vpm.dy.' + weekdayOf(n.date)) as Key)} ${dayMonth(n.date)}`;
    return { live: false, text: t('pm.soc.next', { day, time: clock(n.start) }) };
  };
  const hours = me?.band ? t('pm.soc.sub', { n: list.length }) : '';

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <TabTop title={t('pm.soc.title')} />
      <ScrollView refreshControl={<RefreshControl refreshing={loading} onRefresh={() => reload(true)} tintColor={C.acc} />}>
        {!!hours && <Meta style={{ fontSize: 13.5, paddingHorizontal: 18, marginBottom: 12 }}>{hours}</Meta>}
        {/* the portfolio pages: everyone, every vendor and the figures across all the societies here */}
        {list.length > 0 && (
          <View style={s.manage}>
            {([['people-outline', 'pmx.res.title', '/manage/residents'], ['construct-outline', 'pmx.ven.title', '/manage/vendors'], ['bar-chart-outline', 'pmx.rep.title', '/manage/reports']] as const).map(([ic, label, href]) => (
              <Pressable key={href} onPress={() => router.push(href)} accessibilityRole="button" accessibilityLabel={t(label)}
                style={({ pressed }) => [s.manageBtn, pressed && { opacity: 0.8 }]}>
                <Icon name={ic} size={18} color={C.acc} />
                <Txt w={700} style={{ fontSize: 13, color: C.ink }} numberOfLines={1}>{t(label)}</Txt>
              </Pressable>
            ))}
          </View>
        )}
        {me && !list.length && <EmptyState icon="business-outline" title={t('mgr.none')} body={t('mgr.noneB')} />}
        {list.map((so, i) => {
          const h = health(so);
          const next = nextLine(so.id);
          const r = ratings?.societies.find(x => x.id === so.id)?.all;
          return (
            <FadeIn key={so.id} delay={Math.min(i, 6) * 50}>
              <Pressable onPress={() => router.push({ pathname: '/manage/[aid]/dashboard', params: { aid: so.id, name: so.short } })} accessibilityRole="button"
                accessibilityLabel={`${so.name}. ${t(h.key)}. ${t('pm.soc.openN', { n: so.open })}. ${t('pm.soc.lateN', { n: so.overdue })}. ${next.text}`}
                style={({ pressed }) => [s.card, pressed && { opacity: 0.88, transform: [{ scale: 0.99 }] }]}>
                <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
                  <View style={{ flex: 1 }}>
                    <Txt w={800} style={{ fontSize: 17 }} numberOfLines={1}>{so.name}</Txt>
                    <Meta style={{ fontSize: 13.5, marginTop: 2 }} numberOfLines={2}>{so.city} · {so.homes ? t('pm.soc.homes', { n: so.homes }) : t('pm.soc.noHomes')}</Meta>
                  </View>
                  <Tag icon={h.icon} label={t(h.key)} fg={h.fg} bg={h.bg} />
                </View>
                <View style={s.nums}>
                  <Num n={String(so.open)} label={t('pm.soc.open')} />
                  <Num n={String(so.overdue)} label={t('pm.soc.late')} fg={so.overdue ? C.bad : undefined} />
                  <Num n={r?.count ? String(r.avg) : '—'} label={t('pm.soc.rating')} />
                </View>
                <View style={s.next}>
                  <Icon name={next.live ? 'location' : 'calendar-outline'} size={16} color={next.live ? C.good : C.ink2} />
                  <Txt w={600} style={{ fontSize: 13.5, color: next.live ? C.good : C.ink2, flex: 1 }} numberOfLines={1}>{next.text}</Txt>
                  {!!so.unread && <Tag icon="chatbubble-outline" label={String(so.unread)} fg={C.acc} bg={C.accBg} />}
                  {!!so.posts && <Tag icon="chatbox-ellipses-outline" label={String(so.posts)} fg="#9A6700" bg="#FDF3DC" />}
                  {!!so.visitRequests && <Tag icon="hand-left-outline" label={String(so.visitRequests)} fg="#9A6700" bg="#FDF3DC" />}
                </View>
              </Pressable>
            </FadeIn>
          );
        })}
        <View style={kit.end} />
      </ScrollView>
    </View>
  );
}

function Num({ n, label, fg }: { n: string; label: string; fg?: string }) {
  return (
    <View style={{ flex: 1 }}>
      <Txt w={800} style={{ fontSize: 20, color: fg ?? C.ink }}>{n}</Txt>
      <Txt w={600} style={{ fontSize: 12.5, color: C.ink2 }}>{label}</Txt>
    </View>
  );
}

const s = StyleSheet.create({
  card: { marginHorizontal: 16, marginBottom: 12, backgroundColor: '#fff', borderRadius: 22, borderWidth: 1, borderColor: C.line, padding: 16,
    shadowColor: '#2A1A6E', shadowOpacity: 0.05, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 1 },
  nums: { flexDirection: 'row', marginTop: 14, paddingTop: 12, borderTopWidth: 1, borderTopColor: C.line },
  next: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 12, paddingTop: 12, borderTopWidth: 1, borderTopColor: C.line },
  manage: { flexDirection: 'row', gap: 8, paddingHorizontal: 16, marginBottom: 14 },
  manageBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 44, paddingHorizontal: 8,
    backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: C.accBorder },
});
