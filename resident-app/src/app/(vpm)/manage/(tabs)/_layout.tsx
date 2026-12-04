import { usePathname, useRouter } from 'expo-router';
import { Tabs } from 'expo-router/js-tabs';
import type { BottomTabBarProps } from 'expo-router/js-tabs';
import { useCallback, useEffect, useState } from 'react';
import { Animated, BackHandler, Keyboard, Platform, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useUI } from '@/components/Overlay';
import { Icon, Txt, type IconName } from '@/components/ui';
import { useT, type Key } from '@/i18n';
import { useHub, VpmHubProvider, waitingReply } from '@/lib/vpmHub';
import { C } from '@/theme';

/** the order on the bar */
const ORDER = ['index', 'societies', 'visits', 'requests', 'messages'];
/** [at rest, selected] */
const ITEMS: Record<string, { ic: [IconName, IconName]; label: Key }> = {
  index: { ic: ['sunny-outline', 'sunny'], label: 'pm.tab.today' },
  societies: { ic: ['business-outline', 'business'], label: 'pm.tab.societies' },
  visits: { ic: ['calendar-outline', 'calendar'], label: 'pm.tab.visits' },
  requests: { ic: ['file-tray-outline', 'file-tray-full'], label: 'pm.tab.requests' },
  messages: { ic: ['chatbubble-ellipses-outline', 'chatbubble-ellipses'], label: 'pm.tab.messages' },
};

/** The property manager's app: Today · Societies · Visits · Requests · Messages. Every inner screen opens over it. */
/** the first screen of each tab other than Today */
const TAB_ROOTS = ['/manage/societies', '/manage/visits', '/manage/requests', '/manage/messages'];

export default function VpmTabs() {
  const router = useRouter();
  const pathname = usePathname();
  // the phone's back button at a tab's first screen goes to Today, as in the resident app (QA A-09)
  useEffect(() => {
    if (!TAB_ROOTS.includes(pathname)) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { router.navigate('/manage'); return true; });
    return () => sub.remove();
  }, [pathname, router]);
  const { toast } = useUI();
  const { t } = useT();
  const onError = useCallback((m: string) => toast(m || t('live.failed'), 'alert-circle'), [toast, t]);
  return (
    <VpmHubProvider onError={onError}>
      <Tabs tabBar={p => <VpmTabBar {...p} />} screenOptions={{ headerShown: false }}>
        {/* in file order, as the router first builds them — a different order here makes it rebuild the tabs on start;
            the bar below draws them in the order the manager reads them */}
        <Tabs.Screen name="index" />
        <Tabs.Screen name="messages" />
        <Tabs.Screen name="requests" />
        <Tabs.Screen name="societies" />
        <Tabs.Screen name="visits" />
      </Tabs>
    </VpmHubProvider>
  );
}

function VpmTabBar({ state, emitter, navigateToTab }: BottomTabBarProps) {
  const insets = useSafeAreaInsets();
  const { t } = useT();
  const { me, convos } = useHub();
  const keyboard = useKeyboardVisible();
  if (keyboard) return null;
  // the same counts the screens show: requests that need the manager, and residents waiting for an answer
  const badge: Record<string, number> = {
    requests: (me?.societies ?? []).reduce((n, so) => n + (so.needs ?? 0), 0),
    messages: convos.filter(waitingReply).length,
  };
  return (
    <View style={[s.nav, { paddingBottom: 8 + insets.bottom }]} accessibilityRole="tablist">
      {state.routes.map((route, index) => ({ route, index })).sort((a, b) => ORDER.indexOf(a.route.name) - ORDER.indexOf(b.route.name)).map(({ route, index }) => {
        const meta = ITEMS[route.name];
        if (!meta) return null;
        const focused = state.index === index;
        const onPress = () => {
          const e = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
          if (!focused && !e.defaultPrevented) navigateToTab(route.key);
        };
        const n = badge[route.name] ?? 0;
        return <Item key={route.key} icon={meta.ic[focused ? 1 : 0]} label={t(meta.label)} focused={focused} badge={n} onPress={onPress}
          a11y={n ? `${t(meta.label)}, ${t('pm.tab.badge', { n })}` : t(meta.label)} />;
      })}
    </View>
  );
}

function Item({ icon, label, focused, badge, onPress, a11y }: { icon: IconName; label: string; focused: boolean; badge: number; onPress: () => void; a11y: string }) {
  const [on] = useState(() => new Animated.Value(focused ? 1 : 0));
  useEffect(() => { Animated.spring(on, { toValue: focused ? 1 : 0, speed: 16, bounciness: 10, useNativeDriver: true }).start(); }, [focused, on]);
  const fg = focused ? C.acc : C.ink2;
  return (
    <Pressable onPress={onPress} style={s.item} accessibilityRole="tab" accessibilityState={{ selected: focused }} accessibilityLabel={a11y}>
      <Animated.View style={{ transform: [{ translateY: on.interpolate({ inputRange: [0, 1], outputRange: [0, -1] }) }, { scale: on.interpolate({ inputRange: [0, 1], outputRange: [1, 1.08] }) }] }}>
        <Icon name={icon} size={23} color={fg} />
        {badge > 0 && <View style={s.badge}><Txt w={800} style={s.badgeT}>{badge > 99 ? '99+' : badge}</Txt></View>}
      </Animated.View>
      <Txt w={focused ? 800 : 600} style={[s.label, { color: fg }]} numberOfLines={1}>{label}</Txt>
    </Pressable>
  );
}

/** Android resizes the window for the keyboard, which would float the bar above it. */
function useKeyboardVisible() {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const a = Keyboard.addListener('keyboardDidShow', () => setShown(true));
    const b = Keyboard.addListener('keyboardDidHide', () => setShown(false));
    return () => { a.remove(); b.remove(); };
  }, []);
  return shown;
}

const s = StyleSheet.create({
  nav: { flexDirection: 'row', borderTopWidth: 1, borderTopColor: C.line, backgroundColor: '#fff', paddingTop: 8, paddingHorizontal: 4 },
  item: { flex: 1, alignItems: 'center', gap: 3, paddingVertical: 3, minHeight: 48 },
  label: { fontSize: 11.5 },
  // the number sits dead centre: Android's extra font padding is switched off and the line is as tall as the circle's inside
  badge: { position: 'absolute', top: -7, right: -11, minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 3, backgroundColor: '#E5483D', borderWidth: 2, borderColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  badgeT: { color: '#fff', fontSize: 10.5, lineHeight: 16, textAlign: 'center', textAlignVertical: 'center', includeFontPadding: false },
});
