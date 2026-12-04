import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { ago, Avatar, kit, span, TabTop } from '@/components/vpm/Kit';
import { EmptyState, FadeIn, Icon, Meta, Txt } from '@/components/ui';
import { useT } from '@/i18n';
import { useHub, waitingReply, type HubConvo } from '@/lib/vpmHub';
import { C } from '@/theme';

/** Residents' messages to the office, from every society: the ones still open first, newest at the top. */
export default function VpmMessages() {
  const router = useRouter();
  const { t } = useT();
  const { convos, me, loading, reload } = useHub();
  const [tab, setTab] = useState<'Open' | 'Closed'>('Open');
  useFocusEffect(useCallback(() => { void reload(true); }, [reload]));
  const shown = convos.filter(c => c.status === tab)
    // the ones waiting for an answer go first, the longest-waiting at the top
    .sort((a, b) => Number(waitingReply(b)) - Number(waitingReply(a)) || (waitingReply(a) ? Date.parse(a.lastMessageAt) - Date.parse(b.lastMessageAt) : Date.parse(b.lastMessageAt) - Date.parse(a.lastMessageAt)));
  const n = (st: 'Open' | 'Closed') => convos.filter(c => c.status === st).length;
  const open = (c: HubConvo) => router.push({ pathname: '/manage/[aid]/messages/[id]', params: { aid: c.aid, id: c.id } });

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <TabTop title={t('pm.tab.messages')} />
      <ScrollView refreshControl={<RefreshControl refreshing={loading} onRefresh={() => reload(true)} tintColor={C.acc} />}>
        <View style={s.seg} accessibilityRole="tablist">
          {(['Open', 'Closed'] as const).map(k => (
            <Pressable key={k} onPress={() => setTab(k)} accessibilityRole="tab" accessibilityState={{ selected: tab === k }} style={[s.segItem, tab === k && s.segOn]}>
              <Txt w={800} style={{ fontSize: 14, color: tab === k ? C.ink : C.ink2 }}>{t(k === 'Open' ? 'pm.m.open' : 'pm.m.done')}</Txt>
              <View style={s.segN}><Txt w={800} style={{ fontSize: 11.5, color: C.ink2, lineHeight: 16, textAlign: 'center', includeFontPadding: false }}>{n(k)}</Txt></View>
            </Pressable>
          ))}
        </View>
        {!!me && !shown.length && <EmptyState icon="chatbubbles-outline" title={t(tab === 'Open' ? 'pm.m.noneOpen' : 'pm.m.noneDone')} />}
        {shown.map((c, i) => {
          const wait = waitingReply(c);
          return (
            <FadeIn key={c.aid + c.id} delay={Math.min(i, 8) * 40}>
              <Pressable onPress={() => open(c)} accessibilityRole="button"
                accessibilityLabel={`${c.resident}, ${c.society}${c.unit ? ' ' + c.unit : ''}. ${c.subject}. ${c.preview}${c.unread ? '. ' + t('pm.m.unreadN', { n: c.unread }) : ''}`}
                style={({ pressed }) => [s.card, wait && s.cardWait, pressed && { opacity: 0.88 }]}>
                <Avatar name={c.resident} size={44} />
                <View style={{ flex: 1 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <Txt w={800} style={{ fontSize: 15.5, flex: 1 }} numberOfLines={1}>{c.resident}</Txt>
                    <Meta style={{ fontSize: 12.5 }}>{ago(c.lastMessageAt, t)}</Meta>
                    {c.unread > 0 && <View style={s.unread}><Txt w={800} style={{ fontSize: 11, color: '#fff', lineHeight: 16, textAlign: 'center', includeFontPadding: false }}>{c.unread}</Txt></View>}
                  </View>
                  <Meta style={{ fontSize: 13, marginTop: 1 }} numberOfLines={1}>{c.society}{c.unit ? ' · ' + c.unit : ''} · {c.subject}</Meta>
                  <Txt style={{ fontSize: 14, lineHeight: 20, color: C.ink, marginTop: 5 }} numberOfLines={2}>{c.lastFrom === 'staff' ? t('pm.m.you') + ' ' : ''}{c.preview}</Txt>
                  {wait && (
                    <View style={s.wait}>
                      <Icon name="time-outline" size={14} color="#9A6700" />
                      <Txt w={700} style={{ fontSize: 12.5, color: '#9A6700' }}>{t('pm.m.waiting', { for: span(c.lastMessageAt, t) })}</Txt>
                    </View>
                  )}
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

const s = StyleSheet.create({
  seg: { flexDirection: 'row', marginHorizontal: 16, marginBottom: 12, backgroundColor: '#ECE8F6', borderRadius: 16, padding: 4 },
  segItem: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, borderRadius: 12, paddingVertical: 10 },
  segOn: { backgroundColor: '#fff', shadowColor: '#2A1A6E', shadowOpacity: 0.08, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 1 },
  segN: { minWidth: 22, height: 20, borderRadius: 10, paddingHorizontal: 6, backgroundColor: C.dimBg, alignItems: 'center', justifyContent: 'center' },
  card: { flexDirection: 'row', gap: 12, marginHorizontal: 16, marginBottom: 10, backgroundColor: '#fff', borderRadius: 20, borderWidth: 1, borderColor: C.line, padding: 14 },
  cardWait: { borderColor: C.accBorder, backgroundColor: '#FBF9FF' },
  unread: { minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 5, backgroundColor: '#E5483D', alignItems: 'center', justifyContent: 'center' },
  wait: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 7 },
});
