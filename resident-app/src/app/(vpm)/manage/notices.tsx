import { useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Chips } from '@/components/Chips';
import { useUI } from '@/components/Overlay';
import { ago, Option, PageTop, Sheet, Tag } from '@/components/vpm/Kit';
import { Btn, EmptyState, FadeIn, Icon, Meta, Txt } from '@/components/ui';
import { useT } from '@/i18n';
import { ApiError } from '@/lib/api';
import { useFocusEffect } from '@/lib/refresh';
import { pinNotice, sentNotices, vpmMe, type SentNotice, type Society } from '@/lib/vpm';
import { C } from '@/theme';

type Row = SentNotice & { aid: string; society: string };

/** What the manager's societies have been told: every notice that went out, newest first, with how many read it and which are pinned. */
export default function VpmNotices() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { t } = useT();
  const { toast } = useUI();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [societies, setSocieties] = useState<Society[]>([]);
  const [soc, setSoc] = useState('all');
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const msg = useCallback((e: unknown) => (e instanceof ApiError ? e.message : t('live.failed')), [t]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const me = await vpmMe();
      setSocieties(me.societies);
      const parts = await Promise.all(me.societies.map(async so => (await sentNotices(so.id))
        // what people wrote, and anything on the board — not the automatic dues reminders
        .filter(n => (n.source ?? 'manual') === 'manual' || !!n.announcementId).map(n => ({ ...n, aid: so.id, society: so.short }))));
      const at = (n: Row) => Date.parse(n.sentAt ?? n.createdAt);
      setRows(parts.flat().sort((a, b) => Number(b.pinned && !b.expired) - Number(a.pinned && !a.expired) || at(b) - at(a)));
      setErr('');
    } catch (e) { setErr(msg(e)); } finally { setLoading(false); }
  }, [msg]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  const back = () => (router.canGoBack() ? router.back() : router.navigate('/manage'));

  const compose = (so: Society) => { setPicking(false); router.push({ pathname: '/manage/[aid]/notice', params: { aid: so.id, name: so.short } }); };
  const write = () => (societies.length === 1 ? compose(societies[0]!) : setPicking(true));
  const pin = async (n: Row) => {
    setBusy(n.id);
    try {
      await pinNotice(n.aid, n.id, !n.pinned);
      setRows(l => l?.map(x => (x.id === n.id ? { ...x, pinned: !n.pinned } : x)) ?? l);
      toast(t(n.pinned ? 'pmx.not.unpinned' : 'pmx.not.pinnedDone'), 'checkmark-circle');
    } catch (e) { toast(msg(e), 'alert-circle'); } finally { setBusy(null); }
  };

  const shown = (rows ?? []).filter(n => soc === 'all' || n.aid === soc);
  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <PageTop title={t('pmx.not.title')} onBack={back} />
      <ScrollView contentContainerStyle={{ paddingBottom: 24 + insets.bottom }} refreshControl={<RefreshControl refreshing={loading} onRefresh={load} tintColor={C.acc} />}>
        <Meta style={{ fontSize: 13.5, paddingHorizontal: 18, marginBottom: 12 }}>{t('pmx.not.sub')}</Meta>
        {societies.length > 0 && <Btn icon="megaphone-outline" label={t('pmx.not.new')} onPress={write} style={{ marginHorizontal: 16, marginBottom: 12, minHeight: 48, borderRadius: 14 }} />}
        {societies.length > 1 && (
          <View style={{ paddingHorizontal: 16, marginBottom: 10 }}>
            <Chips items={[['all', t('pmx.res.allSoc')] as const, ...societies.map(so => [so.id, so.short] as const)]} value={soc} onChange={setSoc} />
          </View>
        )}
        {!!err && !rows && <EmptyState icon="cloud-offline-outline" title={err} action={t('pmx.retry')} onAction={() => void load()} />}
        {rows && !shown.length && <EmptyState icon="megaphone-outline" title={t('pmx.not.none')} body={t('pmx.not.noneB')} />}
        {shown.map((n, i) => {
          const live = !!n.announcementId && !n.expired;
          return (
            <FadeIn key={n.id} delay={Math.min(i, 6) * 40}>
              <View style={s.card}>
                <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
                  {n.pinned && live && <Tag icon="pin" label={t('pmx.not.pinned')} fg={C.acc} bg={C.accBg} />}
                  {n.priority === 'Important' && <Tag icon="alert-circle-outline" label={t('pmx.not.important')} fg={C.bad} bg={C.badBg} />}
                  {n.expired && <Tag icon="time-outline" label={t('pmx.not.expired')} fg={C.ink2} bg={C.dimBg} />}
                </View>
                <Txt w={800} style={{ fontSize: 15.5 }} numberOfLines={2}>{n.title}</Txt>
                <Meta style={{ marginTop: 4, fontSize: 13 }} numberOfLines={3}>{n.body}</Meta>
                <Meta style={{ marginTop: 8, fontSize: 12 }} numberOfLines={2}>
                  {n.society} · {n.audienceLabel} · {ago(n.sentAt ?? n.createdAt, t)}
                </Meta>
                <View style={s.foot}>
                  <Icon name="eye-outline" size={16} color={C.ink2} />
                  <Meta style={{ flex: 1 }}>{t('pmx.not.readOf', { read: n.stats.read, n: n.stats.recipients })}</Meta>
                  {live && (
                    <Pressable onPress={() => void pin(n)} disabled={busy === n.id} hitSlop={8} accessibilityRole="button" style={s.pin}>
                      <Icon name={n.pinned ? 'pin' : 'pin-outline'} size={15} color={C.acc} />
                      <Txt w={700} style={{ fontSize: 13, color: C.acc }}>{t(n.pinned ? 'pmx.not.unpin' : 'pmx.not.pin')}</Txt>
                    </Pressable>
                  )}
                </View>
              </View>
            </FadeIn>
          );
        })}
      </ScrollView>

      <Sheet visible={picking} onClose={() => setPicking(false)} title={t('pmx.not.which')}>
        {societies.map(so => <Option key={so.id} on={false} title={so.name} sub={so.city} onPress={() => compose(so)} />)}
      </Sheet>
    </View>
  );
}

const s = StyleSheet.create({
  card: { marginHorizontal: 16, marginBottom: 12, backgroundColor: '#fff', borderRadius: 20, borderWidth: 1, borderColor: C.line, padding: 16 },
  foot: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 12, paddingTop: 10, borderTopWidth: 1, borderTopColor: C.line },
  pin: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 4, paddingHorizontal: 8, borderRadius: 10, backgroundColor: C.accBg },
});
