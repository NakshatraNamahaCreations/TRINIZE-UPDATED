/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * Native modules added after the development build on the test phone was made. A module whose
 * native half is missing throws at import, so each loader returns null instead — screens then fall
 * back (in-memory state, a "needs the latest build" toast) until `npx expo run:android` rebuilds it.
 */
function optional<T>(load: () => T): T | null {
  try {
    return load();
  } catch {
    return null;
  }
}

export const AsyncStorage = optional<typeof import('@react-native-async-storage/async-storage').default>(
  () => require('@react-native-async-storage/async-storage').default,
);
export const ImagePicker = optional<typeof import('expo-image-picker')>(() => require('expo-image-picker'));
/** plays videos sent with issues; an older build without it opens them in the phone's own player */
export const Video = optional<typeof import('expo-video')>(() => require('expo-video'));
/** legacy API on purpose: its system "new event" form needs no calendar permission on Android */
export const CalendarForm = optional<typeof import('expo-calendar/legacy')>(() => require('expo-calendar/legacy'));
export const Notifications = optional<typeof import('expo-notifications')>(() => require('expo-notifications'));
export const Localization = optional<typeof import('expo-localization')>(() => require('expo-localization'));
export const SplashScreen = optional<typeof import('expo-splash-screen')>(() => require('expo-splash-screen'));
export const Clipboard = optional<typeof import('expo-clipboard')>(() => require('expo-clipboard'));
/** encrypted on-device storage (Android Keystore / iOS Keychain) — used for the sign-in state */
export const SecureStore = optional<typeof import('expo-secure-store')>(() => require('expo-secure-store'));
/** the phone's GPS — the property manager checks in and out of a visit only at the society */
export const Location = optional<typeof import('expo-location')>(() => require('expo-location'));
