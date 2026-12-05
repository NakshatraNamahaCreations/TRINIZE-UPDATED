import { usePathname, useRouter } from 'expo-router';
import { Tabs } from 'expo-router/js-tabs';
import { useEffect } from 'react';
import { BackHandler, View } from 'react-native';
import { QuickNav } from '@/components/QuickNav';
import { TabBar } from '@/components/TabBar';
import { BottomInsetHandled } from '@/components/ui';

/** the first screen of each tab other than Home */
const TAB_ROOTS = ['/assistant', '/issues', '/profile'];

/** The resident app's tabs, with the floating quick menu over every screen. */
export default function TabsLayout() {
  const router = useRouter();
  const pathname = usePathname();
  // The phone's back button (Android) at the first screen of a tab goes to Home's own first screen — not to whatever
  // inner page Home was left on (QA A-09: Back from My Issues landed in Home › Visitors). Inside a tab, Back steps back
  // through that tab's own screens as before; at Home, it leaves the app as usual.
  useEffect(() => {
    if (!TAB_ROOTS.includes(pathname)) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { router.navigate('/'); return true; });
    return () => sub.remove();
  }, [pathname, router]);
  return (
    <BottomInsetHandled.Provider value>
    <View style={{ flex: 1 }}>
      <Tabs tabBar={props => <TabBar {...props} />} screenOptions={{ headerShown: false }}>
        <Tabs.Screen name="(home)" />
        <Tabs.Screen name="assistant" />
        <Tabs.Screen name="issues" />
        <Tabs.Screen name="profile" />
      </Tabs>
      <QuickNav />
    </View>
    </BottomInsetHandled.Provider>
  );
}
