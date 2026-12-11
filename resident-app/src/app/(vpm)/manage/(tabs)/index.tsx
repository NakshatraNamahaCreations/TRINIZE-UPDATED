import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback } from 'react';
import { Linking, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { useUI } from '@/components/Overlay';
import { ago, Avatar, Check, clockOf, Head, kit, Panel, ReqCard, slaLine, TabTop } from '@/components/vpm/Kit';
import { SosAlerts } from '@/components/vpm/SosAlerts';
import { sortTasks, TaskMeta } from '@/components/vpm/Tasks';
import { FadeIn, Icon, Meta, Txt, type IconName } from '@/components/ui';
import { useT, type Key } from '@/i18n';
import { ApiError } from '@/lib/api';
import { greeting } from '@/lib/greeting';
import { addDays, clock, dayMonth, todayIst, weekdayOf } from '@/lib/manager';
import { setNote, when } from '@/lib/vpm';
import { allVisits, progressOf, useHub, waitingReply, type HubVisit } from '@/lib/vpmHub';
import { C } from '@/theme';

/** The property manager's day: where they are now, what is late, what is waiting, the day's visits and their tasks. */
export default function VpmToday() {
  const router = useRouter();
  const { t, tx } = useT();
  const { toast } = useUI();
  const hub = useHub();
  const { me, convos, tasks, loading, reload, setTasks } = hub;
  useFocusEffect(useCallback(() => { void reload(); }, [reload]));

  const today = todayIst();
  const visits = allVisits(hub);
  const live = visits.find(v => !!v.checkedInAt && !v.checkedOutAt);
  const todays = visits.filter(v => v.date === today);
  const startToday = todays.find(v => v.status === 'Planned' && !v.checkedInAt);
  // every visit tomorrow, not just the first: two societies planned for the same morning were shown as one (test report B11)
  const tomorrows = visits.filter(v => v.date === addDays(today, 1) && v.status === 'Planned');
  // two visits that overlap — one manager can't be in two societies at once: said plainly, so one of them is moved
  const clash = visits.filter(v => v.date >= today && v.status === 'Planned').flatMap((a, i, list) =>
    list.slice(i + 1).filter(b => b.date === a.date && b.aid !== a.aid && a.start < b.end && b.start < a.end).map(b => [a, b] as const))[0];
  const next = visits.find(v => v.date > today && v.status === 'Planned');
  const societies = me?.societies ?? [];
  const late = societies.reduce((n, so) => n + so.overdue, 0);
  const waiting = convos.filter(waitingReply).length;
  const first = (me?.user.name ?? '').split(' ')[0] ?? '';
  const openVisit = (v: HubVisit) => router.push({ pathname: '/manage/[aid]/visit/[date]', params: { aid: v.aid, date: v.date } });
  const goTab = (path: '/manage/requests' | '/manage/messages' | '/manage/visits', params?: Record<string, string>) => router.navigate(params ? { pathname: path, params } : path);

  /* everything else that needs the manager, besides requests: residents waiting for an answer, visit reports
     residents haven't had yet, and residents' asks for the on-site visit */
  const waitingList = convos.filter(waitingReply).sort((a, b) => Date.parse(a.lastMessageAt) - Date.parse(b.lastMessageAt));
  const unsent = visits.filter(v => !!v.checkedOutAt && v.reportPublishedAt === null);
  const asks = societies.map(so => ({ so, n: hub.boards[so.id]?.requests.length ?? 0 })).filter(x => x.n > 0);
  // residents' new discussion posts, waiting for the manager's approval before neighbours see them
  const posts = societies.filter(so => (so.posts ?? 0) > 0);
  const nothing = !!me && !me.attention.length && !waitingList.length && !unsent.length && !asks.length && !posts.length;

  // what is overdue or due today comes first, then what is coming up
  const open = sortTasks(tasks.filter(n => !n.done), todayIst());
  const toggle = async (id: string, aid: string, done: boolean) => {
    setTasks(l => l.map(n => (n.id === id ? { ...n, done } : n)));
    try { await setNote(aid, id, done); } catch (e) {
      setTasks(l => l.map(n => (n.id === id ? { ...n, done: !done } : n)));
      toast(e instanceof ApiError ? e.message : t('live.failed'), 'alert-circle');
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <TabTop title={t('pm.tab.today')} />
      <ScrollView refreshControl={<RefreshControl refreshing={loading} onRefresh={() => reload(true)} tintColor={C.acc} />}>
        <View style={{ paddingHorizontal: 18, marginTop: 4 }}>
          <Txt w={800} style={{ fontSize: 26, letterSpacing: -0.4 }}>{first ? t(greeting(), { name: first }) : t('mgr.title')}</Txt>
          <Meta style={{ fontSize: 14, marginTop: 2 }}>{t(('vpm.day.' + weekdayOf(today)) as Key)} {dayMonth(today)}</Meta>
        </View>

        {/* an SOS from a resident or guard that isn't closed: above everything else, not only in the notifications */}
        <SosAlerts societies={societies} />

        {/* where the manager is: on site now, a visit to start today, or the next one */}
        <FadeIn delay={40}>
          {live ? (
            <Hero kicker={t('pm.today.onSite')} dot title={live.societyName}
              line={t('pm.today.onSiteLine', { time: clockOf(new Date(live.checkedInAt!)), done: progressOf(live).done, all: progressOf(live).all, end: clock(live.end) })}
              progress={progressOf(live).all ? progressOf(live).done / progressOf(live).all : 0}
              action={t('pm.today.continue')} onPress={() => openVisit(live)} />
          ) : startToday ? (
            <Hero kicker={t('pm.today.visitToday')} title={startToday.societyName}
              line={t('pm.today.plannedLine', { from: clock(startToday.start), to: clock(startToday.end), n: startToday.items.length })}
              action={t('pm.today.start')} onPress={() => openVisit(startToday)} />
          ) : next ? (
            <Pressable onPress={() => openVisit(next)} accessibilityRole="button" style={({ pressed }) => [s.nextCard, pressed && { opacity: 0.85 }]}>
              <View style={s.nextIc}><Icon name="calendar" size={20} color={C.acc} /></View>
              <View style={{ flex: 1 }}>
                <Txt w={800} style={{ fontSize: 11.5, letterSpacing: 0.6, color: C.ink3 }}>{t('pm.today.nextVisit').toUpperCase()}</Txt>
                <Txt w={800} style={{ fontSize: 15.5, marginTop: 2 }} numberOfLines={1}>{next.societyName}</Txt>
                <Meta style={{ marginTop: 1 }}>{t(('vpm.dy.' + weekdayOf(next.date)) as Key)} {dayMonth(next.date)}, {clock(next.start)} · {t('pm.items', { n: next.items.length })}</Meta>
              </View>
              <Icon name="chevron-forward" size={18} color={C.ink3} />
            </Pressable>
          ) : me ? (
            <Pressable onPress={() => goTab('/manage/visits')} accessibilityRole="button" style={({ pressed }) => [s.nextCard, pressed && { opacity: 0.85 }]}>
              <View style={s.nextIc}><Icon name="calendar-outline" size={20} color={C.acc} /></View>
              <View style={{ flex: 1 }}><Txt w={800} style={{ fontSize: 15 }}>{t('pm.today.noVisit')}</Txt><Meta>{t('pm.today.noVisitB')}</Meta></View>
              <Icon name="chevron-forward" size={18} color={C.ink3} />
            </Pressable>
          ) : null}
        </FadeIn>

        {/* the three numbers that matter most, each opening its list */}
        {!!me && (
          <FadeIn delay={80}>
            <View style={s.stats}>
              <Stat n={String(late)} label={t('pm.today.late')} tone={late ? 'bad' : undefined} onPress={() => goTab('/manage/requests', { tab: 'act' })} />
              <Stat n={String(waiting)} label={t('pm.today.waiting')} tone={waiting ? 'warn' : undefined} onPress={() => goTab('/manage/messages')} />
              <Stat n={me.week ? String(me.week.hours) : '—'} of={me.week && me.band ? t('pm.today.ofH', { n: me.band.max }) : undefined} label={t('pm.today.onSiteWeek')} onPress={() => goTab('/manage/visits')} />
            </View>
          </FadeIn>
        )}

        {/* deliveries let in more than five minutes ago and not back out — someone may need to go and look */}
        {!!me?.gateAlerts.length && (
          <Panel style={{ backgroundColor: C.badBg, borderColor: '#F5C2C0' }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6 }}>
              <Icon name="time" size={18} color={C.bad} />
              <Txt w={800} style={{ fontSize: 14.5, color: C.bad, flex: 1 }}>{t('vpm.gate.title')}</Txt>
            </View>
            {me.gateAlerts.map(g => (
              <View key={g.id} style={s.gateRow}>
                <View style={{ flex: 1 }}>
                  <Txt w={700} style={{ fontSize: 13.5 }} numberOfLines={1}>{g.partner || g.name}{g.deliveryType ? ' · ' + tx('dtype', g.deliveryType) : ''}</Txt>
                  <Meta numberOfLines={1}>{t('vpm.gate.row', { society: g.society, unit: g.unit ?? '—', when: when(g.enteredAt) })}</Meta>
                </View>
                {!!g.phone && (
                  <Pressable onPress={() => void Linking.openURL('tel:' + g.phone)} hitSlop={8} accessibilityRole="button" accessibilityLabel={t('guard.callRider')} style={s.call}>
                    <Icon name="call" size={14} color="#fff" /><Txt w={700} style={{ fontSize: 12, color: '#fff' }}>{t('guard.callRider')}</Txt>
                  </Pressable>
                )}
              </View>
            ))}
          </Panel>
        )}

        {!!me && <Head title={t('pm.today.needs')} right={me.attention.length ? t('pm.seeAll') : undefined} onRight={() => goTab('/manage/requests', { tab: 'act' })} />}
        {nothing && (
          <Panel style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <View style={[s.nextIc, { backgroundColor: C.goodBg }]}><Icon name="checkmark-circle" size={22} color={C.good} /></View>
            <View style={{ flex: 1 }}><Txt w={800} style={{ fontSize: 14.5 }}>{t('mgr.allClear')}</Txt><Meta>{t('mgr.allClearB')}</Meta></View>
          </Panel>
        )}
        {(me?.attention ?? []).slice(0, 4).map((i, idx) => (
          <ReqCard key={i.aid + i.ref} index={idx} category={i.category} title={i.title} where={[i.society, i.unit].filter(Boolean).join(' · ')}
            sla={slaLine(i, t)} status={i.status} tat={i.tat} onPress={() => router.push({ pathname: '/manage/[aid]/[ref]', params: { aid: i.aid, ref: i.ref } })} />
        ))}
        {unsent.map(v => (
          <Attn key={'r' + v.aid + v.date} icon="clipboard-outline" tone="warn" title={t('pmx.today.report', { name: v.societyName })}
            sub={t('pmx.today.reportB', { day: `${t(('vpm.dy.' + weekdayOf(v.date)) as Key)} ${dayMonth(v.date)}` })} onPress={() => openVisit(v)} />
        ))}
        {waitingList.slice(0, 3).map(c => (
          <Attn key={'m' + c.aid + c.id} icon="chatbubble-ellipses-outline" tone="acc" title={t('pmx.today.waiting', { name: c.resident })}
            sub={[c.unit, c.society, ago(c.lastMessageAt, t)].filter(Boolean).join(' · ')}
            onPress={() => router.push({ pathname: '/manage/[aid]/messages/[id]', params: { aid: c.aid, id: c.id } })} />
        ))}
        {waitingList.length > 3 && <Attn icon="chatbubbles-outline" tone="acc" title={t('pmx.today.moreWaiting', { n: waitingList.length - 3 })} onPress={() => goTab('/manage/messages')} />}
        {posts.map(so => (
          <Attn key={'p' + so.id} icon="chatbox-ellipses-outline" tone="warn" title={t('pmx.today.posts', { n: so.posts ?? 0, name: so.short })} sub={t('pmx.today.postsB')}
            onPress={() => router.push({ pathname: '/manage/[aid]/posts', params: { aid: so.id, name: so.short } })} />
        ))}
        {asks.map(({ so, n }) => (
          <Attn key={'a' + so.id} icon="hand-left-outline" tone="warn" title={t('pmx.today.asks', { n, name: so.short })} sub={t('pmx.today.asksB')}
            onPress={() => router.push({ pathname: '/manage/[aid]/visits', params: { aid: so.id, name: so.short } })} />
        ))}

        {!!me && <>
          <Head title={t('pm.today.schedule')} right={`${t(('vpm.dy.' + weekdayOf(today)) as Key)} ${dayMonth(today)}`} />
          <Panel style={{ paddingVertical: 6, paddingHorizontal: 6 }}>
            {!todays.length && <Meta style={{ padding: 12 }}>{t('pm.today.noneToday')}</Meta>}
            {todays.map((v, i) => {
              const on = !!v.checkedInAt && !v.checkedOutAt;
              const state = v.status === 'Cancelled' ? t('vpm.cancelled') : v.checkedOutAt || v.status === 'Done' ? t('vpm.done') : on ? t('pm.today.onSiteNow') : t('pm.planned');
              return (
                <Pressable key={v.aid} onPress={() => openVisit(v)} accessibilityRole="button" style={({ pressed }) => [s.slot, on && s.slotOn, i > 0 && s.slotLine, pressed && { opacity: 0.8 }]}>
                  <Txt w={700} style={s.slotTime}>{clock(v.start)}</Txt>
                  <View style={[s.slotDot, on ? { backgroundColor: C.good, borderColor: C.good } : v.checkedOutAt || v.status === 'Done' ? { backgroundColor: C.acc, borderColor: C.acc } : null]} />
                  <View style={{ flex: 1 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <Icon name="location-outline" size={15} color={C.acc} />
                      <Txt w={800} style={{ fontSize: 14.5, flex: 1 }} numberOfLines={1}>{v.societyName}</Txt>
                    </View>
                    <Meta style={{ marginTop: 2 }}>{t('pm.fromTo', { from: clock(v.start), to: clock(v.end) })} · {state}</Meta>
                  </View>
                  <Icon name="chevron-forward" size={17} color={C.ink3} />
                </Pressable>
              );
            })}
          </Panel>
          {!!clash && (
            <Pressable onPress={() => goTab('/manage/visits')} accessibilityRole="button" style={({ pressed }) => [s.tomorrow, s.clash, pressed && { opacity: 0.85 }]}>
              <Icon name="warning-outline" size={18} color={C.bad} />
              <View style={{ flex: 1 }}>
                <Txt w={800} style={{ fontSize: 14, color: C.bad }}>{t('pm.today.clash')}</Txt>
                <Meta>{t(('vpm.dy.' + weekdayOf(clash[0].date)) as Key)} {dayMonth(clash[0].date)} · {clash[0].societyName} {clock(clash[0].start)} · {clash[1].societyName} {clock(clash[1].start)}</Meta>
              </View>
              <Icon name="chevron-forward" size={17} color={C.ink3} />
            </Pressable>
          )}
          {tomorrows.map(tomorrow => (
            <Pressable key={tomorrow.aid} onPress={() => openVisit(tomorrow)} accessibilityRole="button" style={({ pressed }) => [s.tomorrow, pressed && { opacity: 0.85 }]}>
              <Icon name="calendar-outline" size={18} color={C.acc} />
              <View style={{ flex: 1 }}>
                <Txt w={800} style={{ fontSize: 14 }} numberOfLines={1}>{t('pm.today.tomorrow', { name: tomorrow.societyName })}</Txt>
                <Meta>{clock(tomorrow.start)} · {t('pm.items', { n: tomorrow.items.length })}</Meta>
              </View>
              <Icon name="chevron-forward" size={17} color={C.ink3} />
            </Pressable>
          ))}

          <Head title={t('pm.today.tasks')} right={t('pm.today.allTasks')} onRight={() => router.push('/manage/profile')} />
          {!open.length && <Panel><Meta>{t('pm.today.noTasks')}</Meta></Panel>}
          {open.slice(0, 3).map(n => (
            <Panel key={n.id} style={s.task}>
              <Check on={n.done} onPress={() => void toggle(n.id, n.aid, !n.done)} label={n.text} />
              <View style={{ flex: 1 }}>
                <Txt w={700} style={{ fontSize: 14.5, lineHeight: 20 }}>{n.text}</Txt>
                <TaskMeta n={n} society={n.society} today={todayIst()} onRef={ref => router.push({ pathname: '/manage/[aid]/[ref]', params: { aid: n.aid, ref } })} />
              </View>
            </Panel>
          ))}
        </>}

        {!me && !loading && hub.failed && (
          <Panel style={{ alignItems: 'center', gap: 8 }}>
            <Avatar name="!" size={44} />
            <Txt w={700}>{t('live.failed')}</Txt>
            <Pressable onPress={() => reload(true)} accessibilityRole="button"><Txt w={700} style={{ color: C.acc }}>{t('pm.retry')}</Txt></Pressable>
          </Panel>
        )}
        <View style={kit.end} />
      </ScrollView>
    </View>
  );
}

/** something besides a request that needs the manager: a resident waiting, a report not sent, a visit ask */
function Attn({ icon, tone, title, sub, onPress }: { icon: IconName; tone: 'acc' | 'warn'; title: string; sub?: string; onPress: () => void }) {
  const [fg, bg] = tone === 'warn' ? ['#9A6700', '#FDF3DC'] : [C.acc, C.accBg];
  return (
    <FadeIn>
      <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={sub ? `${title}. ${sub}` : title} style={({ pressed }) => [s.attn, pressed && { opacity: 0.85 }]}>
        <View style={[s.attnIc, { backgroundColor: bg }]}><Icon name={icon} size={19} color={fg} /></View>
        <View style={{ flex: 1 }}>
          <Txt w={700} style={{ fontSize: 14.5 }} numberOfLines={2}>{title}</Txt>
          {!!sub && <Meta style={{ marginTop: 2 }} numberOfLines={1}>{sub}</Meta>}
        </View>
        <Icon name="chevron-forward" size={17} color={C.ink3} />
      </Pressable>
    </FadeIn>
  );
}

/** the dark card at the top: on site now, or the visit to start */
function Hero({ kicker, title, line, progress, action, onPress, dot }: { kicker: string; title: string; line: string; progress?: number; action: string; onPress: () => void; dot?: boolean }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`${kicker}. ${title}. ${line}. ${action}`} style={({ pressed }) => [{ marginHorizontal: 16, marginTop: 16 }, pressed && { opacity: 0.92 }]}>
      <LinearGradient colors={['#231660', '#3B1FA8', '#5B34D6']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={s.hero}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          {dot && <View style={s.liveDot} />}
          <Txt w={800} style={{ color: 'rgba(255,255,255,.85)', fontSize: 12, letterSpacing: 0.8 }}>{kicker.toUpperCase()}</Txt>
        </View>
        <Txt w={800} style={{ color: '#fff', fontSize: 20, marginTop: 6 }} numberOfLines={1}>{title}</Txt>
        <Txt style={{ color: 'rgba(255,255,255,.88)', fontSize: 13.5, marginTop: 4 }}>{line}</Txt>
        {progress !== undefined && <View style={s.track}><View style={[s.fill, { width: `${Math.max(4, progress * 100)}%` }]} /></View>}
        <View style={s.heroBtn}>
          <Txt w={800} style={{ color: '#fff', fontSize: 15.5 }}>{action}</Txt>
          <Icon name="arrow-forward" size={18} color="#fff" />
        </View>
      </LinearGradient>
    </Pressable>
  );
}

function Stat({ n, of, label, tone, onPress }: { n: string; of?: string; label: string; tone?: 'bad' | 'warn'; onPress: () => void }) {
  const fg = tone === 'bad' ? C.bad : tone === 'warn' ? '#9A6700' : C.ink;
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`${n}${of ? ' ' + of : ''} ${label}`}
      style={({ pressed }) => [s.stat, tone === 'bad' && { backgroundColor: '#FFF1EF', borderColor: '#F7CFCB' }, pressed && { opacity: 0.8 }]}>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 3 }}>
        <Txt w={800} style={{ fontSize: 24, color: fg }}>{n}</Txt>
        {!!of && <Txt w={700} style={{ fontSize: 12, color: C.ink2 }}>{of}</Txt>}
      </View>
      <Txt w={600} style={{ fontSize: 12.5, color: tone === 'bad' ? C.bad : C.ink2, marginTop: 2 }} numberOfLines={2}>{label}</Txt>
    </Pressable>
  );
}

const s = StyleSheet.create({
  hero: { borderRadius: 22, padding: 18, shadowColor: '#2A1A6E', shadowOpacity: 0.3, shadowRadius: 18, shadowOffset: { width: 0, height: 10 }, elevation: 6 },
  liveDot: { width: 9, height: 9, borderRadius: 5, backgroundColor: '#4ADE80', borderWidth: 2, borderColor: 'rgba(74,222,128,.35)' },
  track: { height: 7, borderRadius: 4, backgroundColor: 'rgba(255,255,255,.18)', marginTop: 14, overflow: 'hidden' },
  fill: { height: 7, borderRadius: 4, backgroundColor: '#4ADE80' },
  heroBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 16, borderRadius: 14, paddingVertical: 13, backgroundColor: 'rgba(255,255,255,.14)', borderWidth: 1, borderColor: 'rgba(255,255,255,.25)' },
  nextCard: { flexDirection: 'row', alignItems: 'center', gap: 12, marginHorizontal: 16, marginTop: 16, backgroundColor: '#fff', borderRadius: 20, borderWidth: 1, borderColor: C.line, padding: 14 },
  nextIc: { width: 44, height: 44, borderRadius: 14, backgroundColor: C.accBg, alignItems: 'center', justifyContent: 'center' },
  stats: { flexDirection: 'row', gap: 10, marginHorizontal: 16, marginTop: 14 },
  stat: { flex: 1, backgroundColor: '#fff', borderRadius: 18, borderWidth: 1, borderColor: C.line, paddingVertical: 12, paddingHorizontal: 12, minHeight: 84 },
  gateRow: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: '#fff', borderRadius: 12, paddingVertical: 8, paddingHorizontal: 10, marginTop: 6 },
  call: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: C.bad, borderRadius: 14, paddingVertical: 6, paddingHorizontal: 10 },
  slot: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12, paddingHorizontal: 10, borderRadius: 14 },
  slotOn: { backgroundColor: '#F4F0FF' },
  slotLine: { borderTopWidth: 1, borderTopColor: C.line },
  slotTime: { width: 64, fontSize: 12.5, color: C.ink2 },
  slotDot: { width: 12, height: 12, borderRadius: 6, borderWidth: 2, borderColor: C.ink3, backgroundColor: '#fff' },
  clash: { borderColor: '#F5C2BD', backgroundColor: C.badBg },
  tomorrow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginHorizontal: 16, marginBottom: 6, backgroundColor: '#fff', borderRadius: 18, borderWidth: 1, borderColor: C.line, padding: 14 },
  task: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 14, marginBottom: 10 },
  attn: { flexDirection: 'row', alignItems: 'center', gap: 12, marginHorizontal: 16, marginBottom: 10, backgroundColor: '#fff', borderRadius: 20, borderWidth: 1, borderColor: C.line, padding: 14 },
  attnIc: { width: 42, height: 42, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
});
