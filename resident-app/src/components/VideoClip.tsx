import { useState } from 'react';
import { Linking, Platform, Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { useT } from '@/i18n';
import { ImagePicker, Video } from '@/lib/native';
import { C } from '@/theme';
import { Icon } from './Icon';
import { Meta, Txt } from './Txt';

/** the server's limit (VIDEO_MAX_MB); checked here first so nobody waits minutes for an upload that will be refused */
export const VIDEO_MAX_MB = 100;
/** a video picked on this phone, not yet uploaded */
export type PickedVideo = { uri: string; bytes?: number; ms?: number };

/** Opens the phone's gallery for a video. Returns what was picked, null when cancelled, or why it can't be used. */
export async function pickVideo(): Promise<PickedVideo | null | 'unavailable' | 'denied' | 'too_big'> {
  if (!ImagePicker) return 'unavailable';
  try {
    // the system picker needs no media permission on current Android / iOS
    const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['videos'] });
    if (res.canceled) return null;
    const a = res.assets[0]!;
    if (a.fileSize && a.fileSize > VIDEO_MAX_MB * 1024 * 1024) return 'too_big';
    // the picker gives milliseconds on phones but seconds in a browser
    const ms = a.duration ? (Platform.OS === 'web' ? a.duration * 1000 : a.duration) : undefined;
    return { uri: a.uri, bytes: a.fileSize ?? undefined, ms };
  } catch {
    return 'denied';
  }
}

const mb = (b?: number) => (b ? (b / 1024 / 1024 < 10 ? (b / 1024 / 1024).toFixed(1) : String(Math.round(b / 1024 / 1024))) + ' MB' : '');
const clock = (ms?: number) => {
  if (!ms) return '';
  const secs = Math.round(ms / 1000);
  return `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
};

/** The picked video before it is sent: how long and how big, and a way to drop it. */
export function PickedVideoRow({ v, onRemove }: { v: PickedVideo; onRemove: () => void }) {
  const { t } = useT();
  const facts = [clock(v.ms), mb(v.bytes)].filter(Boolean).join(' · ');
  return (
    <View style={s.picked}>
      <View style={s.badge}><Icon name="videocam" size={18} color="#fff" /></View>
      <View style={{ flex: 1 }}>
        <Txt w={700} style={{ fontSize: 13 }}>{t('video.selected')}</Txt>
        {!!facts && <Meta style={{ fontSize: 12 }}>{facts}</Meta>}
      </View>
      <Pressable onPress={onRemove} hitSlop={8} accessibilityRole="button" accessibilityLabel={t('video.remove')} style={s.x}>
        <Icon name="close" size={16} color={C.ink2} />
      </Pressable>
    </View>
  );
}

/**
 * A video sent with an issue. Nothing downloads until it is tapped. On a build without the player
 * (older APK) the phone's own video app opens it instead.
 */
export function VideoClip({ uri, style }: { uri: string; style?: StyleProp<ViewStyle> }) {
  const { t } = useT();
  const [on, setOn] = useState(false);
  if (on && Video) return <Player uri={uri} style={style} />;
  return (
    <Pressable
      onPress={() => (Video ? setOn(true) : void Linking.openURL(uri).catch(() => {}))}
      style={[s.box, style]}
      accessibilityRole="button"
      accessibilityLabel={t('video.play')}
    >
      <View style={s.play}><Icon name="play" size={26} color="#fff" /></View>
      <Meta style={s.cap}>{t('video.tap')}</Meta>
    </Pressable>
  );
}

/** only rendered when the player module is in this build */
function Player({ uri, style }: { uri: string; style?: StyleProp<ViewStyle> }) {
  const { useVideoPlayer, VideoView } = Video!;
  const player = useVideoPlayer(uri, p => { p.play(); });
  return <VideoView player={player} style={[s.box, style]} nativeControls contentFit="contain" />;
}

const s = StyleSheet.create({
  box: { width: '100%', height: 200, borderRadius: 10, backgroundColor: '#0B0F17', alignItems: 'center', justifyContent: 'center' },
  play: { width: 54, height: 54, borderRadius: 27, backgroundColor: 'rgba(255,255,255,.18)', alignItems: 'center', justifyContent: 'center', paddingLeft: 3 },
  cap: { color: '#C9CED8', marginTop: 8, fontSize: 12 },
  picked: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderColor: C.line, borderRadius: 12, padding: 10, backgroundColor: '#fff' },
  badge: { width: 36, height: 36, borderRadius: 9, backgroundColor: C.acc, alignItems: 'center', justifyContent: 'center' },
  x: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center', backgroundColor: C.dimBg },
});
