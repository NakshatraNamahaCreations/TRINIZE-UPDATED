import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { KeyboardAvoidingView, Linking, Pressable, ScrollView, StyleSheet, View, type ScrollViewInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useUI } from '@/components/Overlay';
import { ago, Avatar, PageTop } from '@/components/vpm/Kit';
import { EmptyState, Icon, Input, Meta, Txt, type IconName } from '@/components/ui';
import { useT } from '@/i18n';
import { ApiError } from '@/lib/api';
import { useFocusEffect } from '@/lib/refresh';
import { convo, draftReply, replyConvo, setConvoStatus, type Convo, type ConvoMsg } from '@/lib/vpm';
import { C } from '@/theme';

/** One resident's conversation with the office, answered by the property manager — with a drafted reply, a request made from it, or done. */
export default function VpmConversation() {
  const { aid, id } = useLocalSearchParams<{ aid: string; id: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { t } = useT();
  const { toast } = useUI();
  const [c, setC] = useState<(Convo & { messages: ConvoMsg[] }) | null>(null);
  const [missing, setMissing] = useState(false);
  const [text, setText] = useState('');
  const [drafting, setDrafting] = useState(false);
  const scroll = useRef<ScrollViewInstance>(null);
  const fail = (e: unknown) => toast(e instanceof ApiError ? e.message : t('live.failed'), 'alert-circle');

  useFocusEffect(useCallback(() => {
    const load = () => { convo(aid, id).then(setC).catch(() => setMissing(true)); };
    load();
    const h = setInterval(load, 10000); // the resident may write while this is open
    return () => clearInterval(h);
  }, [aid, id]));

  const send = async () => {
    const v = text.trim();
    if (!v) return;
    setText('');
    try { setC(await replyConvo(aid, id, v)); } catch (e) { setText(v); fail(e); }
  };
  const toggle = async () => {
    if (!c) return;
    try {
      setC(await setConvoStatus(aid, id, c.status === 'Open' ? 'Closed' : 'Open'));
      toast(t(c.status === 'Open' ? 'pm.m.closed' : 'pm.m.reopened'), 'checkmark-circle');
    } catch (e) { fail(e); }
  };
  const lastResident = [...(c?.messages ?? [])].reverse().find(m => m.from === 'resident');
  /** a reply drafted from what the resident wrote, put in the box to edit — never sent by itself */
  const suggest = async () => {
    if (!c || drafting) return;
    setDrafting(true);
    try {
      const d = await draftReply(aid, `Write the office's answer to a resident. Address it to ${c.resident}${c.unit ? ' of flat ' + c.unit : ''}, and sign it from the society office — never from the resident. `
        + `Their message, on the subject "${c.subject}", was: "${lastResident?.text ?? c.preview}". Acknowledge what they asked and say what happens next; where a fact is not known, leave it in [square brackets] to fill in.`);
      setText(d.body);
      toast(t('pm.m.suggested'), 'sparkles');
    } catch (e) { fail(e); } finally { setDrafting(false); }
  };
  const logIt = () => c && router.push({
    pathname: '/manage/log',
    params: { aid, title: c.subject, details: lastResident?.text ?? '', resident: c.resident, ...(c.userId ? { reporterId: c.userId } : {}), ...(c.unitId ? { unitId: c.unitId } : {}), ...(c.unit ? { unit: c.unit } : {}) },
  });

  const actions: { icon: IconName; label: string; onPress: () => void; busy?: boolean }[] = c ? [
    { icon: 'sparkles-outline', label: drafting ? t('pm.m.drafting') : t('pm.m.suggest'), onPress: () => void suggest(), busy: drafting },
    { icon: 'file-tray-outline', label: t('pm.m.log'), onPress: logIt },
    { icon: c.status === 'Open' ? 'checkmark' : 'refresh', label: t(c.status === 'Open' ? 'pm.m.markDone' : 'mgr.m.reopen'), onPress: () => void toggle() },
  ] : [];

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: C.bg }} behavior="padding">
      <PageTop title={c?.resident ?? t('mgr.m.title')} onBack={() => (router.canGoBack() ? router.back() : router.navigate('/manage/messages'))}>
        <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          {!!c && <Avatar name={c.resident} size={38} />}
          <View style={{ flex: 1 }}>
            <Txt w={800} style={{ fontSize: 16 }} numberOfLines={1} accessibilityRole="header">{c?.resident ?? t('mgr.m.title')}</Txt>
            {!!c && <Meta style={{ fontSize: 13 }} numberOfLines={1}>{[c.unit, c.subject].filter(Boolean).join(' · ')}</Meta>}
          </View>
          {!!c?.phone && (
            <Pressable onPress={() => void Linking.openURL('tel:' + c.phone)} hitSlop={10} accessibilityRole="button" accessibilityLabel={t('pm.callName', { name: c.resident })} style={s.call}>
              <Icon name="call-outline" size={21} color={C.ink} />
            </Pressable>
          )}
        </View>
      </PageTop>
      {missing ? <EmptyState icon="alert-circle-outline" title={t('msg.missing')} /> : (
        <>
          <ScrollView ref={scroll} contentContainerStyle={{ padding: 14, paddingBottom: 20 }} onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: false })} keyboardShouldPersistTaps="handled">
            {c?.status === 'Closed' && (
              <View style={s.banner}><Icon name="checkmark-done" size={16} color={C.good} /><Txt w={600} style={{ fontSize: 13, color: C.good, flex: 1 }}>{t('pm.m.isDone')}</Txt></View>
            )}
            {(c?.messages ?? []).map(m => {
              const mine = m.from === 'staff';
              return (
                <View key={m.id} style={[s.msg, mine ? s.mine : s.theirs]}>
                  {mine && <Txt w={700} style={{ fontSize: 12, color: 'rgba(255,255,255,.85)', marginBottom: 2 }}>{m.by}</Txt>}
                  <Txt style={{ fontSize: 15, lineHeight: 22, color: mine ? '#fff' : C.ink }}>{m.text}</Txt>
                  {!!m.attachmentUrl && (
                    <Pressable onPress={() => Linking.openURL(m.attachmentUrl!)} accessibilityRole="link" style={s.file}>
                      <Icon name="attach" size={15} color={mine ? '#fff' : C.acc} />
                      <Txt w={700} style={{ fontSize: 12.5, color: mine ? '#fff' : C.acc }}>{t('msg.attachment')}</Txt>
                    </Pressable>
                  )}
                  <Txt style={{ fontSize: 12, marginTop: 4, color: mine ? 'rgba(255,255,255,.8)' : C.ink3 }}>{ago(m.at, t)}{mine && m.readAt ? ' · ' + t('msg.seen') : ''}</Txt>
                </View>
              );
            })}
          </ScrollView>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.acts} keyboardShouldPersistTaps="handled" style={{ flexGrow: 0 }}>
            {actions.map(a => (
              <Pressable key={a.label} onPress={a.onPress} disabled={a.busy} accessibilityRole="button" style={({ pressed }) => [s.act, (pressed || a.busy) && { opacity: 0.7 }]}>
                <Icon name={a.icon} size={16} color={C.ink} /><Txt w={700} style={{ fontSize: 14 }}>{a.label}</Txt>
              </Pressable>
            ))}
          </ScrollView>
          <View style={[s.bar, { paddingBottom: 10 + insets.bottom }]}>
            <Input value={text} onChangeText={setText} placeholder={c ? t('pm.m.replyTo', { name: c.resident.split(' ')[0] ?? '' }) : t('msg.replyPh')} maxLength={4000} multiline
              style={s.input} accessibilityLabel={t('msg.replyPh')} />
            <Pressable onPress={send} accessibilityRole="button" accessibilityLabel={t('msg.send')} style={[s.send, !text.trim() && { opacity: 0.45 }]}><Icon name="send" size={19} color="#fff" /></Pressable>
          </View>
        </>
      )}
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  call: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center' },
  banner: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: C.goodBg, borderRadius: 12, padding: 10, marginBottom: 6 },
  msg: { maxWidth: '84%', paddingVertical: 10, paddingHorizontal: 14, borderRadius: 18, marginTop: 10 },
  mine: { alignSelf: 'flex-end', backgroundColor: '#5B34D6', borderBottomRightRadius: 6 },
  theirs: { alignSelf: 'flex-start', backgroundColor: '#fff', borderWidth: 1, borderColor: C.line, borderBottomLeftRadius: 6 },
  file: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 6 },
  acts: { gap: 8, paddingHorizontal: 14, paddingVertical: 8 },
  act: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#fff', borderWidth: 1, borderColor: C.line, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 9 },
  bar: { flexDirection: 'row', alignItems: 'flex-end', gap: 10, paddingHorizontal: 12, paddingTop: 8, backgroundColor: C.bg },
  input: { flex: 1, borderRadius: 24, paddingHorizontal: 16, paddingVertical: 11, maxHeight: 120, backgroundColor: '#fff' },
  send: { width: 48, height: 48, borderRadius: 24, backgroundColor: '#5B34D6', alignItems: 'center', justifyContent: 'center' },
});
