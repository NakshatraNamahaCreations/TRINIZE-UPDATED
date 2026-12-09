import { useFocusEffect as useRouterFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Image, KeyboardAvoidingView, Linking, Pressable, StyleSheet, View } from 'react-native';
import { IssueUpdates, ReopenModal, UpdateComposer } from '@/components/IssueFollowUp';
import { useUI } from '@/components/Overlay';
import { Btn, Card, EmptyState, Header, Icon, Meta, Pill, Row, Screen, Sect, Txt } from '@/components/ui';
import { showPhone } from '@/lib/phone';
import { useMinute } from '@/lib/useMinute';
import { refreshIfStale } from '@/lib/refresh';
import { useT } from '@/i18n';
import type { IssueStatus } from '@/store/data';
import { API_URL, ApiError, LIVE } from '@/lib/api';
import { ago, decideIssueEstimate, fetchIssueEstimate, rateIssueLive, type IssueEstimate } from '@/lib/live';
import { IssueChat } from '@/components/IssueChat';
import { useStore } from '@/store/store';
import { C } from '@/theme';

const STEPS: IssueStatus[] = ['Submitted', 'Acknowledged', 'Assigned', 'In Progress', 'Resolved'];

/** An interior repair's estimate waiting for this resident's yes — with the bill or quote the manager attached. */
function EstimateCard({ issueRef }: { issueRef: string }) {
  const { t } = useT();
  const { toast } = useUI();
  const [est, setEst] = useState<IssueEstimate | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!LIVE) return;
    let alive = true;
    fetchIssueEstimate(issueRef).then(e => { if (alive) setEst(e); }).catch(() => {});
    return () => { alive = false; };
  }, [issueRef]);
  if (!est) return null;
  const decide = async (d: 'approved' | 'rejected') => {
    setBusy(true);
    try { setEst(await decideIssueEstimate(issueRef, d)); toast(t(d === 'approved' ? 'est.approvedT' : 'est.rejectedT'), d === 'approved' ? 'checkmark-circle' : 'close-circle'); }
    catch (e) { toast(e instanceof ApiError ? e.message : t('live.failed'), 'alert-circle'); }
    finally { setBusy(false); }
  };
  return (
    <Card style={{ borderColor: est.state === 'pending' ? C.warn : C.line }}>
      <Row style={{ justifyContent: 'space-between' }}>
        <Txt w={800} style={{ fontSize: 14 }}>{t('est.title')}</Txt>
        <Pill tone={est.state === 'approved' ? 'good' : est.state === 'rejected' ? 'bad' : 'warn'}>{t(`est.state.${est.state}`)}</Pill>
      </Row>
      <Txt w={800} style={{ fontSize: 22, marginTop: 6 }}>₹{(est.amount ?? 0).toLocaleString('en-IN')}</Txt>
      <Meta>{t('est.interior')}</Meta>
      {!!est.file && (
        <Pressable onPress={() => void Linking.openURL(API_URL + est.file)} accessibilityRole="imagebutton" accessibilityLabel={t('est.bill')} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 10 }}>
          <Image source={{ uri: API_URL + est.file }} style={{ width: 64, height: 64, borderRadius: 10, backgroundColor: C.dimBg }} />
          <View style={{ flex: 1 }}>
            <Txt w={700} style={{ fontSize: 13 }}>{t('est.bill')}</Txt>
            <Meta>{t('est.billOpen')}</Meta>
          </View>
        </Pressable>
      )}
      {est.state === 'pending' && <>
        <Meta style={{ marginTop: 10 }}>{t('est.ask')}</Meta>
        <Row style={{ gap: 8, marginTop: 10 }}>
          <Btn icon="checkmark" label={t('est.approve')} disabled={busy} onPress={() => void decide('approved')} style={{ flex: 1 }} />
          <Btn variant="ghost" label={t('est.reject')} disabled={busy} onPress={() => void decide('rejected')} style={{ flex: 1 }} />
        </Row>
      </>}
    </Card>
  );
}

export default function IssueDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { state, actions } = useStore();
  const { toast } = useUI();
  const { t, tr, tx } = useT();
  useMinute();
  // opened from a notification or the list: read the latest status from the server (QA A-02)
  useRouterFocusEffect(useCallback(() => { refreshIfStale(); }, []));
  const [stars, setStars] = useState(0);
  const [reopening, setReopening] = useState(false);
  const i = state.issues.find(x => x.id === id && x.mine);

  if (!i) return <Screen header={<Header title={t('issue.title')} back="/issues" />}><EmptyState icon="ticket-outline" title={t('issue.nf.t')} body={t('issue.nf.b')} /></Screen>;

  const resolved = i.status === 'Resolved';
  // a closed issue is finished: every step is done and nothing is pending
  const closed = i.status === 'Closed';
  const next = STEPS[STEPS.indexOf(i.status) + 1] ?? 'Closed';

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
    <Screen header={<Header title={i.id} back="/issues" />}>
      <Card>
        <Row>
          <Pill tone={resolved ? 'good' : 'acc'}>{tx('status', i.status)}</Pill>
          <Pill tone="dim">{i.cat}</Pill>
          <Pill tone={i.pri === 'High' || i.pri === 'Emergency' ? 'bad' : i.pri === 'Low' ? 'dim' : 'warn'}>{tx('pri', i.pri)}</Pill>
        </Row>
        <Txt w={700} style={{ fontSize: 14, marginTop: 6 }}>{i.title}</Txt>
        <Meta style={{ marginTop: 4 }}>{i.loc} · {t('issues.raised', { when: i.at ? ago(i.at) : i.when })} · {i.sla}</Meta>
      </Card>
      {i.vendor !== '—' && (
        // who is doing the work, and a way to reach them — the resident usually has to let them in
        <Card style={s.vendor}>
          <View style={s.vendorIcon}><Icon name="construct-outline" size={20} color={C.acc} /></View>
          <View style={{ flex: 1 }}>
            <Meta style={{ fontSize: 12 }}>{t('issue.vendorT')}</Meta>
            <Txt w={800} style={{ fontSize: 14.5 }}>{i.vendor}</Txt>
            {!!i.vendorContact && <Meta>{i.vendorContact}</Meta>}
            {!!i.vendorPhone && <Txt w={600} style={{ fontSize: 13, color: C.ink2, marginTop: 1 }}>{showPhone(i.vendorPhone)}</Txt>}
          </View>
          {!!i.vendorPhone && (
            <Btn variant="soft" icon="call" label={t('issue.vendorCall')} style={{ minHeight: 40, paddingHorizontal: 14 }}
              onPress={() => { const d = i.vendorPhone!.replace(/[^\d+]/g, ''); void Linking.openURL('tel:' + (/^\d{10}$/.test(d) ? '+91' + d : d)); }} />
          )}
        </Card>
      )}
      <EstimateCard issueRef={i.id} />

      <Sect title={t('issue.timeline')} />
      <Card>
        <View style={s.tl}>
          {i.tl.map((step, idx) => {
            const done = idx < i.tl.length - 1 || resolved || closed;
            return (
              <View key={idx} style={s.step}>
                <View style={[s.node, { backgroundColor: done ? C.good : C.acc }, !done && s.nodeCur]} />
                <Txt w={700} style={{ fontSize: 12 }}>{tx('status', step.s)}</Txt>
                <Txt style={{ fontSize: 12, color: C.ink3 }}>{step.w}</Txt>
                {step.n && <Txt style={{ fontSize: 12, color: C.ink2, marginTop: 2 }}>{step.n}</Txt>}
              </View>
            );
          })}
          {!resolved && !closed && (
            <View style={s.step}>
              <View style={[s.node, { backgroundColor: '#D6DDE8' }]} />
              <Txt w={700} style={{ fontSize: 12, color: C.ink3 }}>{tx('status', next)}</Txt>
              <Txt style={{ fontSize: 12, color: C.ink3 }}>{t('issue.pending')}</Txt>
            </View>
          )}
        </View>
        <View style={s.foot}>
          {resolved ? (
            <>
              <Txt w={700} style={{ fontSize: 12.5 }}>{t('issue.how')}</Txt>
              <View style={{ flexDirection: 'row', gap: 4, marginTop: 4 }}>
                {[1, 2, 3, 4, 5].map(n => (
                  <Pressable key={n} hitSlop={4} accessibilityLabel={t('issue.stars', { n })}
                    onPress={() => { setStars(n); if (LIVE) rateIssueLive(i.id, n).catch(() => {}); toast(t('issue.thanks'), 'star'); }}>
                    <Icon name={n <= stars ? 'star' : 'star-outline'} size={26} color={n <= stars ? '#F59E0B' : C.ink3} />
                  </Pressable>
                ))}
              </View>
              <Meta style={{ marginTop: 4 }}>{t('issue.private')}</Meta>
            </>
          ) : (i.internal.length > 0 || i.notesExist) ? <Meta>{t('issue.internal')}</Meta> : null}
        </View>
      </Card>
      <IssueUpdates issue={i} />
      {/* one place to write to the office: a message, or a photo with a line about it while the issue is open */}
      <IssueChat issueId={i.id} canPhoto={!resolved && i.status !== 'Closed'} />
      {resolved
        ? <>
          <Btn full icon="checkmark-done" label={t('issue.confirm')} onPress={() => actions.confirmFixed(i.id)} />
          <Btn full variant="ghost" icon="refresh" label={t('issue.reopen')} onPress={() => setReopening(true)} />
        </>
        : i.status === 'Closed' || LIVE ? null
        // the offline demo has no office to message: its comment box stays
        : <><Sect title={t('issue.comment')} /><UpdateComposer issueId={i.id} /></>}
    </Screen>
    <ReopenModal issueId={i.id} visible={reopening} onClose={() => setReopening(false)} />
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  vendor: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  vendorIcon: { width: 40, height: 40, borderRadius: 12, backgroundColor: C.accBg, alignItems: 'center', justifyContent: 'center' },
  tl: { marginTop: 4, marginLeft: 6, paddingLeft: 18, borderLeftWidth: 2, borderLeftColor: C.line },
  step: { paddingBottom: 14, paddingLeft: 4 },
  node: { position: 'absolute', left: -25, top: 3, width: 12, height: 12, borderRadius: 6, borderWidth: 2, borderColor: '#fff' },
  nodeCur: { shadowColor: C.acc, shadowOpacity: 0.5, shadowRadius: 3, elevation: 2 },
  foot: { borderTopWidth: 1, borderTopColor: C.line, paddingTop: 10, marginTop: 2 },
});
