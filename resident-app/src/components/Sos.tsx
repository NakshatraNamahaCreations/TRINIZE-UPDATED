import { useIsFocused } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Linking, Pressable, StyleSheet, View } from 'react-native';
import { useUI } from '@/components/Overlay';
import { Btn, Card, Icon, Input, Meta, Pill, Sect, Txt } from '@/components/ui';
import { useT } from '@/i18n';
import { ApiError } from '@/lib/api';
import { confirm } from '@/lib/confirm';
import { ago } from '@/lib/live';
import { emergency, KIND_ICON, KINDS, raiseSos, respond, type Emergency, type Kind, NEARBY_ICON } from '@/lib/emergency';
import { C } from '@/theme';

/**
 * The emergency panel, shared by the resident's Emergency screen and the guard's gate:
 * open alerts (a guard can say "on it"), the SOS buttons, and the numbers to call.
 */
export function Sos({ guard = false, ask }: { guard?: boolean; /** an alert to offer at once, e.g. "Lift" from the Assistant */ ask?: Kind }) {
  const focused = useIsFocused();
  const { t, tx } = useT();
  const { toast } = useUI();
  const [e, setE] = useState<Emergency | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => { emergency().then(setE).catch(() => {}); }, []);
  // an alert must show quickly: re-read while the screen is up
  useEffect(() => {
    if (!focused) return;
    load();
    const h = setInterval(load, guard ? 6000 : 10000);
    return () => clearInterval(h);
  }, [focused, load, guard]);

  const fail = (err: unknown) => toast(err instanceof ApiError ? err.message : t('live.failed'), 'alert-circle');
  const raise = (kind: Kind) => confirm(t('sos.confirmT', { kind: tx('sos.k', kind) }), t('sos.confirmB'), t('sos.send'), t('common.cancel'), async () => {
    setBusy(true);
    try { await raiseSos(kind, note.trim()); setNote(''); toast(t('sos.sent'), 'checkmark-circle'); load(); } catch (err) { fail(err); }
    setBusy(false);
  });
  // offered once, as the confirm dialog — never sent without the resident's tap
  const asked = useRef<Kind | undefined>(undefined);
  useEffect(() => {
    if (!ask || asked.current === ask || !focused) return;
    asked.current = ask;
    raise(ask);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- raise is rebuilt every render; this runs once per request
  }, [ask, focused]);
  const onIt = async (id: string) => { try { await respond(id); toast(t('sos.onItDone'), 'checkmark-circle'); load(); } catch (err) { fail(err); } };

  const open = e?.open ?? [];
  const [more, setMore] = useState(false);
  // a resident sees their alerts under the buttons, newest first, two at a time: the buttons must never be pushed
  // off the screen by older alerts (test report B01). A guard's gate is the other way round — the alerts are the job.
  const shown = guard || more ? open : open.slice(0, 2);
  const alerts = (
    <>
      {!guard && open.length > 0 && <Sect title={t('sos.mine')} />}
      {shown.map(i => (
        <Card key={i.id} style={{ borderColor: C.bad, borderWidth: 1.5, backgroundColor: C.badBg }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Icon name={KIND_ICON[i.kind]} size={22} color={C.bad} />
            <View style={{ flex: 1 }}>
              <Txt w={800} style={{ fontSize: 14.5, color: C.bad }}>{tx('sos.k', i.kind)} · {i.place}</Txt>
              <Meta>{i.by}{i.note ? ' · ' + i.note : ''}</Meta>
              <Meta>{t('sos.raisedAt', { when: raisedAt(i.createdAt) })}</Meta>
            </View>
            <Pill tone={i.status === 'Open' ? 'bad' : 'warn'}>{t(i.status === 'Open' ? 'sos.waiting' : 'sos.responding')}</Pill>
          </View>
          {i.status !== 'Open' && !!i.ackByName && <Meta style={{ marginTop: 6 }}>{t('sos.ackBy', { name: i.ackByName })}</Meta>}
          {guard && i.status === 'Open' && <Btn full icon="walk-outline" label={t('sos.onIt')} onPress={() => onIt(i.id)} style={{ marginTop: 10 }} />}
        </Card>
      ))}
      {!guard && open.length > 2 && (
        <Pressable onPress={() => setMore(m => !m)} accessibilityRole="button" hitSlop={8} style={{ paddingHorizontal: 16, paddingVertical: 8 }}>
          <Txt w={700} style={{ fontSize: 12.5, color: C.acc }}>{more ? t('sos.fewer') : t('sos.moreN', { n: open.length - 2 })}</Txt>
        </Pressable>
      )}
    </>
  );
  return (
    <>
      {guard && alerts}

      <Sect title={t('sos.raise')} />
      <View style={{ paddingHorizontal: 14 }}>
        <Input value={note} onChangeText={setNote} placeholder={t('sos.notePh')} maxLength={300} accessibilityLabel={t('sos.notePh')} />
        <View style={s.grid}>
          {KINDS.map(k => (
            <Pressable key={k} onPress={() => raise(k)} disabled={busy} accessibilityRole="button" accessibilityLabel={tx('sos.k', k)} style={({ pressed }) => [s.kind, pressed && { opacity: 0.8 }]}>
              <Icon name={KIND_ICON[k]} size={24} color="#fff" />
              <Txt w={800} style={{ color: '#fff', fontSize: 13, marginTop: 4 }}>{tx('sos.k', k)}</Txt>
            </Pressable>
          ))}
        </View>
        <Meta style={{ marginTop: 8 }}>{t('sos.who')}</Meta>
      </View>

      {!guard && alerts}

      {!!e?.contacts.length && <Sect title={t('sos.numbers')} />}
      {(e?.contacts ?? []).map(c => (
        <Card key={c.name + c.phone} onPress={() => Linking.openURL('tel:' + c.phone.replace(/[^\d+]/g, ''))}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Icon name="call" size={18} color={C.good} />
            <View style={{ flex: 1 }}><Txt w={700} style={{ fontSize: 14 }}>{c.name}</Txt><Meta>{c.role}</Meta></View>
            <Txt w={700} style={{ fontSize: 13.5, color: C.acc }}>{c.phone}</Txt>
          </View>
        </Card>
      ))}

      {/* nearby help the society office listed: call it, or get directions in the phone's maps */}
      {(['hospital', 'police', 'fire'] as const).map(kind => {
        const places = (e?.nearby ?? []).filter(n => n.kind === kind);
        if (!places.length) return null;
        return (
          <View key={kind}>
            <Sect title={t(`sos.near.${kind}`)} />
            {places.map(n => (
              <Card key={n.name + n.phone}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <View style={[s.nearIc, kind === 'police' && { backgroundColor: C.accBg }]}><Icon name={NEARBY_ICON[kind]} size={17} color={kind === 'police' ? C.acc : C.bad} /></View>
                  <View style={{ flex: 1 }}>
                    <Txt w={700} style={{ fontSize: 14 }}>{n.name}</Txt>
                    {!!n.address && <Meta>{n.address}</Meta>}
                  </View>
                </View>
                <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
                  <Pressable onPress={() => Linking.openURL('tel:' + n.phone.replace(/[^\d+]/g, ''))} accessibilityRole="button" accessibilityLabel={t('dir.call', { name: n.name })}
                    style={({ pressed }) => [s.nearBtn, s.nearCall, pressed && { opacity: 0.85 }]}>
                    <Icon name="call" size={15} color="#fff" />
                    <Txt w={800} style={{ fontSize: 12.5, color: '#fff' }}>{n.phone}</Txt>
                  </Pressable>
                  <Pressable onPress={() => Linking.openURL('https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent([n.name, n.address].filter(Boolean).join(', ')))}
                    accessibilityRole="button" accessibilityLabel={`${t('sos.directions')} ${n.name}`} style={({ pressed }) => [s.nearBtn, s.nearMap, pressed && { opacity: 0.85 }]}>
                    <Icon name="navigate" size={15} color={C.acc} />
                    <Txt w={800} style={{ fontSize: 12.5, color: C.acc }}>{t('sos.directions')}</Txt>
                  </Pressable>
                </View>
              </Card>
            ))}
          </View>
        );
      })}
    </>
  );
}

/** "12m ago · 4 Dec, 9:12 AM": how long ago, and when exactly. Past a week ago() is itself the date, so it isn't said twice. */
function raisedAt(iso: string) {
  const d = new Date(iso), rel = ago(iso), day = `${d.getDate()} ${MON[d.getMonth()]}`;
  const clock = `${d.getHours() % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')} ${d.getHours() < 12 ? 'AM' : 'PM'}`;
  return rel === day ? `${day}, ${clock}` : `${rel} · ${day}, ${clock}`;
}
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const s = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },
  kind: { flexBasis: '30%', flexGrow: 1, backgroundColor: C.bad, borderRadius: 14, paddingVertical: 14, alignItems: 'center' },
  nearIc: { width: 34, height: 34, borderRadius: 10, backgroundColor: C.badBg, alignItems: 'center', justifyContent: 'center' },
  nearBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 40, borderRadius: 10 },
  nearCall: { backgroundColor: C.good },
  nearMap: { backgroundColor: '#fff', borderWidth: 1, borderColor: C.accBorder },
});
