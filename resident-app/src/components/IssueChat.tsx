import { useCallback, useEffect, useState } from 'react';
import { Image, Pressable, StyleSheet, View } from 'react-native';
import { useT } from '@/i18n';
import { ApiError, LIVE } from '@/lib/api';
import { fetchIssueMessages, sendIssueMessage, type IssueMessage } from '@/lib/live';
import { ImagePicker } from '@/lib/native';
import { useStore } from '@/store/store';
import { C } from '@/theme';
import { Icon } from './Icon';
import { useUI } from './Overlay';
import { Card, Input, Sect } from './ui';
import { PickedVideoRow, pickVideo, VIDEO_MAX_MB, type PickedVideo } from './VideoClip';
import { Meta, Txt } from './Txt';

/**
 * The resident ↔ society office conversation inside one issue, and the one place to write to the office about it:
 * a message, or (while the issue is open) a photo or video with a line about it. Connected to the API only.
 */
export function IssueChat({ issueId, canPhoto = false }: { issueId: string; canPhoto?: boolean }) {
  const { t } = useT();
  const { toast } = useUI();
  const { actions } = useStore();
  const [list, setList] = useState<IssueMessage[]>([]);
  const [text, setText] = useState('');
  const [photo, setPhoto] = useState<string | undefined>();
  const [video, setVideo] = useState<PickedVideo | undefined>();

  const load = useCallback(() => { fetchIssueMessages(issueId).then(setList).catch(() => {}); }, [issueId]);
  useEffect(() => {
    if (!LIVE) return;
    load();
    const h = setInterval(load, 20_000); // the office may reply while the ticket is open
    return () => clearInterval(h);
  }, [load]);
  if (!LIVE) return null;

  const pick = async () => {
    if (!ImagePicker) { toast(t('issue.photoUnavailable'), 'image'); return; }
    try {
      // the system photo picker needs no media permission on current Android / iOS
      const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.6 });
      if (!res.canceled) setPhoto(res.assets[0].uri);
    } catch { toast(t('issue.photoDenied'), 'image'); }
  };
  const pickClip = async () => {
    const v = await pickVideo();
    if (v === 'unavailable') toast(t('video.unavailable'), 'videocam');
    else if (v === 'denied') toast(t('video.denied'), 'videocam');
    else if (v === 'too_big') toast(t('video.tooBig', { mb: VIDEO_MAX_MB }), 'videocam');
    else if (v) setVideo(v);
  };
  const send = async () => {
    const v = text.trim();
    if (!v && !photo && !video) return;
    // a photo or video goes onto the issue itself (with the line written about it), where the office and the vendor see it
    if (photo || video) { actions.addIssueUpdate(issueId, v, photo, video?.uri); setText(''); setPhoto(undefined); setVideo(undefined); return; }
    setText('');
    try { setList(await sendIssueMessage(issueId, v)); } catch (e) { setText(v); toast(e instanceof ApiError ? e.message : t('live.failed'), 'alert-circle'); }
  };
  const ready = !!text.trim() || !!photo || !!video;

  return (
    <>
      <Sect title={t('issue.chat')} />
      <Card>
        {!list.length && <Meta>{t(canPhoto ? 'issue.chatEmptyPhoto' : 'issue.chatEmpty')}</Meta>}
        {list.map(m => {
          const mine = m.from === 'resident';
          return (
            <View key={m.id} style={[s.msg, mine ? s.mine : s.theirs]}>
              {!mine && <Txt w={700} style={{ fontSize: 12, color: C.acc }}>{t('issue.office')}</Txt>}
              <Txt style={{ fontSize: 13, lineHeight: 19, color: mine ? '#fff' : C.ink }}>{m.text}</Txt>
            </View>
          );
        })}
        {!!photo && (
          <View style={{ marginTop: 10 }}>
            <Image source={{ uri: photo }} style={s.photo} resizeMode="cover" />
            <Pressable onPress={() => setPhoto(undefined)} accessibilityRole="button" accessibilityLabel={t('issue.removePhoto')} hitSlop={8} style={s.remove}>
              <Icon name="close" size={16} color="#fff" />
            </Pressable>
          </View>
        )}
        {!!video && <View style={{ marginTop: 10 }}><PickedVideoRow v={video} onRemove={() => setVideo(undefined)} /></View>}
        <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8, marginTop: 10 }}>
          {canPhoto && (
            <Pressable onPress={pick} accessibilityRole="button" accessibilityLabel={t('issue.addPhoto')} style={s.attach}>
              <Icon name="camera-outline" size={20} color={C.acc} />
            </Pressable>
          )}
          {canPhoto && (
            <Pressable onPress={pickClip} accessibilityRole="button" accessibilityLabel={t('video.add')} style={s.attach}>
              <Icon name="videocam-outline" size={20} color={C.acc} />
            </Pressable>
          )}
          <Input value={text} onChangeText={setText} placeholder={t(video ? 'issue.videoNotePh' : photo ? 'issue.photoNotePh' : 'issue.chatPh')} maxLength={1000} multiline style={{ flex: 1, maxHeight: 110 }} accessibilityLabel={t('issue.chatPh')} />
          <Pressable onPress={send} disabled={!ready} accessibilityRole="button" accessibilityLabel={t('ai.send')} style={[s.send, !ready && { opacity: 0.45 }]}><Icon name="send" size={17} color="#fff" /></Pressable>
        </View>
      </Card>
    </>
  );
}

const s = StyleSheet.create({
  msg: { maxWidth: '86%', paddingVertical: 8, paddingHorizontal: 12, borderRadius: 14, marginTop: 6 },
  mine: { alignSelf: 'flex-end', backgroundColor: C.acc, borderBottomRightRadius: 5 },
  theirs: { alignSelf: 'flex-start', backgroundColor: C.dimBg, borderBottomLeftRadius: 5 },
  send: { width: 44, height: 44, borderRadius: 22, backgroundColor: C.acc, alignItems: 'center', justifyContent: 'center' },
  attach: { width: 44, height: 44, borderRadius: 22, backgroundColor: C.accBg, borderWidth: 1, borderColor: C.accBorder, alignItems: 'center', justifyContent: 'center' },
  photo: { width: '100%', height: 170, borderRadius: 10, backgroundColor: C.dimBg },
  remove: { position: 'absolute', top: 8, right: 8, width: 28, height: 28, borderRadius: 14, backgroundColor: 'rgba(0,0,0,.55)', alignItems: 'center', justifyContent: 'center' },
});
