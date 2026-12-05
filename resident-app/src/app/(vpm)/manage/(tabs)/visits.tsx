import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { Chips, Label } from '@/components/Chips';
import { useUI } from '@/components/Overlay';
import { TimePicker } from '@/components/TimePicker';
import { Head, kit, Panel, Sheet, TabTop, Tag } from '@/components/vpm/Kit';
import { Btn, FadeIn, Icon, Input, Meta, Txt } from '@/components/ui';
import { useT, type Key } from '@/i18n';
import { ApiError } from '@/lib/api';
import { addDays, clock, dayMonth, todayIst, weekdayOf } from '@/lib/manager';
import { setDay as planDay } from '@/lib/vpm';
import { allVisits, mondayIst, useHub, type HubVisit } from '@/lib/vpmHub';
import { C } from '@/theme';

/** The manager's visits: hours on site this week, the week day by day, each visit's plan, and what residents asked for. */
export default function VpmVisits() {
  const router = useRouter();
  const { t } = useT();
  const { toast } = useUI();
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

  /* ---------- a visit outside the regular slot ---------- */
  const [extra, setExtra] = useState(false);
  const [xSoc, setXSoc] = useState<string | null>(null);
  const [xDay, setXDay] = useState<string | null>(null);
  const [xFrom, setXFrom] = useState('10:00');
  const [xTo, setXTo] = useState('12:00');
  const [xWhy, setXWhy] = useState('');
  const [busy, setBusy] = useState(false);
  const nextTwoWeeks = Array.from({ length: 14 }, (_, i) => addDays(today, i));
  const mins = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
  const xHours = Math.max(0, (mins(xTo) - mins(xFrom)) / 60);
  // over the week's planned hours: said before it is added, not after
  const over = !!xDay && !!me?.week && !!me.band && xDay < addDays(mondayIst(), 7) && me.week.hours + xHours > me.band.max;
  const openExtra = () => {
    setXSoc((me?.societies.length ?? 0) === 1 ? me!.societies[0]!.id : null); setXDay(null); setXFrom('10:00'); setXTo('12:00'); setXWhy(''); setExtra(true);
  };
  const addExtra = async () => {
    if (!xSoc) { toast(t('pmx.ven.socReq'), 'alert-circle'); return; }
    if (!xDay) { toast(t('pmx.x.dayReq'), 'alert-circle'); return; }
    if (mins(xTo) <= mins(xFrom)) { toast(t('pmx.x.hoursReq'), 'alert-circle'); return; }
    if (xWhy.trim().length < 3) { toast(t('pmx.x.whyReq'), 'alert-circle'); return; }
    if (visits.some(v => v.aid === xSoc && v.date === xDay && v.status !== 'Cancelled')) { toast(t('pmx.x.already'), 'alert-circle'); return; }
    setBusy(true);
    try {
      await planDay(xSoc, xDay, { start: xFrom, end: xTo, note: xWhy.trim(), status: 'Planned' });
      setExtra(false);
      toast(t('pmx.x.added'), 'checkmark-circle');
      setDay(xDay);
      setWeek(Math.min(2, Math.max(0, Math.floor((Date.parse(xDay) - Date.parse(mondayIst())) / (7 * 86_400_000)))));
      await reload(true);
    } catch (e) { toast(e instanceof ApiError ? e.message : t('live.failed'), 'alert-circle'); } finally { setBusy(false); }
  };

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

        {!!me?.societies.length && (
          <View style={s.actions}>
            <Pressable onPress={openExtra} accessibilityRole="button" style={({ pressed }) => [s.action, pressed && { opacity: 0.8 }]}>
              <Icon name="add-circle-outline" size={18} color={C.acc} /><Txt w={700} style={{ fontSize: 13.5 }}>{t('pmx.x.add')}</Txt>
            </Pressable>
            <Pressable onPress={() => router.push('/manage/past-visits')} accessibilityRole="button" style={({ pressed }) => [s.action, pressed && { opacity: 0.8 }]}>
              <Icon name="time-outline" size={18} color={C.acc} /><Txt w={700} style={{ fontSize: 13.5 }}>{t('pmx.past.title')}</Txt>
            </Pressable>
          </View>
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
                <Txt w={700} style={{ fontSize: 14 }} numberOfLines={2}>{r.title}</Txt>
                {/* who asked, and their flat, always in full: the flat was cut to "T4–1…" (test report B18) — the society
                    name may wrap to a second line instead */}
                {!!r.resident && <Txt w={700} style={{ fontSize: 12, lineHeight: 17, color: C.ink2 }}>{[r.resident.name, r.resident.unit].filter(Boolean).join(' · ')}</Txt>}
                <Meta numberOfLines={2}>{[r.society, r.extra ? t('mgr.v.outside') : null].filter(Boolean).join(' · ')}</Meta>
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

      <Sheet visible={extra} onClose={() => setExtra(false)} title={t('pmx.x.add')} sub={t('pmx.x.sub')}>
        {(me?.societies.length ?? 0) > 1 && <>
          <Label>{t('pm.log.society')}</Label>
          <Chips items={me!.societies.map(so => [so.id, so.short] as const)} value={xSoc} onChange={setXSoc} />
        </>}
        <Label>{t('pmx.x.day')}</Label>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 7 }}>
          {nextTwoWeeks.map(d => {
            const sel = d === xDay;
            return (
              <Pressable key={d} onPress={() => setXDay(d)} accessibilityRole="radio" accessibilityState={{ selected: sel }} style={[s.xDay, sel && s.xDaySel]}>
                <Txt w={800} style={{ fontSize: 11, color: sel ? '#fff' : C.ink2 }}>{t(('vpm.dy.' + weekdayOf(d)) as Key).toUpperCase()}</Txt>
                <Txt w={800} style={{ fontSize: 15, color: sel ? '#fff' : C.ink }}>{dayMonth(d)}</Txt>
              </Pressable>
            );
          })}
        </ScrollView>
        <Label>{t('pmx.x.from')}</Label>
        <TimePicker value={xFrom} onChange={setXFrom} from="07:00" to="20:00" step={30} />
        <Label>{t('pmx.x.to')}</Label>
        <TimePicker value={xTo} onChange={setXTo} from="07:30" to="21:00" step={30} />
        <Label>{t('pmx.x.why')}</Label>
        <Input value={xWhy} onChangeText={setXWhy} maxLength={300} placeholder={t('pmx.x.whyPh')} accessibilityLabel={t('pmx.x.why')} />
        <Meta style={{ marginTop: 6, fontSize: 12.5 }}>{t('pmx.x.whyHint')}</Meta>
        {over && (
          <View style={s.warn}>
            <Icon name="warning-outline" size={16} color={C.warn} />
            <Txt w={600} style={{ flex: 1, fontSize: 13, color: C.warn }}>{t('pmx.x.over', { n: Math.round((me!.week!.hours + xHours) * 10) / 10, max: me!.band!.max })}</Txt>
          </View>
        )}
        <Btn full icon="calendar" label={busy ? t('pmx.saving') : t('pmx.x.save')} disabled={busy} onPress={() => void addExtra()} style={{ marginHorizontal: 0, marginTop: 16, minHeight: 50 }} />
      </Sheet>
    </View>
  );
}

const s = StyleSheet.create({
  actions: { flexDirection: 'row', gap: 10, marginHorizontal: 16, marginBottom: 10 },
  action: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 44, backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: C.accBorder },
  xDay: { alignItems: 'center', paddingVertical: 8, paddingHorizontal: 12, borderRadius: 12, borderWidth: 1, borderColor: C.line, backgroundColor: '#fff' },
  xDaySel: { backgroundColor: '#5B34D6', borderColor: '#5B34D6' },
  warn: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 12, padding: 10, borderRadius: 12, backgroundColor: C.warnBg },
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
