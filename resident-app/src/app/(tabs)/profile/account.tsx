import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useUI } from '@/components/Overlay';
import { InfoRow } from '@/components/Settings';
import { Btn, Card, Header, IconTile, Meta, Screen, Sect, Txt } from '@/components/ui';
import { ApiError, LIVE } from '@/lib/api';
import { confirm } from '@/lib/confirm';
import { askDeletionLive, deletionLive, withdrawDeletionLive, type DeletionState } from '@/lib/live2';
import { dayMonth } from '@/lib/manager';
import { useT } from '@/i18n';
import { useAuth } from '@/store/auth';
import { ME } from '@/store/data';
import { useStore } from '@/store/store';
import { C } from '@/theme';
import { showPhone } from '@/lib/phone';

export default function Account() {
  const { t } = useT();
  const { phone, signOut } = useAuth();
  const { state, actions } = useStore();
  const { toast } = useUI();
  const mine = state.discussions.filter(d => d.by === ME.name);
  // held posts plus held replies — a reply can be held on someone else's thread
  const heldReplies = state.discussions.reduce((n, d) => n + (d.thread ?? []).filter(r => r.by === ME.name && r.held).length, 0);
  const held = mine.filter(d => d.state === 'held').length + heldReplies;
  const removed = mine.filter(d => d.state === 'hidden').length;

  // store rules: deletion must be possible to ask for inside the app. Connected, the request goes to the society admin,
  // who approves it (then the account is erased) or declines it; the demo build keeps everything on the phone and erases it here.
  const [request, setRequest] = useState<DeletionState | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (LIVE) deletionLive().then(setRequest).catch(() => setRequest({ state: 'none' })); }, []);
  const failed = (e: unknown) => toast(e instanceof ApiError ? e.message : t('live.failed'), 'alert-circle');
  const ask = () => confirm(t('acc.req.t'), t('acc.req.b'), t('acc.req.send'), t('common.cancel'), () => {
    setBusy(true);
    askDeletionLive().then(r => { setRequest(r); toast(t('acc.req.sent'), 'paper-plane'); }).catch(failed).finally(() => setBusy(false));
  });
  const withdraw = () => {
    setBusy(true);
    withdrawDeletionLive().then(() => { setRequest({ state: 'none' }); toast(t('acc.req.withdrawn'), 'checkmark-circle'); }).catch(failed).finally(() => setBusy(false));
  };
  const del = () => confirm(t('acc.delete.t'), t('acc.delete.b'), t('acc.delete.ok'), t('common.cancel'), () => {
    // if the server refused, nothing was deleted: stay signed in, the reason is already on screen
    void actions.deleteAccount().then(done => {
      if (!done) return;
      signOut();
      toast(t('acc.delete.done'), 'trash');
    });
  });

  return (
    <Screen header={<Header title={t('profile.account')} back="/profile" />}>
      <Card style={s.status}>
        <IconTile name="checkmark-circle" size={46} radius={23} bg="#fff" fg={C.good} />
        <View style={{ flex: 1 }}>
          <Txt w={800} style={{ fontSize: 16, color: C.good }}>{t('acc.active')}</Txt>
          <Txt style={{ fontSize: 12, color: C.ink2, marginTop: 2, lineHeight: 17 }}>{t('acc.activeB')}</Txt>
        </View>
      </Card>

      <Sect title={t('acc.verification')} />
      <Card delay={60} style={{ paddingVertical: 2 }}>
        <InfoRow label={t('acc.phone')} value={phone ? showPhone(phone) : '—'} />
        <InfoRow label={t('acc.phoneOk')} value="OTP" ok />
        <InfoRow label={t('acc.unit')} value={ME.unit} />
        <InfoRow label={t('acc.unitOk')} value={ME.flat} ok />
        <InfoRow label={t('acc.role')} value={t('role.Owner')} />
        <InfoRow label={t('acc.since')} value={t('acc.sinceVal')} last />
      </Card>

      <Sect title={t('acc.standing')} />
      <Card delay={120} style={{ paddingVertical: 2 }}>
        <InfoRow label={t('acc.held')} value={String(held)} />
        <InfoRow label={t('acc.warnings')} value="0" />
        <InfoRow label={t('acc.removed')} value={String(removed)} last />
      </Card>
      <Meta style={{ paddingHorizontal: 18, paddingTop: 6, textAlign: 'center' }}>{t('acc.standingNote')}</Meta>
      <Meta style={{ paddingHorizontal: 18, paddingTop: 4, textAlign: 'center' }}>{t('acc.help')}</Meta>

      <Sect title={t('acc.delete.sect')} />
      {!LIVE ? <>
        <Meta style={{ paddingHorizontal: 18, paddingBottom: 4 }}>{t('acc.delete.s')}</Meta>
        <Btn full variant="danger" icon="trash-outline" label={t('acc.delete.ok')} onPress={del} />
      </> : request?.state === 'pending' ? <>
        <Card style={s.waiting}>
          <IconTile name="time-outline" size={40} radius={20} bg="#fff" fg={C.warn} />
          <View style={{ flex: 1 }}>
            <Txt w={800} style={{ fontSize: 14, color: C.warn }}>{t('acc.req.pending', { date: dayMonth(request.requestedAt) })}</Txt>
            <Txt style={{ fontSize: 12, color: C.ink2, marginTop: 2, lineHeight: 17 }}>{t('acc.req.pendingB')}</Txt>
          </View>
        </Card>
        <Btn full variant="ghost" icon="arrow-undo-outline" label={t('acc.req.withdraw')} onPress={withdraw} disabled={busy} />
      </> : <>
        {request?.state === 'declined' && (
          <Card style={s.declined}>
            <Txt w={800} style={{ fontSize: 13.5, color: C.bad }}>{t('acc.req.declined')}</Txt>
            {!!request.message && <Txt style={{ fontSize: 12.5, color: C.ink2, marginTop: 3, lineHeight: 18 }}>“{request.message}”</Txt>}
          </Card>
        )}
        <Meta style={{ paddingHorizontal: 18, paddingBottom: 4 }}>{t('acc.req.s')}</Meta>
        <Btn full variant="danger" icon="trash-outline" label={t('acc.req.ok')} onPress={ask} disabled={busy || request === null} />
      </>}
    </Screen>
  );
}

const s = StyleSheet.create({
  status: { flexDirection: 'row', gap: 12, alignItems: 'center', backgroundColor: C.goodBg, borderColor: '#BBE7D2' },
  waiting: { flexDirection: 'row', gap: 12, alignItems: 'center', backgroundColor: C.warnBg, borderColor: '#F5D9A8' },
  declined: { backgroundColor: C.badBg, borderColor: '#F5C2C0' },
});
