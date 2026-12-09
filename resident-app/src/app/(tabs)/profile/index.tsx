import { useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { LIVE } from '@/lib/api';
import { StyleSheet, View } from 'react-native';
import { NavRow } from '@/components/Settings';
import { Btn, Card, Header, Meta, Screen, Sect, Txt } from '@/components/ui';
import { LANGS, useT, type Key } from '@/i18n';
import { confirm } from '@/lib/confirm';
import { dues, rupees } from '@/lib/dues';
import { permissionState, type PermState } from '@/lib/notify';
import { useFocusEffect } from '@/lib/refresh';
import { useAuth } from '@/store/auth';
import { ME, SOCIETY } from '@/store/data';
import { useStore } from '@/store/store';
import { C } from '@/theme';
import { showPhone } from '@/lib/phone';

/** the resident's own initials for the avatar: "Karthik Iyer" → "KI" */
const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]!.toUpperCase()).join('') || '?';

export default function Profile() {
  const router = useRouter();
  const { state, actions } = useStore();
  const { t, lang } = useT();
  const { phone, signOut } = useAuth();
  const notif = Object.values(state.settings.notif);
  // what the flat owes: read each time Profile comes into view
  const [owed, setOwed] = useState<number | null>(null);
  useFocusEffect(useCallback(() => { dues().then(d => setOwed(d.due)).catch(() => {}); }, []));
  // "11 of 11 alerts on" means nothing while the phone itself blocks notifications: say that instead (test report B05)
  const [perm, setPerm] = useState<PermState | null>(null);
  useFocusEffect(useCallback(() => { permissionState().then(setPerm).catch(() => {}); }, []));
  const blocked = perm === 'denied' || perm === 'undetermined';
  // a mis-tap shouldn't sign anyone out; their data stays saved for this number either way
  const askSignOut = () => confirm(t('signout.title'), t('signout.body', { phone: showPhone(phone) }), t('profile.signout'), t('common.cancel'), () => { actions.reset(); signOut(); }, { icon: 'log-out-outline' });

  return (
    <Screen header={<Header title={t('profile.title')} />}>
      <Card style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
        <View style={s.av}><Txt w={800} style={{ color: C.ai, fontSize: 18 }}>{initials(ME.name)}</Txt></View>
        <View style={{ flex: 1 }}>
          <Txt w={700} style={{ fontSize: 15 }}>{ME.name}</Txt>
          <Meta>{t(`role.${ME.role}` as Key)} · {ME.flat}{'\n'}{SOCIETY.name}, {SOCIETY.city}{phone ? '\n' + showPhone(phone) : ''}</Meta>
        </View>
      </Card>


      <Sect title={t('profile.prefs')} />
      <Card delay={120} style={{ paddingVertical: 4 }}>
        <NavRow icon="wallet-outline" title={t('dues.title')} sub={owed === null ? undefined : owed ? t('dues.home.due', { amount: rupees(owed) }) : t('dues.home.clear')} onPress={() => router.push({ pathname: '/dues', params: { from: '/profile' } })} />
        {LIVE && ME.role === 'Owner' && <NavRow icon="business-outline" title={t('own.title')} sub={t('own.entry.s')} onPress={() => router.push({ pathname: '/owner', params: { from: '/profile' } })} />}
        {LIVE && <NavRow icon="clipboard-outline" title={t('ins.mine')} sub={t('ins.mine.s')} onPress={() => router.push({ pathname: '/inspections', params: { from: '/profile' } })} />}
        {/* "Messages with the office" is not listed here: residents reach the office from Home (Chat now with the property manager) */}
        <NavRow icon="globe-outline" title={t('profile.lang')} sub={LANGS.find(l => l.code === lang)?.native} onPress={() => router.push('/profile/language')} />
        <NavRow icon="notifications-outline" title={t('profile.notif')} sub={blocked ? t('profile.notif.blocked') : t('profile.notif.s', { n: notif.filter(Boolean).length, total: notif.length })} warn={blocked} onPress={() => router.push('/profile/notifications')} />
        <NavRow icon="lock-closed-outline" title={t('profile.privacy')} sub={t('profile.privacy.s')} onPress={() => router.push('/profile/privacy')} />
        <NavRow icon="home-outline" title={t('profile.family')} sub={t('profile.family.s', { n: state.family.length, unit: ME.unit })} onPress={() => router.push('/profile/family')} last />
      </Card>

      <Sect title={t('profile.about')} />
      <Card delay={180} style={{ paddingVertical: 4 }}>
        <NavRow icon="compass-outline" title={t('welcome.replay')} sub={t('welcome.replayS')} onPress={() => { actions.setWelcomed(false); router.navigate('/'); }} />
        <NavRow icon="document-text-outline" title={t('profile.guide')} sub={t('profile.guide.s')} onPress={() => router.push('/profile/guidelines')} />
        <NavRow icon="shield-checkmark-outline" title={t('profile.account')} sub={t('profile.account.s')} onPress={() => router.push('/profile/account')} />
        <NavRow icon="lock-open-outline" title={t('legal.privacy')} onPress={() => router.push('/legal/privacy')} />
        <NavRow icon="reader-outline" title={t('legal.terms')} onPress={() => router.push('/legal/terms')} last />
      </Card>
      <Btn full variant="danger" icon="log-out-outline" label={t('profile.signout')} onPress={askSignOut} />
    </Screen>
  );
}

const s = StyleSheet.create({
  av: { width: 52, height: 52, borderRadius: 26, backgroundColor: C.aiBg, alignItems: 'center', justifyContent: 'center' },
});
