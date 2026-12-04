import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { api, LIVE } from './api';
import { Notifications } from './native';
import { askPermission } from './notify';

/*
 * Push to this phone (QA A-02). After sign-in the app asks for notification permission once, gets this phone's
 * Expo push token and gives it to the server, which pushes a plain "Your request has an update" with every
 * in-app notification (backend lib/push.ts). Signing out hands the token back, so a phone that changed hands
 * stops hearing about the previous person.
 *
 * It needs the app's EAS project id (app.json → extra.eas.projectId) and, for Android, a Firebase project
 * (google-services.json in the build). Without them this does nothing and the in-app list works as before.
 */

let current: string | null = null;
/** the token this phone registered, if any — sent with sign-out so the server forgets it */
export const pushToken = () => current;

const projectId = (): string | undefined =>
  (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId ?? Constants.easConfig?.projectId;

export async function registerPush(): Promise<void> {
  const id = projectId();
  if (!LIVE || !Notifications || !id || Platform.OS === 'web') return;
  try {
    if ((await askPermission()) !== 'granted') return;
    const { data } = await Notifications.getExpoPushTokenAsync({ projectId: id });
    await api('PUT', '/v1/me/push-token', { token: data, platform: Platform.OS === 'ios' ? 'ios' : 'android' });
    current = data;
  } catch (e) {
    // no Firebase in this build, offline, or the server not updated yet: the in-app list still has everything
    console.warn('[push] not registered', e);
  }
}

export const forgetPush = () => { current = null; };

/** where a tapped notification goes: the screen its in-app twin opens */
export function onPushTap(go: (href: string) => void): () => void {
  if (!Notifications) return () => {};
  try {
    const sub = Notifications.addNotificationResponseReceivedListener(r => {
      const href = (r.notification.request.content.data as { href?: string | null } | undefined)?.href;
      if (href && href.startsWith('/')) go(href);
    });
    return () => sub.remove();
  } catch {
    return () => {};
  }
}
