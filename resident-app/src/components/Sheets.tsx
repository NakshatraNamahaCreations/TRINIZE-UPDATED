import { useRouter } from 'expo-router';
import { useEffect, useState, type ReactNode } from 'react';
import { Animated, Keyboard, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useT } from '@/i18n';
import { LIVE } from '@/lib/api';
import { confirm } from '@/lib/confirm';
import { neighbourFlats, neighbourLabels } from '@/lib/live2';
import { Clipboard } from '@/lib/native';
import { ME } from '@/store/data';
import { nextDays } from '@/store/dates';
import { useStore } from '@/store/store';
import { C } from '@/theme';
import { ModalToast, useUI } from './Overlay';
import { Btn, Icon, IconTile, Input, Meta, Txt, type IconName } from './ui';

/** Fades the veil and slides the panel up — the web simulation's .sheet. */
function BottomSheet({ visible, onClose, children }: { visible: boolean; onClose: () => void; children: ReactNode }) {
  const insets = useSafeAreaInsets();
  const { t } = useT();
  const [y] = useState(() => new Animated.Value(400));
  useEffect(() => {
    if (visible) { y.setValue(400); Animated.spring(y, { toValue: 0, useNativeDriver: true, bounciness: 4 }).start(); }
  }, [visible, y]);
  // Android draws edge to edge, so a pop-up isn't pushed up by the keyboard (and KeyboardAvoidingView misjudges it there):
  // lift the sheet by however much of it the keyboard covers — measured, so a phone that does resize isn't lifted twice
  const { height: winH } = useWindowDimensions();
  const [rootH, setRootH] = useState(0);
  const [kbTop, setKbTop] = useState<number | null>(null);
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const show = Keyboard.addListener('keyboardDidShow', e => setKbTop(e.endCoordinates.screenY));
    const hide = Keyboard.addListener('keyboardDidHide', () => setKbTop(null));
    return () => { show.remove(); hide.remove(); };
  }, []);
  const lift = kbTop !== null && rootH ? Math.max(0, rootH - kbTop) : 0;
  // never taller than the space left: the rest scrolls, so the field being typed in and the send button stay in reach
  const room = (rootH || winH) - lift - insets.top - 12;
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding" enabled={Platform.OS === 'ios'}>
        <View style={{ flex: 1 }} onLayout={e => setRootH(e.nativeEvent.layout.height)}>
          <Pressable style={s.veil} onPress={onClose} accessibilityLabel={t('common.close')} />
          <Animated.View style={[s.sheet, { bottom: lift, maxHeight: room, paddingBottom: lift ? 12 : 26 + insets.bottom, transform: [{ translateY: y }] }]}>
            <View style={s.grab} />
            <ScrollView style={{ flexGrow: 0, flexShrink: 1 }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} bounces={false}>
              {children}
            </ScrollView>
          </Animated.View>
        </View>
      </KeyboardAvoidingView>
      <ModalToast />
    </Modal>
  );
}

function CreateOption({ icon, bg, fg, title, sub, onPress }: { icon: IconName; bg: string; fg: string; title: string; sub: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [s.opt, pressed && { borderColor: C.acc }]}>
      <IconTile name={icon} bg={bg} fg={fg} size={40} />
      <View style={{ flex: 1 }}>
        <Txt w={700} style={{ fontSize: 13.5 }}>{title}</Txt>
        <Txt style={{ fontSize: 12, color: C.ink2 }}>{sub}</Txt>
      </View>
    </Pressable>
  );
}

/** Event idea for the committee — lands in Events → Your suggestions as "awaiting committee". */
function SuggestForm() {
  const { actions } = useStore();
  const { closeSheet } = useUI();
  const { t } = useT();
  const [title, setTitle] = useState('');
  // picked, not typed: the next three weeks, then a start and an end time (minutes after midnight)
  const [days] = useState(() => nextDays(21));
  const [day, setDay] = useState('');
  const [from, setFrom] = useState<number | null>(null);
  const [to, setTo] = useState<number | null>(null);
  // a new start later than the end clears the end: it is picked again from the times after the start
  const pickFrom = (m: number) => { setFrom(m); if (to !== null && to <= m) setTo(null); };
  // "Fri 11 Dec · 10:30 AM – 1 PM": the committee reads it as written
  const when = day && from !== null && to !== null ? `${day} · ${clock(from)} – ${clock(to)}` : '';
  const [where, setWhere] = useState('');
  const [note, setNote] = useState('');
  const [tried, setTried] = useState(false);
  const ok = title.trim() && when && where.trim();

  const send = () => {
    setTried(true);
    if (!ok) return;
    actions.suggestEvent({ title: title.trim(), when, where: where.trim(), note: note.trim() });
    closeSheet();
  };
  const miss = (v: string) => tried && !v.trim() && { borderColor: C.bad };

  return (
    <View>
      <IconTile name="bulb-outline" size={54} radius={27} bg={C.goodBg} fg={C.good} style={{ alignSelf: 'center', marginBottom: 8 }} />
      <Txt w={800} style={{ fontSize: 14, textAlign: 'center' }}>{t('sheet.event.t')}</Txt>
      <Meta style={{ textAlign: 'center', marginTop: 2, marginBottom: 10 }}>{t('sug.desc')}</Meta>
      <Meta style={s.label}>{t('sug.name')}</Meta>
      <Input value={title} onChangeText={setTitle} placeholder={t('sug.namePh')} maxLength={80} style={miss(title)} />
      <Meta style={s.label}>{t('sug.date')}</Meta>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }} style={{ flexGrow: 0 }}>
        {days.map(d => <Chip key={d} label={d} on={day === d} onPress={() => setDay(d)} />)}
      </ScrollView>
      <Meta style={s.label}>{t('sug.from')}</Meta>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }} style={{ flexGrow: 0 }}>
        {STARTS.map(m => <Chip key={m} label={clock(m)} on={from === m} onPress={() => pickFrom(m)} />)}
      </ScrollView>
      <Meta style={s.label}>{t('sug.to')}</Meta>
      {from === null ? <Meta>{t('sug.fromFirst')}</Meta> : (
        <ScrollView key={from} horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }} style={{ flexGrow: 0 }}>
          {ENDS.filter(m => m > from).map(m => <Chip key={m} label={clock(m)} on={to === m} onPress={() => setTo(m)} />)}
        </ScrollView>
      )}
      {tried && !when && <Meta style={{ color: C.bad }}>{t('sug.pickWhen')}</Meta>}
      <Meta style={s.label}>{t('sug.where')}</Meta>
      <Input value={where} onChangeText={setWhere} placeholder={t('sug.wherePh')} maxLength={60} style={miss(where)} />
      <Meta style={s.label}>{t('sug.note')}</Meta>
      <Input value={note} onChangeText={setNote} placeholder={t('sug.notePh')} multiline maxLength={300} style={{ minHeight: 64, textAlignVertical: 'top' }} />
      {tried && !ok && <Meta style={{ color: C.bad, marginTop: 6 }}>{t('sug.req')}</Meta>}
      <Btn icon="send" label={t('sug.send')} onPress={send} style={{ marginTop: 12 }} />
    </View>
  );
}

/** half-hour steps, in minutes after midnight: an event starts 6 AM – 10 PM and ends by 11 PM */
const STARTS = Array.from({ length: 33 }, (_, i) => 360 + i * 30);
const ENDS = Array.from({ length: 34 }, (_, i) => 390 + i * 30);
/** 390 → "6:30 AM", 720 → "12 PM" */
function clock(m: number) {
  const h = Math.floor(m / 60), min = m % 60;
  return `${h % 12 || 12}${min ? ':' + String(min).padStart(2, '0') : ''} ${h < 12 ? 'AM' : 'PM'}`;
}

const CATS = ['General', 'Help received', 'Motivation', 'Kindness'];
const RECIPIENTS = ['The whole community', 'Arjun Mehta (T1-1503)', 'Rohit Sharma (T2-0704)', 'Neha Iyer (T5-0110)', 'Security team'];
/** connected: the groups anyone can thank; neighbours are found by name or flat from the society's own list */
const GROUPS = ['The whole community', 'Security team', 'Housekeeping team'];
/** the "A flat" chip; a note to a flat goes to "Flat T2-0704" */
const FLAT_PICK = '__flat__', FLAT = 'Flat ';
/** "T2-0704" → "T2": the tower a flat is in, for narrowing the list; none when the code has no tower part */
const towerOf = (code: string) => (code.includes('-') ? code.split('-')[0]! : '');

/** The flats that have someone on the app, picked from a list — no typing, so no keyboard over the sheet. */
function FlatDropdown({ flats, value, onPick, open, setOpen }: {
  flats: { code: string; n: number }[]; value: string | null; onPick: (code: string) => void; open: boolean; setOpen: (v: boolean) => void;
}) {
  const { t } = useT();
  const towers = [...new Set(flats.map(f => towerOf(f.code)).filter(Boolean))];
  const [tower, setTower] = useState('');
  const shown = tower ? flats.filter(f => towerOf(f.code) === tower) : flats;
  const chosen = flats.find(f => f.code === value);
  return (
    <View style={{ marginTop: 8 }}>
      <Pressable onPress={() => setOpen(!open)} accessibilityRole="button" accessibilityState={{ expanded: open }}
        accessibilityLabel={chosen ? `${chosen.code}, ${t('grat.flatN', { n: chosen.n })}` : t('grat.chooseFlat')}
        style={[s.select, open && { borderColor: C.ai }]}>
        <Icon name="home-outline" size={17} color={chosen ? C.ai : C.ink3} />
        <Txt w={chosen ? 700 : 500} style={{ flex: 1, fontSize: 14, color: chosen ? C.ink : C.ink3 }} numberOfLines={1}>
          {chosen ? `${chosen.code} · ${t('grat.flatN', { n: chosen.n })}` : t('grat.chooseFlat')}
        </Txt>
        <Icon name={open ? 'chevron-up' : 'chevron-down'} size={18} color={C.ink2} />
      </Pressable>
      {open && (
        <View style={s.dropdown}>
          {towers.length > 1 && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={{ flexGrow: 0 }}
              contentContainerStyle={{ gap: 6, padding: 8, paddingBottom: 4 }}>
              <Chip label={t('grat.allTowers')} on={!tower} onPress={() => setTower('')} />
              {towers.map(x => <Chip key={x} label={x} on={tower === x} onPress={() => setTower(x)} />)}
            </ScrollView>
          )}
          <ScrollView style={{ maxHeight: 220 }} nestedScrollEnabled keyboardShouldPersistTaps="handled">
            {shown.map(f => {
              const on = f.code === value;
              return (
                <Pressable key={f.code} onPress={() => { onPick(f.code); setOpen(false); }} accessibilityRole="button" accessibilityState={{ selected: on }}
                  style={({ pressed }) => [s.option, (pressed || on) && { backgroundColor: C.aiBg }]}>
                  <Txt w={on ? 800 : 600} style={{ flex: 1, fontSize: 14, color: on ? C.ai : C.ink }}>{f.code}</Txt>
                  <Meta>{t('grat.flatN', { n: f.n })}</Meta>
                  {on && <Icon name="checkmark" size={17} color={C.ai} />}
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      )}
    </View>
  );
}

function GratitudeForm() {
  const { actions } = useStore();
  const { toast, closeSheet } = useUI();
  const { t, tx } = useT();
  const [text, setText] = useState('');
  const [cat, setCat] = useState(CATS[0]);
  const [to, setTo] = useState(RECIPIENTS[0]);
  const [sending, setSending] = useState(false);
  const [find, setFind] = useState('');
  const [everyone] = useState(neighbourLabels);
  const needle = find.trim().toLowerCase();
  const found = needle.length >= 2 ? everyone.filter(n => n.toLowerCase().includes(needle)).slice(0, 6) : [];
  // a whole flat: picked from a dropdown of the flats that have someone on the app
  const [flats] = useState(neighbourFlats);
  const [flatMode, setFlatMode] = useState(false);
  const [flat, setFlat] = useState<string | null>(null);
  const [flatOpen, setFlatOpen] = useState(false);
  const pickFlat = (code: string) => { setFlat(code); setTo(FLAT + code); };
  // the groups (with "A flat" where there are flats to pick), the neighbour already chosen, and whoever the search turns up
  const groups = flats.length ? [GROUPS[0]!, GROUPS[1]!, FLAT_PICK, ...GROUPS.slice(2)] : GROUPS;
  const choices = LIVE ? [...new Set([...groups, ...(GROUPS.includes(to) || !to || to.startsWith(FLAT) ? [] : [to]), ...found])] : RECIPIENTS;
  const pick = (r: string) => {
    // "A flat": the list opens straight away the first time; the flat picked before is kept
    if (r === FLAT_PICK) { Keyboard.dismiss(); setFlatMode(true); setTo(flat ? FLAT + flat : ''); setFlatOpen(!flat); return; }
    setFlatMode(false);
    setFlatOpen(false);
    setTo(r);
  };

  const send = () => {
    const note = text.trim();
    if (!note) { toast(t('grat.writeFirst'), 'create'); return; }
    if (flatMode && !to.startsWith(FLAT)) { toast(t('grat.pickFlat'), 'home'); return; }
    setSending(true);
    actions.sendGratitude(note, cat, to);
    closeSheet();
  };

  return (
    <View>
      <IconTile name="mail-open-outline" size={54} radius={27} bg={C.aiBg} fg={C.ai} style={{ alignSelf: 'center', marginBottom: 8 }} />
      <Txt w={800} style={{ fontSize: 14, textAlign: 'center' }}>{t('grat.title')}</Txt>
      <Meta style={{ textAlign: 'center', marginTop: 2, marginBottom: 10 }}>
        {t('grat.desc')}
      </Meta>
      <Input
        style={{ minHeight: 80, textAlignVertical: 'top' }}
        multiline maxLength={200} value={text} onChangeText={setText}
        placeholder={t('grat.placeholder')}
      />
      <Meta style={{ textAlign: 'right', marginVertical: 4 }}>{text.length} / 200</Meta>
      <View style={s.chips}>
        {CATS.map(c => <Chip key={c} label={tx('gcat', c)} on={cat === c} onPress={() => setCat(c)} />)}
      </View>
      <Meta style={{ marginTop: 6, marginBottom: 2, color: C.ink2 }}>{t('grat.sendTo')}</Meta>
      <View style={s.chips}>
        {choices.map(r => r === FLAT_PICK
          ? <Chip key={r} label={to.startsWith(FLAT) ? tx('to', to) : t('grat.aFlat')} on={flatMode} onPress={() => pick(r)} />
          : <Chip key={r} label={tx('to', r)} on={!flatMode && to === r} onPress={() => pick(r)} />)}
      </View>
      {flatMode ? <FlatDropdown flats={flats} value={flat} onPick={pickFlat} open={flatOpen} setOpen={setFlatOpen} /> :LIVE && everyone.length > 0 && <Input value={find} onChangeText={setFind} placeholder={t('grat.findNeighbour')} style={{ marginTop: 8 }} accessibilityLabel={t('grat.findNeighbour')} />}
      <Btn variant="gradient" icon="heart" label={t('grat.title')} onPress={send} disabled={sending} style={{ marginTop: 10 }} />
    </View>
  );
}

export function Chip({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={[s.chip, on && { backgroundColor: C.ai, borderColor: C.ai }]}>
      <Txt w={700} style={[{ fontSize: 12, color: C.ink2 }, on && { color: '#fff' }]}>{label}</Txt>
    </Pressable>
  );
}

function MenuRow({ icon, label, sub, tone, onPress }: { icon: IconName; label: string; sub?: string; tone?: 'bad'; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => [s.menuRow, pressed && { backgroundColor: C.dimBg }]}>
      <Icon name={icon} size={20} color={tone === 'bad' ? C.bad : C.ink2} />
      <View style={{ flex: 1 }}>
        <Txt w={700} style={{ fontSize: 14, color: tone === 'bad' ? C.bad : C.ink }}>{label}</Txt>
        {!!sub && <Meta>{sub}</Meta>}
      </View>
    </Pressable>
  );
}

/** "⋯" on a post or reply: copy it; report or block someone else's; delete your own. */
function ItemMenu() {
  const { item, closeSheet, toast } = useUI();
  const { state, actions } = useStore();
  const { t } = useT();
  const router = useRouter();
  if (!item) return null;
  const mine = item.by === ME.name;
  const reported = state.reported.includes(item.id);
  const copy = async () => {
    closeSheet();
    try {
      if (!Clipboard) throw new Error('no clipboard');
      await Clipboard.setStringAsync(item.text);
      toast(t('menu.copied'), 'copy');
    } catch {
      toast(t('menu.copyFail'), 'copy');
    }
  };
  return (
    <View>
      <Txt w={800} style={{ fontSize: 14, marginBottom: 6 }}>{t(item.kind === 'post' ? 'menu.post' : 'menu.reply')}</Txt>
      <Meta numberOfLines={2} style={{ marginBottom: 8 }}>{item.text}</Meta>
      <MenuRow icon="copy-outline" label={t('menu.copy')} onPress={copy} />
      {mine ? (
        <MenuRow icon="trash-outline" tone="bad" label={t('menu.delete')} onPress={() => {
          closeSheet();
          confirm(t('menu.deleteT'), t('menu.deleteB'), t('menu.delete'), t('common.cancel'), () => {
            actions.deleteMine(item.discId, item.kind === 'reply' ? item.id : undefined);
            if (item.kind === 'post') router.navigate('/discussions');
          });
        }} />
      ) : (
        <>
          <MenuRow icon="flag-outline" label={t(reported ? 'menu.reportedAlready' : 'menu.report')} sub={t('menu.reportS')}
            onPress={() => { closeSheet(); if (!reported) actions.report(item); }} />
          <MenuRow icon="eye-off-outline" tone="bad" label={t('menu.block', { name: item.by })} sub={t('menu.blockS')}
            onPress={() => {
              closeSheet();
              confirm(t('menu.blockT', { name: item.by }), t('menu.blockB'), t('menu.blockOk'), t('common.cancel'), () => actions.block(item.by));
            }} />
        </>
      )}
    </View>
  );
}

/** Root-level sheets, opened from the tab bar "+" and from Home. */
export function Sheets() {
  const router = useRouter();
  const { sheet, closeSheet, openSheet } = useUI();
  const { actions } = useStore();
  const { t } = useT();

  return (
    <BottomSheet visible={sheet !== null} onClose={closeSheet}>
      {sheet === 'create' && (
        <View>
          <Txt w={800} style={{ fontSize: 14, marginBottom: 10 }}>{t('sheet.create')}</Txt>
          <CreateOption icon="chatbubbles-outline" bg={C.accBg} fg={C.acc} title={t('sheet.disc.t')} sub={t('sheet.disc.s')}
            onPress={() => { closeSheet(); router.navigate('/compose'); }} />
          <CreateOption icon="construct-outline" bg="#FEF0DC" fg="#B54708" title={t('sheet.issue.t')} sub={t('sheet.issue.s')}
            onPress={() => { closeSheet(); router.navigate('/assistant'); actions.sendChat('Report an issue'); }} />
          <CreateOption icon="document-text-outline" bg="#FFF4E5" fg="#B54708" title={t('sheet.form.t')} sub={t('sheet.form.s')}
            onPress={() => { closeSheet(); router.navigate('/issues/new'); }} />
          <CreateOption icon="heart-outline" bg="#FCE7F3" fg="#BE185D" title={t('sheet.grat.t')} sub={t('sheet.grat.s')}
            onPress={() => openSheet('gratitude')} />
          <CreateOption icon="calendar-outline" bg={C.goodBg} fg={C.good} title={t('sheet.event.t')} sub={t('sheet.event.s')}
            onPress={() => openSheet('suggest')} />
        </View>
      )}
      {sheet === 'gratitude' && <GratitudeForm />}
      {sheet === 'suggest' && <SuggestForm />}
      {sheet === 'item' && <ItemMenu />}
    </BottomSheet>
  );
}

const s = StyleSheet.create({
  veil: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(6,10,18,.45)' },
  sheet: { position: 'absolute', left: 0, right: 0, bottom: 0, backgroundColor: '#fff', borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingTop: 16, paddingHorizontal: 16 },
  grab: { width: 40, height: 4, borderRadius: 99, backgroundColor: '#D6DDE8', alignSelf: 'center', marginBottom: 14 },
  opt: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderWidth: 1, borderColor: C.line, borderRadius: 14, marginBottom: 8 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginVertical: 4 },
  label: { color: C.ink2, marginTop: 8, marginBottom: 4 },
  menuRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, paddingHorizontal: 6, borderRadius: 10, minHeight: 48 },
  chip: { borderWidth: 1, borderColor: C.line, backgroundColor: '#fff', borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7 },
  select: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48, paddingHorizontal: 14, borderWidth: 1, borderColor: C.line, borderRadius: 12, backgroundColor: '#fff' },
  dropdown: { marginTop: 6, borderWidth: 1, borderColor: C.line, borderRadius: 12, backgroundColor: '#fff', overflow: 'hidden' },
  option: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 46, paddingHorizontal: 14, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
});
