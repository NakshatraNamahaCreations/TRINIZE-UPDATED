import { useCallback, useState } from 'react';
import { View } from 'react-native';
import { Plate } from '@/components/Plate';
import { Card, EmptyState, Header, Meta, Pill, Screen, Sect, stagger, Txt } from '@/components/ui';
import { useT } from '@/i18n';
import { ApiError } from '@/lib/api';
import { when } from '@/lib/gate';
import { myParking, showPlate, type ParkCar, type ParkLog } from '@/lib/parking';
import { useFocusEffect } from '@/lib/refresh';
import { C } from '@/theme';

/** The flat's cars as the parking gate knows them: in or out now, and the last 30 days of comings and goings. */
export default function MyCars() {
  const { t } = useT();
  const [data, setData] = useState<{ cars: ParkCar[]; log: ParkLog[] } | null>(null);
  const [err, setErr] = useState('');
  const load = useCallback(async () => {
    try { setData(await myParking()); setErr(''); } catch (e) { setErr(e instanceof ApiError ? e.message : t('live.failed')); }
  }, [t]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  return (
    <Screen header={<Header back="/gate" title={t('park.mine')} />}>
      {!!err && !data && <EmptyState icon="cloud-offline-outline" title={err} />}
      {data && !data.cars.length && <EmptyState icon="car-outline" title={t('park.mineNone')} body={t('park.mineNoneB')} />}
      {data?.cars.map((c, i) => (
        <Card key={c.id} delay={stagger(i)}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <View style={{ flex: 1, gap: 6 }}>
              <Plate number={c.number} />
              <Meta>{c.inside ? t('park.inSince', { t: when(c.since) }) : c.since ? t('park.outSince', { t: when(c.since) }) : t('park.never')}</Meta>
            </View>
            <Pill tone={c.inside ? 'good' : 'dim'}>{t(c.inside ? 'park.isIn' : 'park.isOut')}</Pill>
          </View>
        </Card>
      ))}
      {!!data?.log.length && <Sect title={t('park.history')} />}
      {data?.log.map((l, i) => (
        <Card key={l.id} delay={stagger(i)} style={{ paddingVertical: 12 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Txt w={800} style={{ fontSize: 14, letterSpacing: 1, flex: 1 }}>{showPlate(l.number)}</Txt>
            {!l.outAt && <Pill tone="good">{t('park.isIn')}</Pill>}
          </View>
          <Meta style={{ marginTop: 4 }}>{[t('park.inAt', { t: when(l.inAt) }), l.outAt && t('park.outAt', { t: when(l.outAt) }), l.gate].filter(Boolean).join(' · ')}</Meta>
        </Card>
      ))}
      {!!data?.cars.length && <Meta style={{ paddingHorizontal: 18, paddingVertical: 12, fontSize: 12, color: C.ink3 }}>{t('park.mineNote')}</Meta>}
    </Screen>
  );
}
