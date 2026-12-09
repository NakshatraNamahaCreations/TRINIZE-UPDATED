import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useT } from '@/i18n';
import { useStore } from '@/store/store';
import { C } from '@/theme';
import { Icon } from './Icon';
import { ReopenModal } from './IssueFollowUp';
import { Btn, FadeIn } from './ui';
import { Meta, Txt } from './Txt';

/**
 * Home's issue card. When the office has marked one of the resident's own issues fixed, it asks whether it really is:
 * yes closes the ticket, no reopens it (with a reason, as on the issue itself). With nothing waiting on them it offers
 * to report a problem instead, so the spot is never empty.
 */
export function FixCheck() {
  const router = useRouter();
  const { t } = useT();
  const { state, actions } = useStore();
  const [reopening, setReopening] = useState(false);
  // the latest one first: issues arrive newest first
  const ask = state.issues.find(i => i.mine && i.status === 'Resolved');

  if (!ask) {
    return (
      <FadeIn>
        <Pressable onPress={() => router.navigate({ pathname: '/issues/new', params: { from: '/' } })} accessibilityRole="button" accessibilityLabel={t('fab.raise')}
          style={({ pressed }) => [s.card, s.row, pressed && { opacity: 0.92 }]}>
          <View style={s.mark}><Icon name="construct-outline" size={20} color={C.acc} /></View>
          <View style={{ flex: 1 }}>
            <Txt w={800} style={{ fontSize: 15 }}>{t('home.fix.noneT')}</Txt>
            <Meta style={{ marginTop: 2 }}>{t('home.fix.noneB')}</Meta>
          </View>
          <View style={s.go}><Icon name="add" size={18} color="#fff" /></View>
        </Pressable>
      </FadeIn>
    );
  }

  const step = [...ask.tl].reverse().find(x => x.s === 'Resolved');
  const vendor = ask.vendor && ask.vendor !== '—' ? ask.vendor : null;
  const when = step?.w;
  return (
    <FadeIn>
      <View style={s.card}>
        <Pressable onPress={() => router.navigate({ pathname: '/issues/[id]', params: { id: ask.id, from: '/' } })} accessibilityRole="button">
          <View style={s.kicker}>
            <Icon name="help-circle-outline" size={15} color={C.acc} />
            <Txt w={800} style={s.kickerT}>{t('home.fix.ask')}</Txt>
          </View>
          <Txt w={800} style={{ fontSize: 16, lineHeight: 22, marginTop: 6 }}>{ask.title}</Txt>
          <Meta style={{ marginTop: 3 }}>
            {vendor && when ? t('home.fix.by', { vendor, when }) : when ? t('home.fix.at', { when }) : t('home.fix.plain')}
          </Meta>
        </Pressable>
        <View style={s.btns}>
          <Btn icon="thumbs-up-outline" label={t('issue.confirm')} onPress={() => actions.confirmFixed(ask.id)} style={{ flex: 1 }} />
          <Btn variant="ghost" label={t('home.fix.no')} onPress={() => setReopening(true)} style={{ flex: 1 }} textStyle={{ color: C.ink }} />
        </View>
      </View>
      <ReopenModal issueId={ask.id} visible={reopening} onClose={() => setReopening(false)} />
    </FadeIn>
  );
}

const s = StyleSheet.create({
  card: { marginTop: 12, marginHorizontal: 14, padding: 16, borderRadius: 18, backgroundColor: '#fff', borderWidth: 1, borderColor: C.accBorder },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  mark: { width: 42, height: 42, borderRadius: 12, backgroundColor: C.accBg, alignItems: 'center', justifyContent: 'center' },
  go: { width: 34, height: 34, borderRadius: 17, backgroundColor: C.acc, alignItems: 'center', justifyContent: 'center' },
  kicker: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  kickerT: { fontSize: 12, letterSpacing: 0.8, color: C.acc, textTransform: 'uppercase' },
  btns: { flexDirection: 'row', gap: 10, marginTop: 14 },
});
