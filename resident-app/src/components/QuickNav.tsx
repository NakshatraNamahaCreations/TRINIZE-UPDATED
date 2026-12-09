import { usePathname, useRouter, type Href } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Keyboard, PanResponder, Pressable, StyleSheet, useWindowDimensions, View, type ViewInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon, Txt, type IconName } from './ui';
import { useT, type Key } from '@/i18n';
import { LIVE } from '@/lib/api';
import { watchDialog } from '@/lib/confirm';
import { useUI } from './Overlay';
import { loadQuickNav, saveQuickNav } from '@/lib/persist';
import { C } from '@/theme';

type Item = { ic: IconName; l: Key; to: Href; bg: string; fg: string };
const ITEMS: Item[] = [
  { ic: 'sparkles', l: 'tab.assistant', to: '/assistant', bg: C.aiBg, fg: C.ai },
  { ic: 'add-circle', l: 'fab.raise', to: '/issues/new', bg: '#FDE9E7', fg: '#B42318' },
  { ic: 'ticket', l: 'tab.issues', to: '/issues', bg: C.accBg, fg: C.acc },
  { ic: 'shield-checkmark', l: 'fab.visitors', to: '/gate', bg: '#E3F3FC', fg: '#0369A1' },
  { ic: 'wallet', l: 'dues.title', to: '/dues', bg: '#E4F7EE', fg: '#067647' },
  { ic: 'chatbubbles', l: 'fab.messages', to: '/messages', bg: '#FCE7F3', fg: '#BE185D' },
  { ic: 'calendar', l: 'fab.visits', to: '/visits', bg: '#EFEAFE', fg: '#6D28D9' },
  // emergency help needs the server; the demo build offers events in its place
  LIVE ? { ic: 'alert-circle', l: 'sos.title', to: '/emergency', bg: '#FDE9E7', fg: C.bad } : { ic: 'calendar-number', l: 'fab.events', to: '/events', bg: '#FEF0DC', fg: '#B54708' },
];
// docked: a slim handle on the screen's edge, inside the gutter every card and row leaves free (cards sit 14 px in and
// their text 28 px in), so it never covers a badge, a button or a phone number. Half a round button still did (test
// report B03; N-10 before it).
const HANDLE_W = 18, HANDLE_H = 62, MOVED = 6;
const leftX = () => 0, rightX = (w: number) => w - HANDLE_W;
/** did that happen in the last moment? (a spin that ended a split second ago) */
const justNow = (at: number) => Date.now() - at < 350;
/** the angle between two neighbouring items on the wheel; a spin always comes to rest on one of these */
const STEP = 360 / ITEMS.length;
/** degrees → a rotate transform, both ways (the items turn back by as much as the wheel turns, so labels stay upright) */
const turn = (v: Animated.Value, sign: 1 | -1) =>
  v.interpolate({ inputRange: [-3600, 3600], outputRange: [`${-3600 * sign}deg`, `${3600 * sign}deg`], extrapolate: 'extend' });

/**
 * A floating quick-menu button for the resident app. It sits at the right edge, can be dragged anywhere
 * (it settles on the nearer side), and a tap opens a circle of the app's main places to jump straight to.
 */
export function QuickNav() {
  const router = useRouter();
  const path = usePathname();
  const { t } = useT();
  const insets = useSafeAreaInsets();
  const { width: W, height: H } = useWindowDimensions();
  const [open, setOpen] = useState(false);
  const [typing, setTyping] = useState(false);
  // out of the way while a dialog or a bottom sheet is up: it must never sit on top of one (test report B03)
  const [dialog, setDialog] = useState(false);
  useEffect(() => watchDialog(setDialog), []);
  const { sheet } = useUI();
  // which edge it is docked on: the icon sits in the half that shows
  const [side, setSide] = useState<'left' | 'right'>('right');

  // where the button rests and the area it may move in; the gesture handler is made once and reads them from here
  const [geo] = useState(() => ({ W, H, minY: 0, maxY: H, x: rightX(W), y: Math.round(H * 0.58) }));
  const [pos] = useState(() => new Animated.ValueXY({ x: geo.x, y: geo.y }));
  const [menu] = useState(() => new Animated.Value(0));

  // on start and after a rotation: keep the button on its side and on screen
  useEffect(() => {
    const minY = insets.top + 64, maxY = H - insets.bottom - 150;
    const x = geo.x + HANDLE_W / 2 < W / 2 ? leftX() : rightX(W), y = Math.min(Math.max(geo.y, minY), maxY);
    Object.assign(geo, { W, H, minY, maxY, x, y });
    pos.setValue({ x, y });
  }, [W, H, insets.top, insets.bottom, geo, pos]);

  // out of the way while the keyboard is up
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', () => setTyping(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setTyping(false));
    return () => { show.remove(); hide.remove(); };
  }, []);

  // the wheel's turn, in degrees; `spin.at` mirrors it so a drag can carry on from wherever it rests
  const [rot] = useState(() => new Animated.Value(0));
  const [spin] = useState(() => ({ at: 0, last: 0, lastT: 0, vel: 0, cx: W / 2, cy: H / 2, still: false, spunAt: 0 }));
  const disc = useRef<ViewInstance>(null);
  useEffect(() => {
    const id = rot.addListener(({ value }) => { spin.at = value; });
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled().then(v => { if (alive) spin.still = v; }).catch(() => {});
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', v => { spin.still = v; });
    return () => { rot.removeListener(id); alive = false; sub.remove(); };
  }, [rot, spin]);

  useEffect(() => {
    Animated.spring(menu, { toValue: open ? 1 : 0, useNativeDriver: true, friction: 7, tension: 70 }).start();
    if (!open) return;
    // opening: the items roll in round the rim and settle in their places
    rot.stopAnimation();
    if (spin.still) { rot.setValue(0); return; }
    rot.setValue(-STEP * 3);
    Animated.timing(rot, { toValue: 0, duration: 650, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [open, menu, rot, spin]);

  // put it back where the resident left it last time, clamped to this screen
  useEffect(() => {
    let live = true;
    loadQuickNav().then(spot => {
      if (!live || !spot || (spot.side !== 'left' && spot.side !== 'right') || typeof spot.down !== 'number') return;
      const down = Math.min(Math.max(spot.down, 0), 1);
      const x = spot.side === 'left' ? leftX() : rightX(geo.W), y = Math.round(geo.minY + down * (geo.maxY - geo.minY));
      Object.assign(geo, { x, y });
      pos.setValue({ x, y });
      setSide(spot.side);
    }).catch(() => {});
    return () => { live = false; };
  }, [geo, pos]);

  const [drag] = useState(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) + Math.abs(g.dy) > MOVED,
    onPanResponderGrant: () => { pos.setOffset({ x: geo.x, y: geo.y }); pos.setValue({ x: 0, y: 0 }); },
    onPanResponderMove: Animated.event([null, { dx: pos.x, dy: pos.y }], { useNativeDriver: false }),
    onPanResponderRelease: (_, g) => {
      pos.flattenOffset();
      // barely moved: that was a tap
      if (Math.abs(g.dx) < MOVED && Math.abs(g.dy) < MOVED) { pos.setValue({ x: geo.x, y: geo.y }); setOpen(true); return; }
      // settle on the nearer side, inside the screen
      geo.x = geo.x + g.dx + HANDLE_W / 2 < geo.W / 2 ? leftX() : rightX(geo.W);
      geo.y = Math.min(Math.max(geo.y + g.dy, geo.minY), geo.maxY);
      Animated.spring(pos, { toValue: { x: geo.x, y: geo.y }, useNativeDriver: false, friction: 7 }).start();
      setSide(geo.x < geo.W / 2 ? 'left' : 'right');
      saveQuickNav({ side: geo.x < geo.W / 2 ? 'left' : 'right', down: geo.maxY > geo.minY ? (geo.y - geo.minY) / (geo.maxY - geo.minY) : 0.5 });
    },
    onPanResponderTerminate: () => { pos.flattenOffset(); Animated.spring(pos, { toValue: { x: geo.x, y: geo.y }, useNativeDriver: false }).start(); },
  }));

  // spin the wheel with a finger: drag round the circle and it turns; let go and it carries on a little, then
  // comes to rest with an item at the top. A short tap is left alone, so it still opens the item under the finger.
  const [wheel] = useState(() => {
    const angle = (x: number, y: number) => (Math.atan2(y - spin.cy, x - spin.cx) * 180) / Math.PI;
    const rest = () => Animated.spring(rot, { toValue: Math.round(spin.at / STEP) * STEP, useNativeDriver: true, friction: 8, tension: 60 }).start();
    // "Capture": once the finger moves, the wheel takes the gesture even when it started on an item's button —
    // otherwise the button keeps it and letting go opens that item instead of spinning
    const moved = (g: { dx: number; dy: number }) => Math.abs(g.dx) + Math.abs(g.dy) > MOVED;
    return PanResponder.create({
      onMoveShouldSetPanResponderCapture: (_, g) => moved(g),
      onMoveShouldSetPanResponder: (_, g) => moved(g),
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: e => {
        spin.spunAt = Date.now();
        rot.stopAnimation();
        spin.last = angle(e.nativeEvent.pageX, e.nativeEvent.pageY);
        spin.lastT = Date.now();
        spin.vel = 0;
      },
      onPanResponderMove: e => {
        const a = angle(e.nativeEvent.pageX, e.nativeEvent.pageY), now = Date.now();
        let d = a - spin.last;
        if (d > 180) d -= 360; else if (d < -180) d += 360; // crossing the left side, where the angle flips sign
        spin.last = a;
        rot.setValue(spin.at + d);
        spin.vel = d / Math.max(1, now - spin.lastT); // degrees per millisecond
        spin.lastT = now;
      },
      onPanResponderRelease: () => {
        spin.spunAt = Date.now(); // the finger lifting off an item after a spin is not a tap on it
        // a flick keeps turning and slows down; then it settles on the nearest item
        if (Math.abs(spin.vel) > 0.05 && !spin.still) Animated.decay(rot, { velocity: spin.vel, deceleration: 0.996, useNativeDriver: true }).start(rest);
        else rest();
      },
      onPanResponderTerminate: rest,
    });
  });

  const go = (to: Href) => {
    // some platforms still hand the item its press when a spin ends on top of it: ignore that one
    if (justNow(spin.spunAt)) return;
    setOpen(false);
    // Back on the screen it opens returns here, not to the top of whichever tab that screen lives in
    router.navigate(typeof to === 'string' && to !== path ? { pathname: to, params: { from: path } } as Href : to);
  };

  // the circle: items evenly round the rim, the close button in the middle
  const D = Math.min(W - 36, 330), R = D / 2 - 50, ITEM_W = 76;
  return (
    <>
      {open && (
        <View style={[StyleSheet.absoluteFill, s.layer]}>
          <Pressable style={[StyleSheet.absoluteFill, s.backdrop]} onPress={() => setOpen(false)} accessibilityLabel={t('fab.close')} />
          <Animated.View {...wheel.panHandlers}
            // the wheel turns about its middle; measured on screen so a finger's angle is taken from the right spot
            ref={disc} onLayout={() => disc.current?.measureInWindow((x, y, w, h) => { spin.cx = x + w / 2; spin.cy = y + h / 2; })}
            style={[s.disc, { width: D, height: D, borderRadius: D / 2, left: (W - D) / 2, top: (H - D) / 2, opacity: menu, transform: [{ scale: menu.interpolate({ inputRange: [0, 1], outputRange: [0.4, 1] }) }] }]}>
            <Animated.View style={[StyleSheet.absoluteFill, { transform: [{ rotate: turn(rot, 1) }] }]}>
              {ITEMS.map((it, i) => {
                const a = (-90 + i * STEP) * (Math.PI / 180);
                return (
                  <Animated.View key={it.l} style={[s.item, { width: ITEM_W, left: D / 2 + R * Math.cos(a) - ITEM_W / 2, top: D / 2 + R * Math.sin(a) - 32, transform: [{ rotate: turn(rot, -1) }] }]}>
                    <Pressable onPress={() => go(it.to)} accessibilityRole="button" accessibilityLabel={t(it.l)}
                      style={({ pressed }) => [{ alignItems: 'center', gap: 4 }, pressed && { transform: [{ scale: 0.92 }] }]}>
                      <View style={[s.itemIc, { backgroundColor: it.bg }]}><Icon name={it.ic} size={21} color={it.fg} /></View>
                      <Txt w={700} style={s.itemL} numberOfLines={2}>{t(it.l)}</Txt>
                    </Pressable>
                  </Animated.View>
                );
              })}
            </Animated.View>
            <Pressable onPress={() => setOpen(false)} accessibilityRole="button" accessibilityLabel={t('fab.close')} style={[s.close, { left: D / 2 - 28, top: D / 2 - 28 }]}>
              <Icon name="close" size={26} color="#fff" />
            </Pressable>
          </Animated.View>
        </View>
      )}
      {!open && !typing && !dialog && !sheet && (
        <Animated.View
          {...drag.panHandlers}
          accessible accessibilityRole="button" accessibilityLabel={t('fab.menu')} accessibilityHint={t('fab.hint')} onAccessibilityTap={() => setOpen(true)}
          style={[s.fab, side === 'left' ? s.fabLeft : s.fabRight, { transform: pos.getTranslateTransform() }]}
        >
          {/* one clear mark: a 13 px grid with a bar under it was too small to read in an 18 px strip */}
          <Icon name="apps" size={15} color="#fff" />
        </Animated.View>
      )}
    </>
  );
}

const s = StyleSheet.create({
  layer: { zIndex: 50, elevation: 50 },
  backdrop: { backgroundColor: 'rgba(23,19,49,0.45)' },
  disc: { position: 'absolute', backgroundColor: '#fff', shadowColor: '#171331', shadowOpacity: 0.25, shadowRadius: 24, shadowOffset: { width: 0, height: 10 }, elevation: 24 },
  item: { position: 'absolute', alignItems: 'center', gap: 4 },
  itemIc: { width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center' },
  itemL: { fontSize: 10.5, color: C.ink2, textAlign: 'center', lineHeight: 13 },
  close: { position: 'absolute', width: 56, height: 56, borderRadius: 28, backgroundColor: C.acc, alignItems: 'center', justifyContent: 'center' },
  fab: {
    position: 'absolute', left: 0, top: 0, width: HANDLE_W, height: HANDLE_H, backgroundColor: C.acc, alignItems: 'center', justifyContent: 'center',
    zIndex: 40, elevation: 6, shadowColor: '#7C55F7', shadowOpacity: 0.35, shadowRadius: 6, shadowOffset: { width: 0, height: 2 },
  },
  fabRight: { borderTopLeftRadius: HANDLE_W, borderBottomLeftRadius: HANDLE_W },
  fabLeft: { borderTopRightRadius: HANDLE_W, borderBottomRightRadius: HANDLE_W },
});
