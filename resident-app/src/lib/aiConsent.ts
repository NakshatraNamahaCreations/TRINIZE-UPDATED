import { useT } from '@/i18n';
import { LIVE } from '@/lib/api';
import { confirm } from '@/lib/confirm';
import { useStore } from '@/store/store';

/**
 * Before a resident's words first go to the outside AI (OpenAI), ask them — once (App Store guideline 5.1.2(i)).
 * Either answer lets what they were doing go ahead: "Not now" means the server answers from rules and sends nothing out.
 * Profile → Privacy changes the answer later. The server enforces it too (backend lib/community.ts aiFor).
 */
export function useAiConsent() {
  const { state, actions } = useStore();
  const { t } = useT();
  return (then: () => void) => {
    if (!LIVE || !state.ai.connected || state.settings.privacy.ai || state.aiAsked) { then(); return; }
    confirm(t('aiok.t'), t('aiok.b'), t('aiok.allow'), t('aiok.no'),
      () => { actions.chooseAi(true).finally(then); },
      { tone: 'primary', icon: 'sparkles', onCancel: () => { actions.chooseAi(false).finally(then); } });
  };
}
