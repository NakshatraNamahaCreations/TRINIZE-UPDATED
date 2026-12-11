import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useT } from '@/i18n';
import type { Issue, IssueStatus } from '@/store/data';
import { useStore } from '@/store/store';
import { C } from '@/theme';
import { Icon } from './Icon';
import { ReopenModal } from './IssueFollowUp';
import { Btn, FadeIn, Pill } from './ui';
import { Meta, Txt } from './Txt';

const OPEN = ['Submitted', 'Acknowledged', 'Assigned', 'In Progress', 'On Hold'] as const;
type Open = (typeof OPEN)[number];
const isOpen = (s: IssueStatus): s is Open => (OPEN as readonly IssueStatus[]).includes(s);

/**
 * Home's issue card, only when the resident has raised something:
 * - the office marked one fixed → ask whether it really is (yes closes it, no reopens it with a reason);
 * - otherwise one still open → where it stands, and if it is past its target, why it is taking longer;
 * - nothing raised → no card at all (reporting a problem stays in the quick actions).
 */
export function FixCheck() {
  const { state } = useStore();
  // the latest one first: issues arrive newest first
  const ask = state.issues.find(i => i.mine && i.status === 'Resolved');
  if (ask) return <AskFixed ask={ask} />;
  const open = state.issues.filter(i => i.mine && isOpen(i.status));
  if (!open.length) return null;
  // the one taking too long comes first, else the newest
  const show = open.find(i => i.slaState === 'over') ?? open[0]!;
  return <Progress issue={show} more={open.length - 1} />;
}

/** an open request: its state, the office's latest note, and — when it is past its target — the reason it's slow */
function Progress({ issue, more }: { issue: Issue; more: number }) {
  const router = useRouter();
  const { t } = useT();
  const late = issue.slaState === 'over';
  const last = issue.tl[issue.tl.length - 1];
  // the office's latest word on it — not the resident's own "reported via …" line from when it was raised
  const note = [...issue.tl].reverse().find(x => x.s !== 'Submitted' && x.n?.trim())?.n?.trim();
  const vendor = issue.vendor && issue.vendor !== '—' ? issue.vendor : '';
  const fallback = issue.status === 'Assigned' && vendor ? t('home.prog.s.AssignedTo', { vendor }) : t(`home.prog.s.${issue.status as Open}`);
  const line = note ? t(late ? 'home.prog.why' : 'home.prog.latest', { note }) : late ? t('home.prog.lateNone') : fallback;
  return (
    <FadeIn>
      <Pressable onPress={() => router.navigate({ pathname: '/issues/[id]', params: { id: issue.id, from: '/' } })} accessibilityRole="button"
        style={({ pressed }) => [s.card, late && s.lateCard, pressed && { opacity: 0.92 }]}>
        <View style={s.kicker}>
          <Icon name={late ? 'time-outline' : 'construct-outline'} size={15} color={late ? C.bad : C.acc} />
          <Txt w={800} style={[s.kickerT, late && { color: C.bad }]}>{t(late ? 'home.prog.late' : 'home.prog.kicker')}</Txt>
          <View style={{ marginLeft: 'auto' }}><Pill tone={issue.status === 'On Hold' ? 'warn' : late ? 'bad' : 'acc'}>{t(`status.${issue.status}`)}</Pill></View>
        </View>
        <Txt w={800} style={{ fontSize: 16, lineHeight: 22, marginTop: 6 }} numberOfLines={2}>{issue.title}</Txt>
        <Meta style={{ marginTop: 3, color: late ? C.ink : undefined }} numberOfLines={3}>{line}</Meta>
        <View style={[s.row, { marginTop: 8 }]}>
          {last?.w ? <Meta style={{ flex: 1 }}>{t('home.prog.since', { when: last.w })}</Meta> : <View style={{ flex: 1 }} />}
          {more > 0 && (
            <Pressable onPress={() => router.navigate('/issues')} hitSlop={8} accessibilityRole="link">
              <Txt w={800} style={{ fontSize: 13, color: C.acc }}>{t('home.prog.more', { n: more })}</Txt>
            </Pressable>
          )}
        </View>
      </Pressable>
    </FadeIn>
  );
}

/** the office marked it fixed: the resident confirms it, or says it still isn't */
function AskFixed({ ask }: { ask: Issue }) {
  const router = useRouter();
  const { t } = useT();
  const { actions } = useStore();
  const [reopening, setReopening] = useState(false);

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
  lateCard: { borderColor: C.badBg, backgroundColor: '#FFFBFA' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  kicker: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  kickerT: { fontSize: 12, letterSpacing: 0.8, color: C.acc, textTransform: 'uppercase' },
  btns: { flexDirection: 'row', gap: 10, marginTop: 14 },
});
