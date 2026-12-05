import { Sos } from '@/components/Sos';
import { EmptyState, Header, Screen } from '@/components/ui';
import { useT } from '@/i18n';
import { useLocalSearchParams } from 'expo-router';
import { LIVE } from '@/lib/api';
import { KINDS, type Kind } from '@/lib/emergency';

/** Emergency: raise an SOS to security and the office, and the numbers to call. */
export default function Emergency() {
  const { t } = useT();
  // opened from the Assistant's "Stuck in lift" button: that alert is asked for at once
  const { raise } = useLocalSearchParams<{ raise?: string }>();
  const ask = KINDS.includes(raise as Kind) ? (raise as Kind) : undefined;
  return (
    <Screen header={<Header back="/" title={t('sos.title')} />}>
      {LIVE ? <Sos ask={ask} /> : <EmptyState icon="alert-circle-outline" title={t('sos.title')} body={t('sos.demo')} />}
    </Screen>
  );
}
