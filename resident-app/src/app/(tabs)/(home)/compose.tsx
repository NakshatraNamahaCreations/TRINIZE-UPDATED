import { useRouter } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, Pressable, StyleSheet, View } from 'react-native';
import { KindnessGuard } from '@/components/KindnessGuard';
import { useUI } from '@/components/Overlay';
import { Btn, Header, Icon, Input, Meta, Pill, Screen, Txt } from '@/components/ui';
import type { Tone } from '@/store/data';
import { LIVE } from '@/lib/api';
import { useAiConsent } from '@/lib/aiConsent';
import { rewriteLive } from '@/lib/live2';
import { rewrite, TONE_META, type Safety } from '@/store/logic';
import { useT } from '@/i18n';
import { useStore } from '@/store/store';
import { C } from '@/theme';

export default function Compose() {
  const router = useRouter();
  const { toast } = useUI();
  const { state, actions } = useStore();
  const askAi = useAiConsent();
  const { t } = useT();
  const [text, setText] = useState('');
  const [tone, setTone] = useState<Tone | null>(null);
  const [suggestion, setSuggestion] = useState<string | null>(null);
  const [guard, setGuard] = useState<Safety | null>(null);

  const tones = (Object.keys(state.ai.tones) as Tone[]).filter(tn => state.ai.tones[tn]);
  const toneOn = state.ai.toneRewrite && tones.length > 0;

  /** the instant on-phone rewrite shows first; the server's (GPT when connected) replaces it when it arrives */
  const suggest = (tn: Tone) => {
    const asked = text;
    const quick = rewrite(asked, tn);
    setSuggestion(quick);
    // only swap it in if the resident hasn't moved on to another tone or edited the draft meanwhile
    if (LIVE) rewriteLive(asked, tn).then(better => setSuggestion(cur => (cur === quick ? better : cur))).catch(() => {});
  };

  const pickTone = (tn: Tone) => {
    if (!text.trim()) { toast(t('compose.writeFirst'), 'create'); return; }
    setTone(tn);
    // picking a tone is the first time the draft could go to the outside AI: ask first, then suggest either way
    askAi(() => suggest(tn));
    actions.markTried('tone');
  };

  const publish = () => {
    if (!text.trim()) { toast(t('compose.nothing'), 'alert-circle'); return; }
    const safety = actions.checkPost(text);
    if (safety.level !== 'safe') { setGuard(safety); actions.markTried('guard'); return; }
    actions.publishPost(text);
    router.dismissTo('/discussions');
  };

  const guardRewrite = () => {
    const tn: Tone = tones.includes('Polite') ? 'Polite' : (tones[0] ?? 'Polite');
    setTone(tn);
    suggest(tn);
    setGuard(null);
  };

  const postHeld = () => {
    setGuard(null);
    actions.publishPost(text, true);
    router.dismissTo('/discussions');
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
      <Screen header={<Header title={t('compose.title')} back="/discussions" />}>
        <View style={{ padding: 14 }}>
          <Input
            multiline value={text} onChangeText={setText} style={{ minHeight: 110, textAlignVertical: 'top' }}
            placeholder={t('compose.placeholder')}
          />
          {toneOn ? (
            <>
              <View style={s.toneHead}>
                <Icon name="sparkles" size={14} color={C.ai} />
                <Txt w={700} style={{ fontSize: 12, color: C.ink2 }}>{t('compose.aiHead')}</Txt>
                <Pill tone="ai">{t('compose.suggestsOnly')}</Pill>
              </View>
              {tones.map(tn => (
                <Pressable key={tn} onPress={() => pickTone(tn)} style={[s.opt, tone === tn && s.optSel]}>
                  <Icon name={TONE_META[tn][0]} size={18} color={tone === tn ? C.acc : C.ink2} />
                  <Txt w={700} style={{ fontSize: 12.5, flex: 1 }}>{t(`tone.${tn}`)}
                    <Txt w={500} style={{ color: C.ink3, fontSize: 12.5 }}> — {t(`toneDesc.${tn}`)}</Txt>
                  </Txt>
                </Pressable>
              ))}
              {suggestion && (
                <View style={s.suggest}>
                  <Txt w={800} style={s.suggestLbl}>{t('compose.suggestion', { tone: tone ? t(`tone.${tone}`).toUpperCase() : '' })}</Txt>
                  <Txt style={{ fontSize: 12.5, lineHeight: 19 }}>{suggestion}</Txt>
                  <View style={{ flexDirection: 'row', gap: 8, marginTop: 9 }}>
                    <Btn variant="soft" label={t('compose.use')} onPress={() => { setText(suggestion); setSuggestion(null); }} />
                    <Btn variant="ghost" label={t('compose.keep')} onPress={() => setSuggestion(null)} />
                  </View>
                </View>
              )}
            </>
          ) : <Meta style={{ marginVertical: 10 }}>{t('compose.off')}</Meta>}
          <Btn icon="paper-plane-outline" label={t('compose.publish')} onPress={publish} style={{ marginTop: 14 }} />
          <Meta style={{ marginTop: 10, textAlign: 'center' }}>{t('compose.note')}</Meta>
        </View>
      </Screen>

      {/* the same "Hold on! Let's keep it positive" sheet as the assistant chat; posts also keep "post anyway" (held for review) */}
      <KindnessGuard safety={guard} onEdit={() => setGuard(null)} onRewrite={state.ai.toneRewrite ? guardRewrite : undefined}
        anyway={{ label: t('guard.anyway'), onPress: postHeld }} />
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  toneHead: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 12, marginBottom: 4 },
  opt: { flexDirection: 'row', alignItems: 'center', gap: 9, borderWidth: 1.5, borderColor: C.line, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, marginVertical: 4, backgroundColor: '#fff' },
  optSel: { borderColor: C.acc, backgroundColor: C.accBg },
  suggest: { borderWidth: 1, borderStyle: 'dashed', borderColor: '#C7CCF8', backgroundColor: C.aiBg, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, marginVertical: 8 },
  suggestLbl: { fontSize: 12, letterSpacing: 0.6, color: C.ai, marginBottom: 4 },
});
