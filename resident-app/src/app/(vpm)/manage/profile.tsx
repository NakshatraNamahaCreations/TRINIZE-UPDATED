import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useUI } from '@/components/Overlay';
import { NavRow } from '@/components/Settings';
import { Btn, Card, Header, Icon, Meta, Screen, Sect, Txt } from '@/components/ui';
import { LANGS, useT } from '@/i18n';
import { api, ApiError } from '@/lib/api';
import { confirm } from '@/lib/confirm';
import { showPhone } from '@/lib/phone';
import { myRatings, vpmMe, when, type MyRatings, type RatingSum, type Society } from '@/lib/vpm';
import { useAuth } from '@/store/auth';
import { C } from '@/theme';

type Alert = { id: string; kind: string; title: string; body: string; href: string | null; read: boolean; createdAt: string };

const stars = (n: number) => '★★★★★'.slice(0, Math.round(n)) + '☆☆☆☆☆'.slice(0, 5 - Math.round(n));
/** "4.3 ★ (12)", or a dash when nobody has rated yet */
const short = (r: RatingSum) => (r.count ? `${r.avg} ★ (${r.count})` : '—');
const GOLD = '#E3A008';

const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]!.toUpperCase()).join('') || '?';

/** The property manager's own page: who is signed in, the societies they look after, their week, recent alerts, language, sign out. */
export default function VpmProfile() {
  const router = useRouter();
  const { t, lang, setLang } = useT();
  const { toast } = useUI();
  const { phone, signOut } = useAuth();
  const [me, setMe] = useState<{ name: string; phone?: string | null } | null>(null);
  const [societies, setSocieties] = useState<Society[]>([]);
  const [week, setWeek] = useState<{ hours: number; visits: number } | null>(null);
  const [band, setBand] = useState<{ min: number; max: number } | null>(null);
  const [alerts, setAlerts] = useState<Alert[] | null>(null);
  const [ratings, setRatings] = useState<MyRatings | null>(null);

  const load = useCallback(async () => {
    try {
      const [m, a] = await Promise.all([vpmMe(), api<Alert[]>('GET', '/v1/notifications')]);
      setMe(m.user); setSocieties(m.societies); setWeek(m.week ?? null); setBand(m.band ?? null);
      setAlerts(a.slice(0, 15));
      // ratings load on their own: a server without them yet leaves the section out, not the page
      myRatings().then(setRatings).catch(() => setRatings(null));
    } catch (e) { toast(e instanceof ApiError ? e.message : t('live.failed'), 'alert-circle'); }
  }, [toast, t]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  const unread = (alerts ?? []).filter(a => !a.read).length;
  const readAll = () => {
    setAlerts(l => l?.map(a => ({ ...a, read: true })) ?? l);
    api('POST', '/v1/notifications/read-all').catch(() => {});
  };
  // the list shows each alert on one line; tapping one opens it in full here
  const [shown, setShown] = useState<Alert | null>(null);
  const openAlert = (a: Alert) => {
    if (!a.read) {
      setAlerts(l => l?.map(x => x.id === a.id ? { ...x, read: true } : x) ?? l);
      api('POST', `/v1/notifications/${a.id}/read`).catch(() => {});
    }
    setShown(a);
  };
  // only the manager's own screens are reachable from an alert
  const goTo = (a: Alert) => { setShown(null); if (a.href?.startsWith('/manage')) router.navigate('/manage'); };
  const askSignOut = () => confirm(t('signout.title'), t('mgr.signoutB'), t('profile.signout'), t('common.cancel'), signOut, { icon: 'log-out-outline' });
  const shownPhone = me?.phone || phone;

  return (
    <Screen header={<Header title={t('mgr.p.title')} back="/manage" />}>
      <Card style={s.who}>
        <View style={s.av}><Txt w={800} style={{ color: C.acc, fontSize: 18 }}>{initials(me?.name ?? '')}</Txt></View>
        <View style={{ flex: 1 }}>
          <Txt w={700} style={{ fontSize: 15 }}>{me?.name ?? ' '}</Txt>
          <Meta>{t('mgr.p.role')}{shownPhone ? '\n' + showPhone(shownPhone) : ''}</Meta>
        </View>
      </Card>

      {week && band && <>
        <Sect title={t('mgr.p.week')} />
        <Card delay={40}>
          <Txt w={700} style={{ fontSize: 14 }}>{t('mgr.weekHours', { h: week.hours, min: band.min, max: band.max })}</Txt>
          <Meta style={{ marginTop: 2 }}>{week.visits === 1 ? t('mgr.weekVisits.one') : t('mgr.weekVisits', { n: week.visits })}</Meta>
        </Card>
      </>}

      {ratings && <>
        <Sect title={t('mgr.r.title')} />
        <Card delay={60}>
          {!ratings.mine.count ? <Meta>{t('mgr.r.none')}</Meta> : <>
            <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
              <Txt w={800} style={{ fontSize: 30 }}>{ratings.mine.avg}</Txt>
              <Meta>/ 5</Meta>
              <Txt style={{ color: GOLD, fontSize: 17 }}>{stars(ratings.mine.avg ?? 0)}</Txt>
            </View>
            <Meta style={{ marginBottom: 8 }}>{ratings.mine.count === 1 ? t('mgr.r.from.one') : t('mgr.r.from', { n: ratings.mine.count })}</Meta>
            {ratings.mine.dist.map(d => (
              <View key={d.star} style={s.barRow}>
                <Txt style={{ width: 34, fontSize: 12, color: C.ink2 }}>{d.star} ★</Txt>
                <View style={s.track}>
                  <View style={[s.fill, { width: `${(d.n / ratings.mine.count) * 100}%`, backgroundColor: d.star >= 4 ? C.good : d.star === 3 ? GOLD : C.bad }]} />
                </View>
                <Txt w={700} style={{ width: 28, textAlign: 'right', fontSize: 12 }}>{d.n}</Txt>
              </View>
            ))}
          </>}
          <Meta style={{ marginTop: 10, fontSize: 11 }}>{t('mgr.r.how')}</Meta>
        </Card>

        {/* each society: every rated request there, and the manager's own share of them */}
        <Sect title={t('mgr.r.bySoc')} />
        <Card delay={70} style={{ paddingVertical: 4 }}>
          <View style={[s.socRow, { paddingVertical: 6 }]}>
            <View style={{ flex: 1 }} />
            <Meta style={s.col}>{t('mgr.r.everyone')}</Meta>
            <Meta style={s.col}>{t('mgr.r.you')}</Meta>
          </View>
          {ratings.societies.map((so, i) => (
            <Pressable key={so.id} accessibilityRole="button" accessibilityLabel={`${so.name}: ${short(so.all)}`}
              onPress={() => router.push({ pathname: '/manage/[aid]/dashboard', params: { aid: so.id, name: so.short } })}
              style={({ pressed }) => [s.socRow, i === ratings.societies.length - 1 && { borderBottomWidth: 0 }, pressed && { opacity: 0.7 }]}>
              <Txt w={700} style={{ flex: 1, fontSize: 13.5 }} numberOfLines={1}>{so.name}</Txt>
              <Txt w={700} style={[s.col, { color: so.all.count ? C.ink : C.ink3 }]}>{short(so.all)}</Txt>
              <Txt w={700} style={[s.col, { color: so.mine.count ? C.acc : C.ink3 }]}>{short(so.mine)}</Txt>
            </Pressable>
          ))}
        </Card>

        {ratings.recent.length > 0 && <>
          <Sect title={t('mgr.r.recent')} />
          <Card delay={80} style={{ paddingVertical: 4 }}>
            {ratings.recent.map((r, i) => (
              <Pressable key={r.aid + r.ref} accessibilityRole="button" accessibilityLabel={`${r.ref}: ${r.rating} / 5`}
                onPress={() => router.push({ pathname: '/manage/[aid]/[ref]', params: { aid: r.aid, ref: r.ref } })}
                style={({ pressed }) => [s.alert, i === ratings.recent.length - 1 && { borderBottomWidth: 0 }, pressed && { opacity: 0.7 }]}>
                <View style={{ flex: 1 }}>
                  <Txt w={700} style={{ fontSize: 13.5 }} numberOfLines={1}>{r.title}</Txt>
                  <Meta style={{ marginTop: 2 }}>{r.ref} · {r.society}{r.at ? ' · ' + when(r.at) : ''}</Meta>
                </View>
                <Txt style={{ color: GOLD, fontSize: 14 }}>{stars(r.rating)}</Txt>
              </Pressable>
            ))}
          </Card>
        </>}
      </>}

      {societies.length > 0 && <>
        <Sect title={t('mgr.p.societies', { n: societies.length })} />
        <Card delay={80} style={{ paddingVertical: 4 }}>
          {societies.map((so, i) => (
            <NavRow key={so.id} icon="business-outline" title={so.name} last={i === societies.length - 1}
              sub={t('mgr.p.society.s', { city: so.city, homes: so.homes, residents: so.residents })}
              onPress={() => router.push({ pathname: '/manage/[aid]/dashboard', params: { aid: so.id, name: so.short } })} />
          ))}
        </Card>
      </>}

      <Sect title={t('mgr.p.alerts')} action={unread ? t('mgr.p.readAll') : undefined} onAction={unread ? readAll : undefined} />
      <Card delay={120} style={{ paddingVertical: 4 }}>
        {alerts !== null && !alerts.length && <Meta style={{ paddingVertical: 12 }}>{t('mgr.p.alerts.none')}</Meta>}
        {(alerts ?? []).map((a, i) => (
          <Pressable key={a.id} onPress={() => openAlert(a)} accessibilityRole="button" accessibilityLabel={a.title}
            style={({ pressed }) => [s.alert, i === (alerts?.length ?? 0) - 1 && { borderBottomWidth: 0 }, pressed && { opacity: 0.7 }]}>
            <View style={[s.dot, { backgroundColor: a.read ? 'transparent' : C.bad }]} />
            <View style={{ flex: 1 }}>
              <Txt w={a.read ? 600 : 800} style={{ fontSize: 13.5 }} numberOfLines={1}>{a.title}</Txt>
              {!!a.body && <Meta numberOfLines={1} style={{ marginTop: 2 }}>{a.body}</Meta>}
              <Meta style={{ fontSize: 11, marginTop: 3 }}>{when(a.createdAt)}</Meta>
            </View>
            <View style={{ alignSelf: 'center' }}><Icon name="chevron-forward" size={16} color={C.ink3} /></View>
          </Pressable>
        ))}
      </Card>

      <Sect title={t('profile.lang')} />
      <Card delay={160} style={{ paddingVertical: 4 }}>
        {LANGS.map((l, i) => {
          const on = l.code === lang;
          return (
            <Pressable key={l.code} onPress={() => setLang(l.code)} accessibilityRole="radio" accessibilityState={{ checked: on }}
              style={[s.lang, i === LANGS.length - 1 && { borderBottomWidth: 0 }]}>
              <View style={{ flex: 1 }}>
                <Txt w={700} style={{ fontSize: 14 }}>{l.native}</Txt>
                <Meta>{l.english}</Meta>
              </View>
              <View style={[s.radio, on && s.radioOn]}>{on && <Icon name="checkmark" size={14} color="#fff" />}</View>
            </Pressable>
          );
        })}
      </Card>

      <Sect title={t('profile.about')} />
      <Card delay={200} style={{ paddingVertical: 4 }}>
        <NavRow icon="lock-open-outline" title={t('legal.privacy')} onPress={() => router.push('/legal/privacy')} />
        <NavRow icon="reader-outline" title={t('legal.terms')} onPress={() => router.push('/legal/terms')} last />
      </Card>

      <Btn full variant="danger" icon="log-out-outline" label={t('profile.signout')} onPress={askSignOut} />

      {/* one alert in full: its whole title and message, when it came, and a way on if it points somewhere */}
      <Modal visible={!!shown} transparent animationType="fade" onRequestClose={() => setShown(null)} statusBarTranslucent navigationBarTranslucent>
        <View style={s.veil}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setShown(null)} accessibilityLabel={t('common.close')} />
          {shown && (
            <View style={s.modal} accessibilityViewIsModal>
              <View style={s.modalIc}><Icon name="notifications" size={22} color={C.acc} /></View>
              <Txt w={800} style={{ fontSize: 16, lineHeight: 22 }}>{shown.title}</Txt>
              <Meta style={{ fontSize: 11.5, marginTop: 4 }}>{when(shown.createdAt)}</Meta>
              {!!shown.body && (
                <ScrollView style={{ maxHeight: 320, marginTop: 12 }}>
                  <Txt style={{ fontSize: 14, lineHeight: 21, color: C.ink2 }} selectable>{shown.body}</Txt>
                </ScrollView>
              )}
              <View style={{ flexDirection: 'row', gap: 10, marginTop: 18 }}>
                <Btn label={t('common.close')} variant={shown.href?.startsWith('/manage') ? 'ghost' : 'primary'} onPress={() => setShown(null)} style={{ flex: 1 }} />
                {shown.href?.startsWith('/manage') && <Btn label={t('mgr.p.openIt')} icon="arrow-forward" onPress={() => goTo(shown)} style={{ flex: 1 }} />}
              </View>
            </View>
          )}
        </View>
      </Modal>
    </Screen>
  );
}

const s = StyleSheet.create({
  who: { flexDirection: 'row', gap: 12, alignItems: 'center' },
  av: { width: 52, height: 52, borderRadius: 26, backgroundColor: C.accBg, alignItems: 'center', justifyContent: 'center' },
  alert: { flexDirection: 'row', gap: 10, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line },
  dot: { width: 8, height: 8, borderRadius: 4, marginTop: 6 },
  lang: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line },
  radio: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, borderColor: C.ink3, alignItems: 'center', justifyContent: 'center' },
  radioOn: { backgroundColor: C.acc, borderColor: C.acc },
  veil: { flex: 1, backgroundColor: 'rgba(16,12,40,.45)', justifyContent: 'center', padding: 22 },
  modal: { backgroundColor: C.card, borderRadius: 20, padding: 20 },
  modalIc: { width: 44, height: 44, borderRadius: 22, backgroundColor: C.accBg, alignItems: 'center', justifyContent: 'center', marginBottom: 12 },
  barRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 3 },
  track: { flex: 1, height: 8, borderRadius: 4, backgroundColor: C.dimBg, overflow: 'hidden' },
  fill: { height: 8, borderRadius: 4 },
  socRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 11, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line },
  col: { width: 82, textAlign: 'right', fontSize: 12.5 },
});
