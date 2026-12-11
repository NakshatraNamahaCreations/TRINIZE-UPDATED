import { useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useUI } from '@/components/Overlay';
import { ago, kit, PageTop } from '@/components/vpm/Kit';
import { EmptyState, FadeIn, Icon, Meta, Pill, Txt, type IconName } from '@/components/ui';
import { useT } from '@/i18n';
import { ApiError } from '@/lib/api';
import { useFocusEffect } from '@/lib/refresh';
import { alerts, groupAlerts, readAlert, ticket, vpmMe, type Alert, type GroupedAlert } from '@/lib/vpm';
import { C } from '@/theme';

/** an alert the manager hasn't opened in this long goes to the top, marked high priority */
const STALE_DAYS = 4;
const DAY_MS = 86_400_000;

const ICON: Record<string, IconName> = { issues: 'construct-outline', messages: 'chatbubble-ellipses-outline', gate: 'shield-checkmark-outline', events: 'calendar-outline', dues: 'wallet-outline' };

/** The manager's alerts: new requests, residents' messages, late requests, visit requests — each opening where it points. */
export default function VpmNotifications() {
  // content ends above the phone's navigation bar (test report B10)
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { t } = useT();
  const { toast } = useUI();
  const [list, setList] = useState<Alert[] | null>(null);
  // when the list was read: how long each alert has gone unopened is counted to here
  const [now, setNow] = useState(0);
  const [loading, setLoading] = useState(false);
  const [opened, setOpened] = useState<string | null>(null);
  const load = useCallback(async () => {
    setLoading(true);
    try { const got = await alerts(); setNow(Date.now()); setList(got); } catch (e) { toast(e instanceof ApiError ? e.message : t('live.failed'), 'alert-circle'); } finally { setLoading(false); }
  }, [toast, t]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  // the same "Chase <vendor>: ISS-…" reminder, day after day, is one row with a count — the newest of them (test report B17)
  const grouped = groupAlerts(list ?? []);
  const unread = grouped.filter(a => !a.read).length;
  // how long each unread one has gone unopened: from its oldest unread copy, so a reminder repeated daily still ages
  const born = new Map((list ?? []).map(a => [a.id, Date.parse(a.createdAt)]));
  const unseenDays = (a: GroupedAlert) => a.read ? 0 : Math.floor((now - Math.min(...a.unreadIds.map(id => born.get(id) ?? now))) / DAY_MS);
  // not opened for STALE_DAYS or more: at the top, the longest-waiting first; everything else keeps its newest-first order
  const stale = grouped.filter(a => unseenDays(a) >= STALE_DAYS).sort((x, y) => unseenDays(y) - unseenDays(x));
  const rows = [...stale, ...grouped.filter(a => !stale.includes(a))];

  /** where an alert points, in the manager's app: a request (found in whichever society has it), the visits, the messages */
  const go = async (a: GroupedAlert) => {
    if (!a.read) {
      setList(l => l?.map(x => (a.ids.includes(x.id) ? { ...x, read: true } : x)) ?? l);
      for (const id of a.unreadIds) readAlert(id).catch(() => {});
    }
    const href = a.href ?? '';
    const ref = (href + ' ' + a.title + ' ' + a.body).match(/ISS-\d+/i)?.[0]?.toUpperCase();
    if (ref && (href.startsWith('/issues') || href.startsWith('/manage') || href.startsWith('/owner'))) {
      try {
        const { societies } = await vpmMe();
        for (const so of societies) {
          const found = await ticket(so.id, ref).catch(() => null);
          if (found) { router.push({ pathname: '/manage/[aid]/[ref]', params: { aid: so.id, ref } }); return; }
        }
      } catch { /* shown in full below instead */ }
    }
    // a resident's new post waiting for approval: that society's posts to approve
    const posts = /^\/manage\/([0-9a-f-]{36})\/posts/i.exec(href);
    if (posts) { router.push({ pathname: '/manage/[aid]/posts', params: { aid: posts[1]! } }); return; }
    if (href.startsWith('/visits')) { router.navigate('/manage/visits'); return; }
    if (href.startsWith('/messages')) { router.navigate('/manage/messages'); return; }
    // nothing to open: the alert in full, in place
    setOpened(o => (o === a.id ? null : a.id));
  };

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <PageTop title={t('header.notifications')} onBack={() => (router.canGoBack() ? router.back() : router.navigate('/manage'))}>
        <Txt w={800} style={{ flex: 1, fontSize: 22 }} accessibilityRole="header">{t('header.notifications')}</Txt>
      </PageTop>
      <ScrollView contentContainerStyle={{ paddingBottom: 24 + insets.bottom }} refreshControl={<RefreshControl refreshing={loading} onRefresh={load} tintColor={C.acc} />}>
        {unread > 0 && (
          <View style={s.bar}>
            <Meta style={{ flex: 1 }}>{t('pmx.n.unreadN', { n: unread })}</Meta>
          </View>
        )}
        {list !== null && !list.length && <EmptyState icon="notifications-outline" title={t('mgr.p.alerts.none')} />}
        {rows.map((a, i) => { const days = unseenDays(a), late = days >= STALE_DAYS; return (
          <FadeIn key={a.id} delay={Math.min(i, 8) * 30}>
            {i === 0 && late && <Txt w={800} style={[s.head, { color: C.bad }]}>{t('pmx.n.urgentH', { n: STALE_DAYS })}</Txt>}
            {i === stale.length && i > 0 && <Txt w={800} style={s.head}>{t('pmx.n.restH')}</Txt>}
            <Pressable onPress={() => void go(a)} accessibilityRole="button" accessibilityLabel={`${a.read ? '' : t('pm.n.unread') + '. '}${a.title}. ${ago(a.createdAt, t)}`}
              style={({ pressed }) => [s.row, !a.read && s.rowNew, late && s.rowLate, pressed && { opacity: 0.85 }]}>
              <View style={[s.ic, !a.read && { backgroundColor: C.accBg }]}><Icon name={a.href?.startsWith('/incident') ? 'alert-circle-outline' : ICON[a.kind] ?? 'notifications-outline'} size={18} color={a.read ? C.ink3 : a.href?.startsWith('/incident') ? C.bad : C.acc} /></View>
              <View style={{ flex: 1 }}>
                {late && (
                  <View style={s.lateTag}>
                    <Pill tone="bad">{t('pmx.n.urgent')}</Pill>
                    <Meta style={{ fontSize: 12, color: C.bad }}>{t('pmx.n.unseenDays', { n: days })}</Meta>
                  </View>
                )}
                <Txt w={a.read ? 600 : 800} style={{ fontSize: 14.5, lineHeight: 20 }} numberOfLines={opened === a.id ? undefined : 2}>{a.title}</Txt>
                {!!a.body && <Meta style={{ fontSize: 13, marginTop: 2 }} numberOfLines={opened === a.id ? undefined : 2}>{a.body}</Meta>}
                <Meta style={{ fontSize: 12, marginTop: 4 }}>{ago(a.createdAt, t)}{a.ids.length > 1 ? ' · ' + t('pmx.n.timesN', { n: a.ids.length }) : ''}</Meta>
              </View>
              {!a.read && <View style={s.dot} />}
            </Pressable>
          </FadeIn>
        ); })}
        <View style={kit.end} />
      </ScrollView>
    </View>
  );
}

const s = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, marginBottom: 10 },
  row: { flexDirection: 'row', gap: 12, marginHorizontal: 16, marginBottom: 8, backgroundColor: '#fff', borderRadius: 18, borderWidth: 1, borderColor: C.line, padding: 14 },
  rowNew: { borderColor: C.accBorder, backgroundColor: '#FBF9FF' },
  rowLate: { borderColor: '#F5C2BD', backgroundColor: '#FFF8F7' },
  lateTag: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6 },
  head: { fontSize: 12, letterSpacing: 0.6, textTransform: 'uppercase', color: C.ink3, marginHorizontal: 20, marginTop: 6, marginBottom: 8 },
  ic: { width: 38, height: 38, borderRadius: 12, backgroundColor: C.dimBg, alignItems: 'center', justifyContent: 'center' },
  dot: { width: 9, height: 9, borderRadius: 5, backgroundColor: '#E5483D', marginTop: 6 },
});
