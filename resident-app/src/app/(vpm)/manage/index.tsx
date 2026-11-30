import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { Linking, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useUI } from '@/components/Overlay';
import { EmptyState, FadeIn, Icon, Meta, Row, Sect, stagger, Txt, type IconName } from '@/components/ui';
import { useT, type Key } from '@/i18n';
import { ApiError } from '@/lib/api';
import { greeting } from '@/lib/greeting';
import { vpmMe, when, type Attention, type GateAlert, type Society } from '@/lib/vpm';
import { C } from '@/theme';

const sum = (list: Society[], k: 'fresh' | 'open' | 'overdue' | 'emergencies' | 'approvals' | 'resolvedWeek' | 'homes' | 'residents') => list.reduce((n, s) => n + s[k], 0);
const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]!.toUpperCase()).join('') || '?';

/** the hero's colours: deep indigo into violet */
const HERO = ['#3B1FA8', '#5B34D6', '#7C55F7'] as const;
/** how loudly a request asks: the colour of its edge and its first tag */
const URGENCY = { Emergency: C.bad, High: C.bad, Medium: '#E59A1A', Low: '#94A3B8' } as const;
/** an icon for what kind of job it is */
const CATEGORY_ICON: Record<string, IconName> = {
  Electrical: 'flash', Plumbing: 'water', Lifts: 'swap-vertical', Sanitation: 'trash', HVAC: 'snow', Security: 'shield-checkmark', Civil: 'hammer', Painting: 'color-palette',
};
/** a society's quick actions: where each goes and its colour */
const ACTIONS: { key: Key; icon: IconName; path: '/manage/[aid]' | '/manage/[aid]/inspections' | '/manage/[aid]/notice' | '/manage/[aid]/visits' | '/manage/[aid]/messages'; bg: string; fg: string }[] = [
  { key: 'mgr.aRequests', icon: 'list', path: '/manage/[aid]', bg: '#EFEAFE', fg: '#6D28D9' },
  { key: 'ins.title', icon: 'clipboard', path: '/manage/[aid]/inspections', bg: '#E3F3FC', fg: '#0369A1' },
  { key: 'mgr.aNotice', icon: 'megaphone', path: '/manage/[aid]/notice', bg: '#FEF0DC', fg: '#B54708' },
  { key: 'mgr.aVisits', icon: 'calendar', path: '/manage/[aid]/visits', bg: '#E4F7EE', fg: '#067647' },
  { key: 'mgr.aMessages', icon: 'chatbubbles', path: '/manage/[aid]/messages', bg: '#FCE7F3', fg: '#BE185D' },
];

/** a big number on the hero's frosted glass */
function HeroStat({ n, label, alert, onPress }: { n: number; label: string; alert?: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`${label}: ${n}`} style={({ pressed }) => [s.glass, pressed && { opacity: 0.8 }]}>
      <Txt w={800} style={{ fontSize: 24, color: alert && n > 0 ? '#FFD4CF' : '#fff' }}>{n}</Txt>
      <Txt w={600} style={{ fontSize: 11.5, color: 'rgba(255,255,255,.82)' }} numberOfLines={1}>{label}</Txt>
      {alert && n > 0 && <View style={s.glassDot} />}
    </Pressable>
  );
}

/** a figure in "today at a glance": coloured only when there is something behind it */
function Glance({ icon, n, label, fg, bg, onPress }: { icon: IconName; n: number; label: string; fg: string; bg: string; onPress: () => void }) {
  const live = n > 0;
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`${label}: ${n}`} style={({ pressed }) => [s.glanceItem, pressed && { opacity: 0.7 }]}>
      <View style={[s.glanceIc, { backgroundColor: live ? bg : C.dimBg }]}><Icon name={icon} size={16} color={live ? fg : C.ink3} /></View>
      <Txt w={800} style={{ fontSize: 18, color: live ? C.ink : C.ink3 }}>{n}</Txt>
      <Meta numberOfLines={1} style={{ fontSize: 11 }}>{label}</Meta>
    </Pressable>
  );
}

/** The property manager's home: the day at a glance, what needs them first, and each society they look after. */
export default function VpmSocieties() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { t, tx } = useT();
  const { toast } = useUI();
  const [name, setName] = useState('');
  const [list, setList] = useState<Society[] | null>(null);
  const [urgent, setUrgent] = useState<Attention[]>([]);
  const [gate, setGate] = useState<GateAlert[]>([]);
  const [week, setWeek] = useState<{ hours: number; visits: number } | null>(null);
  const [band, setBand] = useState<{ min: number; max: number } | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try { const me = await vpmMe(); setName(me.user.name); setList(me.societies); setUrgent(me.attention ?? []); setGate(me.gateAlerts ?? []); setWeek(me.week ?? null); setBand(me.band ?? null); }
    catch (e) { toast(e instanceof ApiError ? e.message : t('live.failed'), 'alert-circle'); }
    finally { setLoading(false); }
  }, [toast, t]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  // each figure opens its requests from every society
  const show = (filter: string) => router.push({ pathname: '/manage/list', params: { filter } });
  const openProfile = () => router.push('/manage/profile');
  // a society opens on its dashboard; Requests goes straight to the queue
  const open = (so: Society) => router.push({ pathname: '/manage/[aid]/dashboard', params: { aid: so.id, name: so.short } });

  const all = list ?? [];
  // one count, from the server, by the same rule as the list below (a request that is both new and overdue counts once)
  const waiting = all.reduce((n, so) => n + (so.needs ?? 0), 0);
  const first = name.split(' ')[0] ?? '';
  const weekPct = week && band ? Math.min(100, (week.hours / band.max) * 100) : 0;

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <ScrollView contentContainerStyle={{ paddingBottom: 28 + insets.bottom }} refreshControl={<RefreshControl refreshing={loading} onRefresh={load} tintColor={C.acc} />}>
        {/* the hero runs up under the status bar: who is signed in, the day in one line, the three numbers that matter most */}
        <LinearGradient colors={HERO} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[s.hero, { paddingTop: insets.top + 14 }]}>
          <View style={[s.blob, { width: 180, height: 180, top: -60, right: -50 }]} />
          <View style={[s.blob, { width: 110, height: 110, bottom: 30, left: -40, opacity: 0.6 }]} />
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            {/* who is signed in: tapping it (or the button) opens the manager's profile, where sign-out lives */}
            <Pressable onPress={openProfile} accessibilityRole="button" accessibilityLabel={t('mgr.p.open')} style={({ pressed }) => [{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12 }, pressed && { opacity: 0.8 }]}>
              <View style={s.me}><Txt w={800} style={{ color: '#fff', fontSize: 15 }}>{initials(name)}</Txt></View>
              <View style={{ flex: 1 }}>
                <Txt w={600} style={{ color: 'rgba(255,255,255,.8)', fontSize: 12.5 }} numberOfLines={1}>{first ? t(greeting(), { name: first }) : t('mgr.title')}</Txt>
                {!!name && <Txt w={700} style={{ color: '#fff', fontSize: 13.5 }} numberOfLines={1}>{t('mgr.role', { name })}</Txt>}
              </View>
            </Pressable>
            <Pressable onPress={openProfile} hitSlop={12} accessibilityRole="button" accessibilityLabel={t('mgr.p.title')} style={s.out}>
              <Icon name="person-circle-outline" size={22} color="#fff" />
            </Pressable>
          </View>

          {all.length > 0 && <>
            <Txt w={800} style={s.headline}>{waiting ? t('mgr.heroBusy', { n: waiting }) : t('mgr.heroClear')}</Txt>
            <Txt style={{ color: 'rgba(255,255,255,.82)', fontSize: 12.5, marginTop: 6 }}>{t('mgr.heroSub', { societies: all.length, homes: sum(all, 'homes'), residents: sum(all, 'residents') })}</Txt>
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 16 }}>
              <HeroStat n={sum(all, 'fresh')} label={t('mgr.sNew')} onPress={() => show('new')} />
              <HeroStat n={sum(all, 'open')} label={t('mgr.sOpen')} onPress={() => show('open')} />
              <HeroStat n={sum(all, 'overdue')} label={t('mgr.sOverdue')} alert onPress={() => show('overdue')} />
            </View>
          </>}
        </LinearGradient>

        {list !== null && !all.length && <EmptyState icon="business-outline" title={t('mgr.none')} body={t('mgr.noneB')} />}

        {all.length > 0 && <>
          {/* the rest of the day's figures, on a card that sits over the hero's edge */}
          <FadeIn>
            <View style={s.glance}>
              <Glance icon="warning" n={sum(all, 'emergencies')} label={t('mgr.sEmerg')} fg={C.bad} bg={C.badBg} onPress={() => show('emergencies')} />
              <View style={s.divider} />
              <Glance icon="cash" n={sum(all, 'approvals')} label={t('mgr.sApprovals')} fg={C.warn} bg={C.warnBg} onPress={() => show('approvals')} />
              <View style={s.divider} />
              <Glance icon="checkmark-done" n={sum(all, 'resolvedWeek')} label={t('mgr.sResolved')} fg={C.good} bg={C.goodBg} onPress={() => show('resolved')} />
            </View>
          </FadeIn>

          {/* deliveries let in more than five minutes ago and not back out — first, because someone may need to go and look */}
          {gate.length > 0 && (
            <View style={s.gate}>
              <Row style={{ gap: 8 }}>
                <View style={[s.pulse]}><Icon name="time" size={15} color="#fff" /></View>
                <Txt w={800} style={{ fontSize: 14, color: C.bad, flex: 1 }}>{t('vpm.gate.title')}</Txt>
              </Row>
              {gate.map(g => (
                <View key={g.id} style={s.gateRow}>
                  <View style={{ flex: 1 }}>
                    <Txt w={700} style={{ fontSize: 13 }} numberOfLines={1}>{g.partner || g.name}{g.deliveryType ? ' · ' + tx('dtype', g.deliveryType) : ''}</Txt>
                    <Meta numberOfLines={1}>{t('vpm.gate.row', { society: g.society, unit: g.unit ?? '—', when: when(g.enteredAt) })}</Meta>
                  </View>
                  {!!g.phone && (
                    <Pressable onPress={() => void Linking.openURL('tel:' + g.phone)} hitSlop={8} accessibilityRole="button" accessibilityLabel={t('guard.callRider')} style={s.call}>
                      <Icon name="call" size={14} color="#fff" />
                      <Txt w={700} style={{ fontSize: 12, color: '#fff' }}>{t('guard.callRider')}</Txt>
                    </Pressable>
                  )}
                </View>
              ))}
            </View>
          )}

          {week && band && (
            <FadeIn delay={80}>
              <View style={s.week}>
                <LinearGradient colors={['#EFEAFE', '#E3F3FC']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={s.weekIc}>
                  <Icon name="walk" size={20} color={C.acc} />
                </LinearGradient>
                <View style={{ flex: 1 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 6 }}>
                    <Txt w={800} style={{ fontSize: 20 }}>{week.hours} h</Txt>
                    <Meta>{t('mgr.weekOnSite')}</Meta>
                  </View>
                  <View style={s.track}>
                    <LinearGradient colors={week.hours > band.max ? ['#F59E0B', '#D97706'] : ['#8B5CF6', '#5B34D6']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={[s.fill, { width: `${Math.max(weekPct, 3)}%` }]} />
                  </View>
                  <Row style={{ marginTop: 6, justifyContent: 'space-between' }}>
                    <Meta style={{ fontSize: 11.5 }}>{t('mgr.weekVisits', { n: week.visits })}</Meta>
                    <Meta style={{ fontSize: 11.5 }}>{t('mgr.weekTarget', { min: band.min, max: band.max })}</Meta>
                  </Row>
                </View>
              </View>
            </FadeIn>
          )}

          <Sect title={urgent.length < waiting ? t('mgr.attentionOf', { shown: urgent.length, n: waiting }) : t('mgr.attention')} />
          {!urgent.length && (
            <View style={[s.card, { flexDirection: 'row', alignItems: 'center', gap: 12 }]}>
              <View style={[s.catIc, { backgroundColor: C.goodBg }]}><Icon name="checkmark-circle" size={20} color={C.good} /></View>
              <View style={{ flex: 1 }}><Txt w={700} style={{ fontSize: 14 }}>{t('mgr.allClear')}</Txt><Meta>{t('mgr.allClearB')}</Meta></View>
            </View>
          )}
          {urgent.map((i, idx) => {
            const edge = i.overdue ? C.bad : URGENCY[i.priority];
            return (
              <FadeIn key={i.aid + i.ref} delay={stagger(idx)}>
                <Pressable onPress={() => router.push({ pathname: '/manage/[aid]/[ref]', params: { aid: i.aid, ref: i.ref } })} accessibilityRole="button"
                  style={({ pressed }) => [s.card, s.req, pressed && { opacity: 0.88, transform: [{ scale: 0.99 }] }]}>
                  <View style={[s.edge, { backgroundColor: edge }]} />
                  <View style={[s.catIc, { backgroundColor: edge + '1A' }]}><Icon name={CATEGORY_ICON[i.category] ?? 'construct'} size={18} color={edge} /></View>
                  <View style={{ flex: 1 }}>
                    <Txt w={700} style={{ fontSize: 14, lineHeight: 19 }} numberOfLines={2}>{i.title}</Txt>
                    <Meta style={{ marginTop: 2 }} numberOfLines={1}>{i.ref} · {i.society} · {i.category}</Meta>
                    <Row style={{ marginTop: 7, gap: 6 }}>
                      <View style={[s.tag, { backgroundColor: URGENCY[i.priority] + '1F' }]}><Txt w={700} style={[s.tagT, { color: i.priority === 'Low' ? C.ink2 : URGENCY[i.priority] }]}>{tx('pri', i.priority)}</Txt></View>
                      {i.overdue && <View style={[s.tag, { backgroundColor: C.badBg }]}><Icon name="alarm" size={11} color={C.bad} /><Txt w={700} style={[s.tagT, { color: C.bad }]}>{t('mgr.overdue')}</Txt></View>}
                      {i.status === 'Submitted' && <View style={[s.tag, { backgroundColor: C.accBg }]}><Txt w={700} style={[s.tagT, { color: C.acc }]}>{tx('status', i.status)}</Txt></View>}
                    </Row>
                  </View>
                  <Icon name="chevron-forward" size={18} color={C.ink3} />
                </Pressable>
              </FadeIn>
            );
          })}

          <Sect title={t('mgr.societies', { n: all.length })} />
        </>}

        {all.map((so, i) => (
          <FadeIn key={so.id} delay={stagger(i)}>
            <View style={[s.card, { padding: 0, overflow: 'hidden' }]}>
              {/* the society's band: tap it for the dashboard */}
              <Pressable onPress={() => open(so)} accessibilityRole="button" accessibilityLabel={so.name} style={({ pressed }) => pressed && { opacity: 0.9 }}>
                <LinearGradient colors={['#F4EFFF', '#FFFFFF']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={s.soHead}>
                  <LinearGradient colors={['#8B5CF6', '#5B34D6']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={s.soMark}>
                    <Txt w={800} style={{ color: '#fff', fontSize: 14 }}>{initials(so.short || so.name)}</Txt>
                  </LinearGradient>
                  <View style={{ flex: 1 }}>
                    <Txt w={800} style={{ fontSize: 15.5 }} numberOfLines={1}>{so.name}</Txt>
                    <Row style={{ gap: 4, marginTop: 2 }}>
                      <Icon name="location" size={12} color={C.ink3} />
                      <Meta numberOfLines={1} style={{ flex: 1 }}>{so.city} · {t('mgr.homesN', { homes: so.homes, residents: so.residents })}</Meta>
                    </Row>
                  </View>
                  <View style={s.go}><Icon name="arrow-forward" size={16} color={C.acc} /></View>
                </LinearGradient>
              </Pressable>

              {/* its numbers, coloured only when they ask for attention */}
              <View style={s.soStats}>
                {([
                  ['mgr.sNew', so.fresh, so.fresh ? C.acc : null],
                  ['mgr.sOpen', so.open, null],
                  ['mgr.sOverdue', so.overdue, so.overdue ? C.bad : null],
                  ['mgr.sEmerg', so.emergencies, so.emergencies ? C.bad : null],
                ] as [Key, number, string | null][]).map(([k, n, tone]) => (
                  <View key={k} style={s.soStat}>
                    <Txt w={800} style={{ fontSize: 17, color: tone ?? C.ink }}>{n}</Txt>
                    <Meta numberOfLines={1} style={{ fontSize: 11 }}>{t(k)}</Meta>
                  </View>
                ))}
              </View>
              {(so.approvals > 0 || so.resolvedWeek > 0 || !!so.unread || !!so.visitRequests) && (
                <Row style={{ gap: 6, paddingHorizontal: 14, paddingBottom: 10, flexWrap: 'wrap' }}>
                  {so.approvals > 0 && <View style={[s.tag, { backgroundColor: C.warnBg }]}><Txt w={700} style={[s.tagT, { color: C.warn }]}>{t('mgr.approvalsN', { n: so.approvals })}</Txt></View>}
                  {!!so.unread && <View style={[s.tag, { backgroundColor: C.accBg }]}><Txt w={700} style={[s.tagT, { color: C.acc }]}>{t('mgr.unreadN', { n: so.unread })}</Txt></View>}
                  {!!so.visitRequests && <View style={[s.tag, { backgroundColor: C.warnBg }]}><Txt w={700} style={[s.tagT, { color: C.warn }]}>{t('mgr.visitReqN', { n: so.visitRequests })}</Txt></View>}
                  {so.resolvedWeek > 0 && <View style={[s.tag, { backgroundColor: C.goodBg }]}><Txt w={700} style={[s.tagT, { color: C.good }]}>{t('mgr.resolvedN', { n: so.resolvedWeek })}</Txt></View>}
                </Row>
              )}

              {/* five round actions */}
              <View style={s.acts}>
                {ACTIONS.map(a => (
                  <Pressable key={a.key} onPress={() => router.push({ pathname: a.path, params: { aid: so.id, name: so.short } })} accessibilityRole="button" accessibilityLabel={`${t(a.key)} · ${so.short}`}
                    style={({ pressed }) => [s.act, pressed && { transform: [{ scale: 0.94 }] }]}>
                    <View style={[s.actIc, { backgroundColor: a.bg }]}><Icon name={a.icon} size={18} color={a.fg} /></View>
                    <Txt w={700} style={s.actT} numberOfLines={1}>{t(a.key)}</Txt>
                  </Pressable>
                ))}
              </View>
            </View>
          </FadeIn>
        ))}
      </ScrollView>
    </View>
  );
}

const s = StyleSheet.create({
  hero: { paddingHorizontal: 18, paddingBottom: 46, borderBottomLeftRadius: 28, borderBottomRightRadius: 28, overflow: 'hidden' },
  blob: { position: 'absolute', borderRadius: 999, backgroundColor: 'rgba(255,255,255,.08)' },
  me: { width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(255,255,255,.18)', borderWidth: 1.5, borderColor: 'rgba(255,255,255,.35)', alignItems: 'center', justifyContent: 'center' },
  out: { width: 40, height: 40, borderRadius: 12, backgroundColor: 'rgba(255,255,255,.14)', borderWidth: 1, borderColor: 'rgba(255,255,255,.22)', alignItems: 'center', justifyContent: 'center' },
  headline: { color: '#fff', fontSize: 23, lineHeight: 30, marginTop: 18 },
  glass: { flex: 1, backgroundColor: 'rgba(255,255,255,.14)', borderWidth: 1, borderColor: 'rgba(255,255,255,.22)', borderRadius: 16, paddingVertical: 12, paddingHorizontal: 12 },
  glassDot: { position: 'absolute', top: 10, right: 10, width: 8, height: 8, borderRadius: 4, backgroundColor: '#FF8A7A' },
  glance: { flexDirection: 'row', alignItems: 'stretch', marginHorizontal: 16, marginTop: -28, backgroundColor: '#fff', borderRadius: 18, paddingVertical: 12, paddingHorizontal: 6,
    shadowColor: '#2A1A6E', shadowOpacity: 0.14, shadowRadius: 18, shadowOffset: { width: 0, height: 8 }, elevation: 6 },
  glanceItem: { flex: 1, alignItems: 'center', gap: 3 },
  glanceIc: { width: 32, height: 32, borderRadius: 10, alignItems: 'center', justifyContent: 'center', marginBottom: 2 },
  divider: { width: 1, backgroundColor: C.line, marginVertical: 6 },
  gate: { marginHorizontal: 16, marginTop: 14, backgroundColor: C.badBg, borderRadius: 16, borderWidth: 1, borderColor: '#F5C2C0', padding: 12, gap: 8 },
  pulse: { width: 26, height: 26, borderRadius: 13, backgroundColor: C.bad, alignItems: 'center', justifyContent: 'center' },
  gateRow: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: '#fff', borderRadius: 12, paddingVertical: 8, paddingHorizontal: 10 },
  call: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: C.bad, borderRadius: 14, paddingVertical: 5, paddingHorizontal: 10 },
  week: { flexDirection: 'row', alignItems: 'center', gap: 12, marginHorizontal: 16, marginTop: 14, backgroundColor: '#fff', borderWidth: 1, borderColor: C.line, borderRadius: 18, padding: 14 },
  weekIc: { width: 46, height: 46, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  track: { height: 8, borderRadius: 4, backgroundColor: C.dimBg, overflow: 'hidden', marginTop: 8 },
  fill: { height: '100%', borderRadius: 4 },
  card: { marginHorizontal: 16, marginBottom: 10, backgroundColor: '#fff', borderWidth: 1, borderColor: C.line, borderRadius: 18, padding: 14,
    shadowColor: '#2A1A6E', shadowOpacity: 0.05, shadowRadius: 10, shadowOffset: { width: 0, height: 3 }, elevation: 1 },
  req: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingLeft: 18, overflow: 'hidden' },
  edge: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 5 },
  catIc: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  tag: { flexDirection: 'row', alignItems: 'center', gap: 3, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3 },
  tagT: { fontSize: 11 },
  soHead: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 },
  soMark: { width: 46, height: 46, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  go: { width: 32, height: 32, borderRadius: 16, backgroundColor: '#fff', borderWidth: 1, borderColor: C.accBorder, alignItems: 'center', justifyContent: 'center' },
  soStats: { flexDirection: 'row', marginHorizontal: 14, marginBottom: 10, backgroundColor: C.bg, borderRadius: 14, paddingVertical: 10 },
  soStat: { flex: 1, alignItems: 'center', gap: 1 },
  acts: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 10, paddingTop: 12, paddingBottom: 14, borderTopWidth: 1, borderTopColor: C.line },
  act: { flex: 1, alignItems: 'center', gap: 5 },
  actIc: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  actT: { fontSize: 11, color: C.ink2 },
});
