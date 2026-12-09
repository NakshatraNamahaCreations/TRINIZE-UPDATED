import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Pressable, RefreshControl, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useUI } from '@/components/Overlay';
import { Plate } from '@/components/Plate';
import { Icon, IconTile, Meta, Txt } from '@/components/ui';
import { useT } from '@/i18n';
import { ApiError } from '@/lib/api';
import { when } from '@/lib/gate';
import { carIn, carOut, carsInside, findParking, plateOk, showPlate, tidyPlate, undoPark, type InsideCar, type ParkCar, type ParkFlat } from '@/lib/parking';
import { C, font } from '@/theme';

/** one big button: green IN or red OUT */
function InOut({ inside, onPress, busy }: { inside: boolean; onPress: () => void; busy: boolean }) {
  const { t } = useT();
  return (
    <Pressable onPress={onPress} disabled={busy} accessibilityRole="button" accessibilityLabel={t(inside ? 'park.out' : 'park.in')}
      style={({ pressed }) => [s.big, { backgroundColor: inside ? C.bad : C.good, opacity: busy ? 0.5 : pressed ? 0.8 : 1 }]}>
      <Icon name={inside ? 'exit-outline' : 'enter-outline'} size={24} color="#fff" />
      <Txt w={800} style={{ color: '#fff', fontSize: 20 }}>{t(inside ? 'park.out' : 'park.in')}</Txt>
    </Pressable>
  );
}

/**
 * The guard at the parking gate. Type a flat number (or part of the car number), tap the big IN or OUT.
 * A car the gate has not seen before is typed once under its flat; after that it is just a tap.
 */
export default function GuardParking() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { t } = useT();
  const { toast } = useUI();
  const [q, setQ] = useState('');
  const [flats, setFlats] = useState<ParkFlat[] | null>(null);
  const [inside, setInside] = useState<InsideCar[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  /** the flat a new car is being typed for, and its number */
  const [adding, setAdding] = useState<{ unitId: string; number: string } | null>(null);
  const [undo, setUndo] = useState<{ logId: string; action: 'in' | 'out'; number: string } | null>(null);
  const undoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (undoTimer.current) clearTimeout(undoTimer.current); }, []);

  const fail = useCallback((e: unknown) => toast(e instanceof ApiError ? e.message : t('live.failed'), 'alert-circle'), [toast, t]);
  const loadInside = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try { setInside(await carsInside()); } catch (e) { if (!quiet) fail(e); } finally { setLoading(false); }
  }, [fail]);
  /** only the newest search may fill the list: on a slow gate connection an older reply can land after a newer one */
  const asked = useRef(0);
  const search = useCallback(async (text: string) => {
    const n = ++asked.current;
    if (!text.trim()) { setFlats(null); return; }
    try { const r = await findParking(text.trim()); if (n === asked.current) setFlats(r); } catch (e) { if (n === asked.current) fail(e); }
  }, [fail]);
  useFocusEffect(useCallback(() => { void loadInside(); }, [loadInside]));
  // search as the guard types, a moment after they stop
  useEffect(() => {
    const h = setTimeout(() => { void search(q); }, 300);
    return () => clearTimeout(h);
  }, [q, search]);

  const after = async (logId: string, action: 'in' | 'out', number: string) => {
    // the undo bar says what was done — no second message on top of it
    if (undoTimer.current) clearTimeout(undoTimer.current);
    setUndo({ logId, action, number });
    undoTimer.current = setTimeout(() => setUndo(null), 6000);
    setAdding(null);
    await Promise.all([loadInside(true), search(q)]);
  };
  const tap = async (car: ParkCar | InsideCar, isInside: boolean) => {
    setBusy(car.id);
    try {
      const r = isInside ? await carOut(car.id) : await carIn({ vehicleId: car.id });
      await after(r.logId, isInside ? 'out' : 'in', car.number);
    } catch (e) { fail(e); await Promise.all([loadInside(true), search(q)]); } // e.g. another guard already let it out
    setBusy(null);
  };
  const addIn = async () => {
    if (!adding) return;
    const number = tidyPlate(adding.number);
    if (!plateOk(number)) { toast(t('park.badNo'), 'alert-circle'); return; }
    setBusy('new');
    try { const r = await carIn({ unitId: adding.unitId, number }); await after(r.logId, 'in', r.number); } catch (e) { fail(e); }
    setBusy(null);
  };
  const takeBack = async () => {
    const u = undo;
    if (!u) return;
    if (undoTimer.current) clearTimeout(undoTimer.current);
    setUndo(null);
    try { await undoPark(u.logId, u.action); toast(t('park.undone', { car: showPlate(u.number) }), 'arrow-undo'); await Promise.all([loadInside(true), search(q)]); } catch (e) { fail(e); }
  };

  const status = (c: ParkCar) => (c.inside ? t('park.inSince', { t: when(c.since) }) : c.since ? t('park.outSince', { t: when(c.since) }) : t('park.never'));

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: C.bg }} behavior="padding">
      <View style={[s.hdr, { paddingTop: insets.top + 10 }]}>
        <Pressable onPress={() => (router.canGoBack() ? router.back() : router.replace('/post'))} hitSlop={12} accessibilityRole="button" accessibilityLabel={t('common.back')} style={s.back}>
          <Icon name="chevron-back" size={24} color={C.ink} />
        </Pressable>
        <IconTile name="car" size={40} radius={12} />
        <View style={{ flex: 1 }}>
          <Txt w={800} style={{ fontSize: 18 }}>{t('park.title')}</Txt>
          {inside !== null && <Meta>{t('park.sub', { n: inside.length })}</Meta>}
        </View>
      </View>

      <View style={s.searchBox}>
        <Icon name="search" size={22} color={C.ink3} />
        <TextInput value={q} onChangeText={x => { asked.current++; setQ(x); setAdding(null); }} placeholder={t('park.search')} placeholderTextColor={C.ink3}
          autoCapitalize="characters" autoCorrect={false} returnKeyType="search" onSubmitEditing={() => void search(q)}
          accessibilityLabel={t('park.search')} style={s.search} />
        {!!q && (
          <Pressable onPress={() => { asked.current++; setQ(''); setFlats(null); setAdding(null); }} hitSlop={12} accessibilityRole="button" accessibilityLabel={t('park.clear')}>
            <Icon name="close-circle" size={24} color={C.ink3} />
          </Pressable>
        )}
      </View>

      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: 90 + insets.bottom }}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={() => { void loadInside(); void search(q); }} tintColor={C.acc} />}>

        {/* searching: the flats that match, each with its cars */}
        {flats !== null && !flats.length && <Meta style={s.empty}>{t('park.noMatch', { q: q.trim() })}</Meta>}
        {flats?.map(f => (
          <View key={f.id} style={s.card}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <View style={s.flat}><Txt w={800} style={{ fontSize: 20, color: C.acc }}>{f.code}</Txt></View>
              <Meta style={{ flex: 1, fontSize: 13.5 }} numberOfLines={2}>{f.residents.join(', ')}</Meta>
            </View>
            {!f.cars.length && adding?.unitId !== f.id && <Meta style={{ marginTop: 12, fontSize: 14 }}>{t('park.noCars')}</Meta>}
            {f.cars.map(c => (
              <View key={c.id} style={s.car}>
                <View style={{ flex: 1, gap: 6 }}>
                  <Plate number={c.number} />
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <View style={[s.dot, { backgroundColor: c.inside ? C.good : C.ink3 }]} />
                    <Txt w={700} style={{ fontSize: 13.5, color: c.inside ? C.good : C.ink2 }}>{status(c)}</Txt>
                  </View>
                </View>
                <InOut inside={c.inside} busy={busy === c.id} onPress={() => void tap(c, c.inside)} />
              </View>
            ))}
            {adding?.unitId === f.id ? (
              <View style={[s.car, { flexDirection: 'column', alignItems: 'stretch' }]}>
                <Txt w={700} style={{ fontSize: 14 }}>{t('park.carNo')}</Txt>
                <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
                  <TextInput value={adding.number} onChangeText={x => setAdding({ ...adding, number: x.toUpperCase() })} autoFocus autoCapitalize="characters" autoCorrect={false}
                    maxLength={16} placeholder={t('park.carPh')} placeholderTextColor={C.ink3} accessibilityLabel={t('park.carNo')} style={[s.search, s.newNo]} />
                  <InOut inside={false} busy={busy === 'new'} onPress={() => void addIn()} />
                </View>
                <Pressable onPress={() => setAdding(null)} hitSlop={8} accessibilityRole="button" style={{ alignSelf: 'flex-start', paddingVertical: 6 }}>
                  <Txt w={700} style={{ color: C.ink2, fontSize: 14 }}>{t('common.cancel')}</Txt>
                </Pressable>
              </View>
            ) : (
              <Pressable onPress={() => setAdding({ unitId: f.id, number: /\d/.test(q) && /[A-Z]/i.test(q) && tidyPlate(q).length >= 6 ? tidyPlate(q) : '' })}
                accessibilityRole="button" style={({ pressed }) => [s.add, pressed && { opacity: 0.7 }]}>
                <Icon name="add-circle" size={22} color={C.acc} />
                <Txt w={800} style={{ color: C.acc, fontSize: 15 }}>{t('park.addCar')}</Txt>
              </Pressable>
            )}
          </View>
        ))}

        {/* not searching: every resident car inside now, each with its OUT */}
        {flats === null && (
          <>
            <Txt w={800} style={s.head}>{t('park.insideNow')}{inside?.length ? ` (${inside.length})` : ''}</Txt>
            {inside !== null && !inside.length && <Meta style={s.empty}>{t('park.noneInside')}</Meta>}
            {inside?.map(c => (
              <View key={c.logId} style={[s.card, s.rowCard]}>
                <View style={{ flex: 1, gap: 6 }}>
                  <Plate number={c.number} />
                  <Txt w={700} style={{ fontSize: 13.5, color: C.ink2 }}>{[c.unit, t('park.inSince', { t: when(c.inAt) })].filter(Boolean).join(' · ')}</Txt>
                </View>
                <InOut inside busy={busy === c.id} onPress={() => void tap(c, true)} />
              </View>
            ))}
            {inside !== null && <Meta style={[s.empty, { paddingTop: 4 }]}>{t('park.how')}</Meta>}
          </>
        )}
      </ScrollView>

      {undo && (
        <View style={[s.undo, { bottom: insets.bottom + 16 }]} accessibilityLiveRegion="polite">
          <Icon name="checkmark-circle" size={20} color="#fff" />
          <Txt w={700} style={{ color: '#fff', fontSize: 15, flex: 1 }} numberOfLines={1}>
            {t(undo.action === 'in' ? 'park.inDone' : 'park.outDone', { car: showPlate(undo.number) })}
          </Txt>
          <Pressable onPress={takeBack} hitSlop={10} accessibilityRole="button" accessibilityLabel={t('guard.undo')} style={s.undoBtn}>
            <Txt w={800} style={{ color: '#C9B8FF', fontSize: 16 }}>{t('guard.undo')}</Txt>
          </Pressable>
        </View>
      )}
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  hdr: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingBottom: 10, backgroundColor: '#fff', borderBottomWidth: 1, borderBottomColor: C.line },
  back: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  searchBox: { flexDirection: 'row', alignItems: 'center', gap: 10, margin: 14, marginBottom: 6, paddingHorizontal: 14, backgroundColor: '#fff', borderRadius: 16, borderWidth: 2, borderColor: C.accBorder, minHeight: 60 },
  search: { flex: 1, fontSize: 20, color: C.ink, paddingVertical: 10, letterSpacing: 1, ...font(700) },
  newNo: { borderWidth: 2, borderColor: C.accBorder, borderRadius: 12, paddingHorizontal: 12, backgroundColor: '#fff' },
  card: { marginHorizontal: 14, marginTop: 10, backgroundColor: '#fff', borderRadius: 18, borderWidth: 1, borderColor: C.line, padding: 14 },
  flat: { backgroundColor: C.accBg, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 6 },
  car: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 12, paddingTop: 12, borderTopWidth: 1, borderTopColor: C.line },
  rowCard: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 8 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  big: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, minWidth: 116, minHeight: 58, borderRadius: 14, paddingHorizontal: 14 },
  add: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 12, paddingVertical: 12, paddingHorizontal: 12, borderRadius: 12, borderWidth: 1.5, borderColor: C.accBorder, borderStyle: 'dashed', justifyContent: 'center' },
  head: { fontSize: 16, marginHorizontal: 16, marginTop: 14, marginBottom: 8 },
  empty: { paddingHorizontal: 18, paddingVertical: 14, fontSize: 14, textAlign: 'center' },
  undo: { position: 'absolute', left: 14, right: 14, flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: '#1F1B2E', borderRadius: 14, paddingLeft: 14, paddingRight: 6, minHeight: 56 },
  undoBtn: { paddingHorizontal: 16, minHeight: 48, justifyContent: 'center' },
});
