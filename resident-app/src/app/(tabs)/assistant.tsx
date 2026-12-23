import { useRouter, type Href } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Animated, Image, Keyboard, KeyboardAvoidingView, Linking, Pressable, ScrollView, StyleSheet, TextInput, View, type ScrollViewInstance, type TextInputInstance } from 'react-native';
import { useUI } from '@/components/Overlay';
import { Btn, Header, Icon, Meta, Pill, Txt } from '@/components/ui';
import { useT, type Key } from '@/i18n';
import { ApiError, LIVE } from '@/lib/api';
import { KindnessGuard } from '@/components/KindnessGuard';
import { askOffice, fetchAssistantHistory, type HistoryItem } from '@/lib/live';
import { rewriteLive } from '@/lib/live2';
import { useAiConsent } from '@/lib/aiConsent';
import { ImagePicker } from '@/lib/native';
import { ME, type IssueDraft, type Tone } from '@/store/data';
import { CHIP_FORM, CHIP_PHOTO, rewrite, type Safety } from '@/store/logic';
import { useStore } from '@/store/store';
import { C, font } from '@/theme';

function TypingDots() {
  const { t } = useT();
  const [dots] = useState(() => [0, 1, 2].map(() => new Animated.Value(0.3)));
  useEffect(() => {
    const loops = dots.map((v, i) => Animated.loop(Animated.sequence([
      Animated.delay(i * 150),
      Animated.timing(v, { toValue: 1, duration: 300, useNativeDriver: true }),
      Animated.timing(v, { toValue: 0.3, duration: 300, useNativeDriver: true }),
      Animated.delay(300 - i * 150),
    ])));
    loops.forEach(l => l.start());
    return () => loops.forEach(l => l.stop());
  }, [dots]);
  return (
    <View style={[s.msg, s.ai, { flexDirection: 'row', gap: 4, paddingVertical: 14 }]} accessibilityLabel={t('ai.typingA11y')}>
      {dots.map((v, i) => <Animated.View key={i} style={[s.dot, { opacity: v, transform: [{ translateY: v.interpolate({ inputRange: [0.3, 1], outputRange: [0, -3] }) }] }]} />)}
    </View>
  );
}

function IssuePreview({ d, creating, onConfirm, onCancel }: { d: IssueDraft; creating: boolean; onConfirm: () => void; onCancel: () => void }) {
  const { t, tx } = useT();
  // values are the draft's own words; only the field labels and urgency level are translated
  const rows: [Key, string][] = [['ai.f.title', d.title], ['ai.f.cat', d.cat], ['ai.f.loc', d.loc], ['ai.f.urg', tx('pri', d.pri)]];
  return (
    <View style={s.prev}>
      <Txt w={800} style={s.prevH}>{t('ai.preview')}</Txt>
      {rows.map(([k, v]) => (
        <View key={k} style={s.prevRow}>
          <Txt style={{ fontSize: 12, color: C.ink2 }}>{t(k)}</Txt>
          <View style={s.prevVal}>
            <Txt w={700} style={{ fontSize: 12, textAlign: 'right', flexShrink: 1 }}>{v}</Txt>
            {k === 'ai.f.cat' && <Pill tone="ai">{t('ai.suggested')}</Pill>}
          </View>
        </View>
      ))}
      {!!d.photo && <Image source={{ uri: d.photo }} style={s.prevPhoto} resizeMode="cover" accessibilityLabel={t('ai.f.photo')} />}
      <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
        <Btn label={t(creating ? 'ai.creating' : 'ai.create')} onPress={onConfirm} disabled={creating} />
        <Btn variant="ghost" label={t('common.cancel')} onPress={onCancel} disabled={creating} />
      </View>
      <Meta style={{ marginTop: 8 }}>{t('ai.previewNote')}</Meta>
    </View>
  );
}

export default function Assistant() {
  const router = useRouter();
  const { state, actions } = useStore();
  const { t } = useT();
  const { toast } = useUI();
  const askAi = useAiConsent();
  const c = state.chat;
  const [input, setInput] = useState('');
  const [passed, setPassed] = useState<Record<number, boolean>>({});
  const scroll = useRef<ScrollViewInstance>(null);
  const field = useRef<TextInputInstance>(null);
  /** what the safety check said about the message the resident tried to send — it stays in the box, unsent */
  const [guard, setGuard] = useState<Safety | null>(null);
  const tones = (Object.keys(state.ai.tones) as Tone[]).filter(tn => state.ai.tones[tn]);
  const canRewrite = state.ai.toneRewrite && tones.length > 0;

  // what the server holds from before this phone's log began, oldest first, fetched a page at a time
  const since = c.startedAt;
  const [hist, setHist] = useState<{ since: string; items: HistoryItem[]; cursor: string | null }>({ since: '', items: [], cursor: null });
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const view = useRef({ y: 0, height: 0, prepended: false });
  // a cleared chat starts a new log: pages fetched for the old one no longer apply
  const { items: earlier, cursor } = hist.since === since ? hist : { items: [], cursor: null };
  useEffect(() => {
    if (!LIVE) return;
    let live = true;
    // the first page arrives while the newest message is in view, so the list simply stays at the bottom
    fetchAssistantHistory({ before: since }).then(p => { if (live) setHist({ since, items: [...p.items].reverse(), cursor: p.nextCursor }); }).catch(() => {});
    return () => { live = false; };
  }, [since]);
  const loadEarlier = async () => {
    if (!cursor || loadingEarlier) return;
    setLoadingEarlier(true);
    try {
      const p = await fetchAssistantHistory({ cursor });
      view.current.prepended = p.items.length > 0; // older messages go on top: hold the place being read
      setHist(h => (h.since === since ? { since, items: [...[...p.items].reverse(), ...h.items], cursor: p.nextCursor } : h));
    } catch (e) {
      toast(e instanceof ApiError ? e.message : t('live.failed'), 'alert-circle');
    } finally {
      setLoadingEarlier(false);
    }
  };

  // the keyboard shrinks the log from below, so keep the latest message in view
  useEffect(() => {
    const sub = Keyboard.addListener('keyboardDidShow', () => scroll.current?.scrollToEnd({ animated: true }));
    return () => sub.remove();
  }, []);

  const pickPhoto = async () => {
    if (!ImagePicker) { toast(t('issue.photoUnavailable'), 'image'); return; }
    try {
      // the system photo picker needs no media permission on current Android / iOS
      const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.6 });
      if (!res.canceled) actions.attachChatPhoto(res.assets[0].uri);
    } catch {
      toast(t('issue.photoDenied'), 'image');
    }
  };

  const handle = (text: string, onFlagged?: (verdict: Safety) => void) => {
    const low = text.trim().toLowerCase();
    if (low === 'open the directory') { router.navigate('/directory'); return; }
    if (low === 'open my issues') { router.navigate('/issues'); return; }
    if (text === CHIP_PHOTO) { pickPhoto(); return; }
    if (text === CHIP_FORM) { actions.sendChat('Start over'); router.navigate('/issues/new'); return; }
    // the first question asks whether the outside AI may be used — answered either way, the question then goes
    askAi(() => actions.sendChat(text, onFlagged));
  };
  const call = (label: string, phone: string) =>
    Linking.openURL('tel:' + phone).catch(() => toast(t('dir.cantCall', { name: label }), 'call'));
  /** the question that an answer at `index` was for */
  const askedBefore = (index: number) => { for (let n = index - 1; n >= 0; n--) { const m = c.log[n]; if (m?.who === 'me') return m.text; } return ''; };
  const passOn = async (index: number) => {
    const question = askedBefore(index);
    if (!question || passed[index]) return;
    setPassed(p => ({ ...p, [index]: true }));
    try { await askOffice(question); toast(t('ai.askedOffice'), 'checkmark-circle'); }
    catch (e) { setPassed(p => ({ ...p, [index]: false })); toast(e instanceof ApiError ? e.message : t('live.failed'), 'alert-circle'); }
  };
  const send = () => {
    const v = input.trim();
    if (!v || c.busy) return;
    // typed words are checked before they leave the phone; the chips are the app's own words
    const safety = actions.checkPost(v);
    if (safety.level !== 'safe') { Keyboard.dismiss(); setGuard(safety); actions.markTried('guard'); return; }
    setInput('');
    // the server checks again — including tone, in every language — and may turn it back: same popup, text back in the box
    handle(v, verdict => { setInput(v); Keyboard.dismiss(); setGuard(verdict); });
  };
  /** "Edit myself": the text stays in the box for the resident to change */
  const editMyself = () => { setGuard(null); setTimeout(() => field.current?.focus(), 350); };
  /** "Help me rewrite": the on-phone rewrite fills the box at once; the server's replaces it if it arrives before they edit */
  const rewriteForMe = () => {
    const asked = input.trim();
    const tn: Tone = tones.includes('Polite') ? 'Polite' : (tones[0] ?? 'Polite');
    const quick = rewrite(asked, tn);
    setInput(quick);
    setGuard(null);
    if (LIVE) rewriteLive(asked, tn).then(better => setInput(cur => (cur === quick ? better : cur))).catch(() => {});
    setTimeout(() => field.current?.focus(), 350);
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: C.bg }} behavior="padding">
      <Header bell title={
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <View style={s.avatar}><Icon name="sparkles" size={15} color={C.ai} /></View>
          <Txt w={800} style={{ fontSize: 15 }} numberOfLines={1}>{t('ai.title')}</Txt>
          <Pill tone={c.busy ? 'ai' : 'good'}>{t(c.busy ? 'ai.typing' : 'ai.online')}</Pill>
        </View>
      } />
      <ScrollView
        ref={scroll}
        style={{ flex: 1 }}
        contentContainerStyle={s.log}
        keyboardShouldPersistTaps="handled"
        onScroll={e => { view.current.y = e.nativeEvent.contentOffset.y; }}
        scrollEventThrottle={32}
        onContentSizeChange={(_, h) => {
          const v = view.current;
          if (v.prepended) { v.prepended = false; scroll.current?.scrollTo({ y: v.y + h - v.height, animated: false }); }
          else scroll.current?.scrollToEnd({ animated: true });
          v.height = h;
        }}
      >
        {!!cursor && (
          <Pressable onPress={loadEarlier} disabled={loadingEarlier} accessibilityRole="button" style={({ pressed }) => [s.earlierBtn, (pressed || loadingEarlier) && { opacity: 0.6 }]}>
            <Icon name="time-outline" size={14} color={C.ai} />
            <Txt w={700} style={{ fontSize: 12, color: C.ai }}>{t(loadingEarlier ? 'ai.loadingEarlier' : 'ai.loadEarlier')}</Txt>
          </Pressable>
        )}
        {earlier.map(m => m.role === 'user'
          ? <View key={m.id} style={[s.msg, s.me]}><Txt style={{ color: '#fff', fontSize: 13, lineHeight: 19 }}>{m.text}</Txt></View>
          : (
            <View key={m.id} style={[s.msg, s.ai]}>
              <Txt style={{ fontSize: 13, lineHeight: 19 }}>{m.text}</Txt>
              {!!m.source && <SourceLine src={m.source} />}
            </View>
          ))}
        {c.log.map((m, i) => {
          if (m.who === 'me') return <View key={i} style={[s.msg, s.me]}><Txt style={{ color: '#fff', fontSize: 13, lineHeight: 19 }}>{m.text}</Txt></View>;
          if (m.who === 'preview') return <IssuePreview key={i} d={m.draft} creating={c.creating} onConfirm={actions.confirmIssue} onCancel={actions.cancelIssue} />;
          const last = i === c.log.length - 1 && !c.busy;
          return (
            <View key={i} style={{ gap: 8 }}>
              {m.sos && (
                // first, above the reply, and largest: one tap to the SOS screen (QA A-06), which alerts the security team at the gate
                // someone stuck in a lift: the button raises the "Stuck in lift" alert straight away (test report B08)
                <Pressable onPress={() => router.navigate(m.sosKind ? { pathname: '/emergency', params: { raise: m.sosKind } } : '/emergency')} accessibilityRole="button" accessibilityLabel={t(m.sosKind ? 'ai.sosLift' : 'ai.sos')}
                  style={({ pressed }) => [s.sosBtn, pressed && { opacity: 0.85 }]}>
                  <Icon name="alert-circle" size={22} color="#fff" />
                  <View style={{ flex: 1 }}>
                    <Txt w={800} style={{ fontSize: 15, color: '#fff' }}>{t(m.sosKind ? 'ai.sosLift' : 'ai.sos')}</Txt>
                    <Txt style={{ fontSize: 12, color: 'rgba(255,255,255,.9)' }}>{t('ai.sosSub')}</Txt>
                  </View>
                  <Icon name="chevron-forward" size={18} color="#fff" />
                </Pressable>
              )}
              <View style={[s.msg, s.ai]}>
                {/* the greeting is written for whoever is signed in, in their language (an older phone may still hold the demo "Hi Ananya!") */}
                <Txt style={{ fontSize: 13, lineHeight: 19 }}>{m.welcome || (i === 0 && m.text.startsWith('Hi Ananya! I')) ? t('ai.welcome', { name: ME.first ? ' ' + ME.first : '' }) : m.text}</Txt>
                {m.src && <SourceLine src={m.src} />}
                {/* a server answer can be rated once; the office sees the rating, the question and the answer — not who rated it */}
                {!!m.ask && (
                  <View style={s.rate}>
                    {m.rated ? (
                      <Txt style={{ fontSize: 11.5, color: C.ink3, flex: 1 }}>{t('ai.rated')}</Txt>
                    ) : (
                      <>
                        <Txt style={{ fontSize: 11.5, color: C.ink3, flex: 1 }}>{t('ai.helpful')}</Txt>
                        {(['up', 'down'] as const).map(r => (
                          <Pressable key={r} onPress={() => actions.rateAnswer(i, r)} hitSlop={8} accessibilityRole="button" accessibilityLabel={t(r === 'up' ? 'ai.rateUp' : 'ai.rateDown')}
                            style={({ pressed }) => [s.rateBtn, pressed && { backgroundColor: C.aiBg }]}>
                            <Icon name={r === 'up' ? 'thumbs-up-outline' : 'thumbs-down-outline'} size={15} color={C.ink2} />
                          </Pressable>
                        ))}
                      </>
                    )}
                  </View>
                )}
              </View>
              {!!m.calls?.length && (
                <View style={s.calls}>
                  {m.calls.map(([label, phone]) => (
                    <Pressable key={phone} onPress={() => call(label, phone)} accessibilityRole="button" accessibilityLabel={t('dir.call', { name: label })}
                      style={({ pressed }) => [s.callBtn, pressed && { opacity: 0.8 }]}>
                      <Icon name="call" size={16} color="#fff" />
                      <Txt w={800} style={{ fontSize: 13, color: '#fff' }}>{label}</Txt>
                    </Pressable>
                  ))}
                </View>
              )}
              {!!m.link && (
                <Pressable onPress={() => router.navigate(fromAssistant(m.link!.href as Href))} accessibilityRole="button" style={({ pressed }) => [s.linkBtn, pressed && { opacity: 0.8 }]}>
                  <Txt w={800} style={{ fontSize: 13, color: '#fff' }}>{m.link.label}</Txt>
                  <Icon name="arrow-forward" size={15} color="#fff" />
                </Pressable>
              )}
              {m.offer === 'ask_office' && (
                <Pressable onPress={() => passOn(i)} disabled={!!passed[i]} accessibilityRole="button" style={({ pressed }) => [s.offerBtn, (pressed || passed[i]) && { opacity: 0.6 }]}>
                  <Icon name={passed[i] ? 'checkmark-circle' : 'paper-plane-outline'} size={15} color={C.ai} />
                  <Txt w={800} style={{ fontSize: 13, color: C.ai }}>{t(passed[i] ? 'ai.askedOffice' : 'ai.askOffice')}</Txt>
                </Pressable>
              )}
              {last && m.chips && (
                <View style={s.chips}>
                  {m.chips.map(ch => (
                    <Pressable key={ch} onPress={() => handle(ch)} style={({ pressed }) => [s.chip, pressed && { opacity: 0.7 }]}>
                      <Txt w={700} style={{ fontSize: 12, color: C.ai }}>{ch}</Txt>
                    </Pressable>
                  ))}
                </View>
              )}
            </View>
          );
        })}
        {c.busy && <TypingDots />}
      </ScrollView>
      <View style={s.inRow}>
        <TextInput
          ref={field}
          style={[s.in, c.busy && { backgroundColor: '#F4F6FA' }]}
          value={input} onChangeText={setInput} onSubmitEditing={send}
          placeholder={t('ai.placeholder')} placeholderTextColor={C.ink3}
          editable={!c.busy} maxLength={2000} returnKeyType="send" submitBehavior="submit"
        />
        <Pressable onPress={send} disabled={c.busy} accessibilityLabel={t('ai.send')} style={[s.sendBtn, c.busy && { opacity: 0.5 }]}>
          <Icon name="send" size={17} color="#fff" style={{ marginLeft: 2 }} />
        </Pressable>
      </View>
      <KindnessGuard safety={guard} onEdit={editMyself} onRewrite={canRewrite ? rewriteForMe : undefined} />
    </KeyboardAvoidingView>
  );
}

/**
 * "Source: Announcement AN-118" opens that notice; a live record opens its screen (QA A-13). A handbook passage
 * has no screen of its own, so its source is plain text rather than a link that does nothing.
 */
/** a screen opened from a reply comes back to the chat, not to the top of its own tab */
function fromAssistant(href: Href): Href {
  return typeof href === 'string' ? ({ pathname: href, params: { from: '/assistant' } } as Href) : href;
}

function sourceHref(src: string): Href | null {
  const an = /Announcement (AN-\d+)/.exec(src);
  if (an) return `/announcements/${an[1]}` as Href;
  if (/^Upcoming events/.test(src)) return '/events';
  if (/^Open polls/.test(src)) return '/polls';
  if (/^Your issues/.test(src)) return '/issues';
  if (/^Your (dues|payments)/.test(src)) return '/dues';
  if (/^Your visitors/.test(src)) return '/gate';
  if (/^Emergency contacts/.test(src)) return '/emergency';
  return null;
}
function SourceLine({ src }: { src: string }) {
  const { tr, t } = useT();
  const router = useRouter();
  const href = sourceHref(src);
  const line = (
    <>
      <Icon name="document-text-outline" size={13} color={C.ink3} style={{ marginTop: 1 }} />
      <Txt style={{ fontSize: 12, color: C.ink3, flex: 1 }}>{tr('ai.source', { src: <Txt w={700} style={{ fontSize: 12, color: href ? C.ai : C.ink2, textDecorationLine: href ? 'underline' : 'none' }}>{src}</Txt> })}</Txt>
      {href && <Icon name="chevron-forward" size={13} color={C.ai} style={{ marginTop: 1 }} />}
    </>
  );
  return href
    ? <Pressable onPress={() => router.navigate(fromAssistant(href))} accessibilityRole="link" accessibilityLabel={t('ai.openSource', { src })} hitSlop={6} style={({ pressed }) => [s.src, pressed && { opacity: 0.6 }]}>{line}</Pressable>
    : <View style={s.src}>{line}</View>;
}

const s = StyleSheet.create({
  avatar: { width: 28, height: 28, borderRadius: 14, backgroundColor: C.aiBg, alignItems: 'center', justifyContent: 'center' },
  log: { paddingVertical: 12, paddingHorizontal: 14, gap: 10 },
  msg: { maxWidth: '84%', paddingVertical: 9, paddingHorizontal: 13, borderRadius: 16 },
  ai: { backgroundColor: '#fff', borderWidth: 1, borderColor: C.line, borderBottomLeftRadius: 6, alignSelf: 'flex-start' },
  me: { backgroundColor: C.ai, borderBottomRightRadius: 6, alignSelf: 'flex-end' },
  src: { flexDirection: 'row', gap: 5, marginTop: 7, paddingTop: 7, borderTopWidth: 1, borderStyle: 'dashed', borderTopColor: C.line },
  rate: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 8, paddingTop: 7, borderTopWidth: 1, borderTopColor: C.line },
  rateBtn: { width: 30, height: 30, borderRadius: 15, borderWidth: 1, borderColor: C.line, alignItems: 'center', justifyContent: 'center' },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: C.ink3 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  earlierBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'center', backgroundColor: C.aiBg, borderRadius: 999, paddingHorizontal: 14, minHeight: 36 },
  chip: { backgroundColor: C.aiBg, borderWidth: 1, borderColor: '#D8DCFB', borderRadius: 999, paddingHorizontal: 12, paddingVertical: 8 },
  prev: { borderWidth: 1.5, borderColor: C.ai, borderRadius: 14, padding: 12, backgroundColor: C.aiBg, alignSelf: 'flex-start', maxWidth: '90%', minWidth: '80%' },
  prevH: { fontSize: 12, letterSpacing: 0.8, color: C.ai, marginBottom: 8 },
  prevRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 10, paddingVertical: 3 },
  prevPhoto: { width: '100%', height: 130, borderRadius: 10, marginTop: 8, backgroundColor: C.dimBg },
  calls: { gap: 6, alignSelf: 'stretch', maxWidth: '84%' },
  callBtn: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: C.bad, borderRadius: 12, paddingHorizontal: 14, minHeight: 48 },
  sosBtn: { flexDirection: 'row', alignItems: 'center', gap: 12, alignSelf: 'stretch', maxWidth: '84%', backgroundColor: '#B42318', borderRadius: 14, paddingHorizontal: 16, paddingVertical: 12, minHeight: 60 },
  linkBtn: { flexDirection: 'row', alignItems: 'center', gap: 8, alignSelf: 'flex-start', backgroundColor: C.ai, borderRadius: 12, paddingHorizontal: 14, minHeight: 44 },
  offerBtn: { flexDirection: 'row', alignItems: 'center', gap: 8, alignSelf: 'flex-start', backgroundColor: '#fff', borderWidth: 1.5, borderColor: C.ai, borderRadius: 12, paddingHorizontal: 14, minHeight: 44, maxWidth: '90%' },
  prevVal: { flexDirection: 'row', gap: 4, alignItems: 'center', flex: 1, justifyContent: 'flex-end' },
  inRow: { flexDirection: 'row', gap: 8, paddingVertical: 10, paddingHorizontal: 14, borderTopWidth: 1, borderTopColor: C.line, backgroundColor: '#fff' },
  in: { flex: 1, borderWidth: 1, borderColor: C.line, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 9, fontSize: 14, color: C.ink, ...font(400) },
  sendBtn: { width: 42, height: 42, borderRadius: 21, backgroundColor: C.ai, alignItems: 'center', justifyContent: 'center' },
});
