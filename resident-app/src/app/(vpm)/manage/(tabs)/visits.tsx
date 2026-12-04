import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { Head, kit, Panel, TabTop, Tag } from '@/components/vpm/Kit';
import { FadeIn, Icon, Meta, Txt } from '@/components/ui';
import { useT, type Key } from '@/i18n';
import { addDays, clock, dayMonth, todayIst, weekdayOf } from '@/lib/manager';
import { allVisits, mondayIst, useHub, type HubVisit } from '@/lib/vpmHub';
import { C } from '@/theme';

/** The manager's visits: hours on site this week, the week day by day, each visit's plan, and what residents asked for. */
export default function VpmVisits() {
  const router = useRouter();
  const { t } = useT();
  const hub = useHub();
  const { me, boards, loading, reload } = hub;
  useFocusEffect(useCallback(() => { void reload(); }, [reload]));
  const today = todayIst();
  const [day, setDay] = useState(today);
  // the boards hold this week and the next two
  const [week, setWeek] = useState(0);
  const monday = addDays(mondayIst(), week * 7);
  const days = Array.from({ length: 7 }, (_, i) => addDays(monday, i));

  const visits = allVisits(hub);
  const thisWeek = visits.filter(v => v.date >= mondayIst() && v.date < addDays(mondayIst(), 7) && v.status !== 'Cancelled');
  const doneWeek = thisWeek.filter(v => !!v.checkedOutAt || v.status === 'Done').length;
  const on = visits.filter(v => v.date === day);
  const asked = (me?.societies ?? []).flatMap(so => (boards[so.id]?.requests ?? []).map(r => ({ ...r, aid: so.id, society: so.short })));
  const pct = me?.week && me.band ? Math.min(1, me.week.hours / me.band.max) : 0;
  const open = (v: HubVisit) => router.push({ pathname: '/manage/[aid]/visit/[date]', params: { aid: v.aid, date: v.date } });
  const dayTitle = (d: string) => (d === today ? t('vpm.today') : d === addDays(today, 1) ? t('pm.tomorrow') : t(('vpm.day.' + weekdayOf(d)) as Key));

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <TabTop title={t('pm.tab.visits')} />
      <ScrollView refreshControl={<RefreshControl refreshing={loading} onRefresh={() => reload(true)} tintColor={C.acc} />}>
        {me?.week && me.band && (
          <FadeIn>
            <Panel>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Icon name="location-outline" size={16} color={C.ink2} />
                <Txt w={800} style={{ fontSize: 12, letterSpacing: 0.8, color: C.ink2 }}>{t('pm.v.weekKicker').toUpperCase()}</Txt>
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 6, marginTop: 6 }}>
                <Txt w={800} style={{ fontSize: 30 }}>{me.week.hours}</Txt>
                <Txt w={700} style={{ fontSize: 15, color: C.ink2 }}>{t('pm.v.ofHours', { n: me.band.max })}</Txt>
              </View>
              <View style={s.track}><View style={[s.fill, { width: `${Math.max(3, pct * 100)}%` }, me.week.hours > me.band.max && { backgroundColor: '#D97706' }]} /></View>
              <Meta style={{ fontSize: 13, marginTop: 8 }}>{t('pm.v.weekLine', { done: doneWeek, all: thisWeek.length, min: me.band.min, max: me.band.max })}</Meta>
            </Panel>
          </FadeIn>
        )}

        {/* the week, a day at a time: a dot under each day with a visit */}
        <View style={s.weekNav}>
          <Pressable onPress={() => setWeek(w => Math.max(0, w - 1))} disabled={week === 0} hitSlop={10} accessibilityRole="button" accessibilityLabel={t('pm.v.prevWeek')} style={{ opacity: week === 0 ? 0.3 : 1 }}>
            <Icon name="chevron-back" size={20} color={C.ink2} />
          </Pressable>
          <Txt w={700} style={{ flex: 1, textAlign: 'center', fontSize: 13.5, color: C.ink2 }}>{dayMonth(days[0]!)} – {dayMonth(days[6]!)}</Txt>
          <Pressable onPress={() => setWeek(w => Math.min(2, w + 1))} disabled={week === 2} hitSlop={10} accessibilityRole="button" accessibilityLabel={t('pm.v.nextWeek')} style={{ opacity: week === 2 ? 0.3 : 1 }}>
            <Icon name="chevron-forward" size={20} color={C.ink2} />
          </Pressable>
        </View>
        <View style={s.strip}>
          {days.map(d => {
            const sel = d === day, has = visits.some(v => v.date === d && v.status !== 'Cancelled');
            return (
              <Pressable key={d} onPress={() => setDay(d)} accessibilityRole="button" accessibilityState={{ selected: sel }}
                accessibilityLabel={`${t(('vpm.day.' + weekdayOf(d)) as Key)} ${dayMonth(d)}${has ? ', ' + t('pm.v.hasVisit') : ''}`}
                style={[s.dayBox, has && s.dayHas, sel && s.daySel]}>
                <Txt w={800} style={{ fontSize: 11, color: sel ? 'rgba(255,255,255,.85)' : C.ink2 }}>{t(('vpm.dy.' + weekdayOf(d)) as Key).toUpperCase()}</Txt>
                <Txt w={800} style={{ fontSize: 18, color: sel ? '#fff' : C.ink, marginTop: 2 }}>{Number(d.slice(8))}</Txt>
                <View style={[s.dot, { backgroundColor: has ? (sel ? '#fff' : C.acc) : 'transparent' }]} />
              </Pressable>
            );
          })}
        </View>

        <Head title={dayTitle(day)} right={`${t(('vpm.dy.' + weekdayOf(day)) as Key)} ${dayMonth(day)}`} />
        {!on.length && <Panel><Meta style={{ fontSize: 13.5 }}>{t('pm.v.noneOnDay')}</Meta></Panel>}
        {on.map((v, i) => {
          const live = !!v.checkedInAt && !v.checkedOutAt;
          const tag = v.status === 'Cancelled' ? { label: t('vpm.cancelled'), fg: C.bad, bg: C.badBg, icon: 'close-circle-outline' as const }
            : v.checkedOutAt || v.status === 'Done' ? { label: t('vpm.done'), fg: C.good, bg: C.goodBg, icon: 'checkmark-circle-outline' as const }
            : live ? { label: t('pm.today.onSiteNow'), fg: C.acc, bg: C.accBg, icon: 'location-outline' as const }
            : { label: t('pm.planned'), fg: C.ink2, bg: C.dimBg, icon: 'calendar-outline' as const };
          return (
            <FadeIn key={v.aid} delay={i * 50}>
              <Pressable onPress={() => open(v)} accessibilityRole="button" style={({ pressed }) => [s.visit, live && s.visitLive, pressed && { opacity: 0.88 }]}>
                <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
                  <View style={{ flex: 1 }}>
                    <Txt w={800} style={{ fontSize: 16.5 }} numberOfLines={1}>{v.societyName}</Txt>
                    <Meta style={{ fontSize: 13.5, marginTop: 2 }}>{dayTitle(v.date)}, {t('pm.fromTo', { from: clock(v.start), to: clock(v.end) })}</Meta>
                  </View>
                  <Tag icon={tag.icon} label={tag.label} fg={tag.fg} bg={tag.bg} />
                </View>
                {!v.items.length && <Meta style={{ marginTop: 10, fontSize: 13 }}>{t('pm.v.emptyPlan')}</Meta>}
                {v.items.slice(0, 3).map(it => (
                  <View key={it.id} style={s.bullet}>
                    <View style={[s.bDot, { backgroundColor: it.status === 'Follow-up' ? '#B45309' : C.accBorder }]} />
                    <Txt style={{ fontSize: 14, color: it.status === 'Done' ? C.ink3 : C.ink, textDecorationLine: it.status === 'Done' ? 'line-through' : 'none', flex: 1 }} numberOfLines={1}>
                      {it.title}{it.status === 'Follow-up' ? <Txt w={700} style={{ color: '#B45309' }}> · {t('pm.v.followUp').toLowerCase()}</Txt> : null}
                    </Txt>
                  </View>
                ))}
                {v.items.length > 3 && <Meta style={{ marginTop: 8, fontSize: 13 }}>{t('pm.andMore', { n: v.items.length - 3 })}</Meta>}
              </Pressable>
            </FadeIn>
          );
        })}

        {asked.length > 0 && <>
          <Head title={t('pm.v.asked')} count={asked.length} />
          {asked.slice(0, 6).map(r => (
            <Pressable key={r.id} onPress={() => router.push({ pathname: '/manage/[aid]/visits', params: { aid: r.aid, name: r.society } })} accessibilityRole="button"
              style={({ pressed }) => [s.ask, pressed && { opacity: 0.85 }]}>
              <View style={s.askIc}><Icon name="hand-left-outline" size={18} color="#9A6700" /></View>
              <View style={{ flex: 1 }}>
                <Txt w={700} style={{ fontSize: 14 }} numberOfLines={1}>{r.title}</Txt>
                <Meta numberOfLines={1}>{[r.society, r.resident?.name, r.resident?.unit, r.extra ? t('mgr.v.outside') : null].filter(Boolean).join(' · ')}</Meta>
              </View>
              <Txt w={700} style={{ fontSize: 13, color: C.acc }}>{t('pm.v.answer')}</Txt>
            </Pressable>
          ))}
        </>}

        {/* each society's regular slot, and the full planner behind it */}
        {(me?.societies.length ?? 0) > 0 && <>
          <Head title={t('pm.v.slots')} />
          <Panel style={{ paddingVertical: 4 }}>
            {me!.societies.map((so, i) => {
              const p = boards[so.id]?.plan;
              return (
                <Pressable key={so.id} onPress={() => router.push({ pathname: '/manage/[aid]/visits', params: { aid: so.id, name: so.short } })} accessibilityRole="button"
                  style={({ pressed }) => [s.slot, i > 0 && s.slotLine, pressed && { opacity: 0.7 }]}>
                  <View style={{ flex: 1 }}>
                    <Txt w={700} style={{ fontSize: 14 }} numberOfLines={1}>{so.name}</Txt>
                    <Meta>{p ? t('pm.v.slot', { day: t(('vpm.day.' + p.weekday) as Key), from: clock(p.start), to: clock(p.end) }) : t('mgr.v.planNone')}</Meta>
                  </View>
                  <Icon name="chevron-forward" size={17} color={C.ink3} />
                </Pressable>
              );
            })}
          </Panel>
        </>}
        <View style={kit.end} />
      </ScrollView>
    </View>
  );
}

const s = StyleSheet.create({
  track: { height: 8, borderRadius: 4, backgroundColor: C.dimBg, overflow: 'hidden', marginTop: 10 },
  fill: { height: 8, borderRadius: 4, backgroundColor: '#5B34D6' },
  weekNav: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 22, marginTop: 4 },
  strip: { flexDirection: 'row', gap: 6, paddingHorizontal: 16, marginTop: 8 },
  dayBox: { flex: 1, alignItems: 'center', paddingVertical: 8, borderRadius: 14, backgroundColor: '#fff', borderWidth: 1, borderColor: C.line },
  dayHas: { backgroundColor: '#F4F0FF', borderColor: C.accBorder },
  daySel: { backgroundColor: '#5B34D6', borderColor: '#5B34D6' },
  dot: { width: 6, height: 6, borderRadius: 3, marginTop: 4 },
  visit: { marginHorizontal: 16, marginBottom: 12, backgroundColor: '#fff', borderRadius: 22, borderWidth: 1, borderColor: C.line, padding: 16 },
  visitLive: { borderColor: C.accBorder, backgroundColor: '#FBF9FF' },
  bullet: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 9 },
  bDot: { width: 7, height: 7, borderRadius: 4 },
  ask: { flexDirection: 'row', alignItems: 'center', gap: 12, marginHorizontal: 16, marginBottom: 10, backgroundColor: '#fff', borderRadius: 18, borderWidth: 1, borderColor: C.line, padding: 12 },
  askIc: { width: 38, height: 38, borderRadius: 12, backgroundColor: '#FDF3DC', alignItems: 'center', justifyContent: 'center' },
  slot: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12 },
  slotLine: { borderTopWidth: 1, borderTopColor: C.line },
});
