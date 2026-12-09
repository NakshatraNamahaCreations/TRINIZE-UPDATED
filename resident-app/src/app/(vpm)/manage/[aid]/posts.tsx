import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useUI } from '@/components/Overlay';
import { ago, Avatar, PageTop, Panel, Sheet } from '@/components/vpm/Kit';
import { Btn, EmptyState, FadeIn, Icon, Input, Meta, Txt } from '@/components/ui';
import { useT } from '@/i18n';
import { ApiError } from '@/lib/api';
import { useFocusEffect } from '@/lib/refresh';
import { decidePost, pendingPosts, type PendingPost } from '@/lib/vpm';
import { C } from '@/theme';

/** Residents' new discussion posts in one society, waiting for the manager: approve one and every resident sees it;
 *  turn it down and it stays off the feed (the author is told, with a reason if one is given). */
export default function VpmPosts() {
  const { aid, name } = useLocalSearchParams<{ aid: string; name?: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { t } = useT();
  const { toast } = useUI();
  const [list, setList] = useState<PendingPost[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<PendingPost | null>(null);
  const [why, setWhy] = useState('');

  const fail = useCallback((e: unknown) => toast(e instanceof ApiError ? e.message : t('live.failed'), 'alert-circle'), [toast, t]);
  const load = useCallback(async () => {
    setLoading(true);
    // oldest first: whoever has waited longest is answered first
    try { setList((await pendingPosts(aid)).sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))); } catch (e) { fail(e); } finally { setLoading(false); }
  }, [aid, fail]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  const decide = async (p: PendingPost, approve: boolean, message?: string) => {
    setBusy(p.id);
    try {
      await decidePost(aid, p.id, approve, message);
      setList(l => l?.filter(x => x.id !== p.id) ?? l);
      setRejecting(null);
      toast(t(approve ? 'pmx.posts.approved' : 'pmx.posts.rejected'), approve ? 'checkmark-circle' : 'close-circle');
    } catch (e) {
      // someone else (the society office) may have decided it already: show the list as it is now
      fail(e);
      void load();
    } finally { setBusy(null); }
  };

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <PageTop title={t('pmx.posts.title')} right={name} onBack={() => (router.canGoBack() ? router.back() : router.navigate('/manage'))} />
      <ScrollView contentContainerStyle={{ paddingBottom: 24 + insets.bottom }} refreshControl={<RefreshControl refreshing={loading} onRefresh={load} tintColor={C.acc} />}>
        <Meta style={s.intro}>{t('pmx.posts.intro')}</Meta>
        {list !== null && !list.length && <EmptyState icon="checkmark-done-outline" title={t('pmx.posts.none')} body={t('pmx.posts.noneB')} />}
        {(list ?? []).map((p, i) => {
          const flagged = p.category !== 'Needs approval';
          return (
            <FadeIn key={p.id} delay={Math.min(i, 6) * 50}>
              <Panel>
                <View style={s.who}>
                  <Avatar name={p.by} size={36} />
                  <View style={{ flex: 1 }}>
                    <Txt w={800} style={{ fontSize: 14.5 }} numberOfLines={1}>{p.by}</Txt>
                    <Meta numberOfLines={1}>{[p.unit, ago(p.createdAt, t)].filter(Boolean).join(' · ')}</Meta>
                  </View>
                </View>
                {flagged && (
                  <View style={s.flag}>
                    <Icon name="warning-outline" size={15} color={C.warn} />
                    <Meta style={{ flex: 1, color: C.warn }}>{t('pmx.posts.flagged')}</Meta>
                  </View>
                )}
                <Txt style={s.text}>{p.text}</Txt>
                <View style={s.btns}>
                  <Btn icon="checkmark" label={t('pmx.posts.approve')} disabled={!!busy} onPress={() => void decide(p, true)} style={{ flex: 1 }} />
                  <Btn variant="ghost" label={t('pmx.posts.reject')} disabled={!!busy} onPress={() => { setWhy(''); setRejecting(p); }} style={{ flex: 1 }} textStyle={{ color: C.bad }} />
                </View>
              </Panel>
            </FadeIn>
          );
        })}
      </ScrollView>

      <Sheet visible={!!rejecting} onClose={() => setRejecting(null)} title={t('pmx.posts.rejectT')} sub={t('pmx.posts.rejectB')}>
        <Input value={why} onChangeText={setWhy} placeholder={t('pmx.posts.whyPh')} multiline maxLength={500} style={{ minHeight: 80, textAlignVertical: 'top' }} />
        <Btn label={t('pmx.posts.rejectGo')} disabled={!!busy} onPress={() => rejecting && void decide(rejecting, false, why.trim() || undefined)} style={{ marginTop: 12, backgroundColor: C.bad, borderColor: C.bad }} />
      </Sheet>
    </View>
  );
}

const s = StyleSheet.create({
  intro: { marginHorizontal: 18, marginTop: 12, marginBottom: 8 },
  who: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  flag: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 10, backgroundColor: C.warnBg, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 7 },
  text: { fontSize: 14.5, lineHeight: 21, marginTop: 10, color: C.ink },
  btns: { flexDirection: 'row', gap: 10, marginTop: 14 },
});
