import { useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Image, KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, View, type LayoutChangeEvent, type ScrollViewInstance } from 'react-native';
import { useUI } from '@/components/Overlay';
import { Chip } from '@/components/Sheets';
import { PickedVideoRow, pickVideo, VIDEO_MAX_MB, type PickedVideo } from '@/components/VideoClip';
import { Btn, Card, Header, Icon, Input, Meta, Segmented, Txt } from '@/components/ui';
import { useT, type Key } from '@/i18n';
import { LIVE } from '@/lib/api';
import { similarIssues, type SimilarIssue } from '@/lib/live';
import { dayMonth, managerInfo, requestVisit, weekdayOf, type ManagerInfo } from '@/lib/manager';
import { ImagePicker } from '@/lib/native';
import { places, type Priority } from '@/store/data';
import { CATEGORIES, checkSafety, guessCategories } from '@/store/logic';
import { useStore } from '@/store/store';
import { C } from '@/theme';

/** at most this many categories in one go: each becomes a request of its own */
const MAX_CATS = 3;
const GENERAL = 'General maintenance';
/** the server's COMMON_ASSETS; the last is anything shared that isn't listed (pool, gym, stairs…) — then "where" is needed */
const OTHER_ASSET = 'Something else';
const ASSETS = ['Lift', 'STP', 'Water motor', 'Generator', 'CCTV', 'Gate / security cabin', 'Parking area', 'Clubhouse', 'Garden', 'Corridor lights', 'Sump / tank', 'Drainage', OTHER_ASSET];
/** words that usually mean something everyone shares, in English, Hinglish, Hindi and Kannada */
const SHARED = /\b(street ?light|gate|corridor|lobby|lift|elevator|stair|parking|basement|garden|park|clubhouse|gym|pool|terrace|compound|common|generator|dg|stp|sump|cctv|security)\b|लिफ्ट|गेट|पार्किंग|ಲಿಫ್ಟ್|ಗೇಟ್|ಪಾರ್ಕಿಂಗ್/i;

/** "Use a form instead": the same ticket the assistant creates, as plain fields — no chat, no typing beyond the problem. */
export default function NewIssue() {
  const router = useRouter();
  const { state, actions } = useStore();
  const { toast } = useUI();
  const { t, tx } = useT();
  const [title, setTitle] = useState('');
  const [desc, setDesc] = useState('');
  // the categories come from what's typed, plus what the resident tapped on (added) or off (dropped). Each becomes its own request
  const [added, setAdded] = useState<string[]>([]);
  const [dropped, setDropped] = useState<string[]>([]);
  // this resident's own flat and tower, read when the form opens: [0] is the flat, the rest are shared places
  const [PLACES] = useState(places);
  // where a shared problem is, if the resident wants to say (optional)
  const [loc, setLoc] = useState<string | null>(null);
  // my flat, or something everyone shares — a shared one needs no flat and goes to the office as a common-area job.
  // Nothing is chosen until the resident chooses: "My flat" as a default filed a streetlight at Gate 2 against a flat (QA A-12).
  const [about, setAbout] = useState<'unit' | 'common' | null>(null);
  const [asset, setAsset] = useState<string | null>(null);
  const [other, setOther] = useState('');
  // the first field with a problem is scrolled into view, next to its message (QA A-10)
  const scroll = useRef<ScrollViewInstance>(null);
  // where each field sits, measured as it lays out (a plain box: only read when Create is tapped, never to draw)
  const [pos] = useState(() => ({ card: 0, what: 0, about: 0, asset: 0, other: 0 }));
  const at = (k: 'card' | 'what' | 'about' | 'asset' | 'other') => (e: LayoutChangeEvent) => { pos[k] = e.nativeEvent.layout.y; };
  // the same problem, already open — the answer for one question (key), so a stale answer is never shown for another
  const [found, setFound] = useState<{ key: string; list: SimilarIssue[] }>({ key: '', list: [] });
  const [chosenPri, setPri] = useState<Priority | null>(null); // null = not picked: follow the category

  const [photo, setPhoto] = useState<string | undefined>();
  const [video, setVideo] = useState<PickedVideo | undefined>();
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  // "preferred visit": ask for the request to be looked at on the property manager's next on-site visit
  const [visit, setVisit] = useState<ManagerInfo['next']>(null);
  const [onVisit, setOnVisit] = useState<'any' | 'next'>('any');
  useEffect(() => { managerInfo().then(i => setVisit(i.manager ? i.next : null)).catch(() => {}); }, []);

  // every category the problem and the details mention ("plumbing and electrical" → both), in the order written
  const typed = [...new Set([...guessCategories(title), ...guessCategories(desc)])];
  const chosen = [...new Set([...typed, ...added])].filter(c => !dropped.includes(c)).slice(0, MAX_CATS);
  // nothing mentioned or tapped: there is always one
  const cats = chosen.length ? chosen : [GENERAL];
  // the first one leads: it is the one checked against requests already open
  const category = cats[0]!;
  const toggleCat = (c: string) => {
    if (chosen.includes(c)) {
      setAdded(a => a.filter(x => x !== c));
      // a typed one stays off even as more is typed
      if (typed.includes(c)) setDropped(d => [...d, c]);
      return;
    }
    if (chosen.length >= MAX_CATS) { toast(t('form.catMax', { n: MAX_CATS }), 'alert-circle'); return; }
    setDropped(d => d.filter(x => x !== c));
    if (!typed.includes(c)) setAdded(a => [...a, c]);
  };
  const auto = !added.length && !dropped.length;
  // a lift out of service strands people on upper floors: it starts at High
  const pri: Priority = chosenPri ?? (cats.includes('Lifts') || (about === 'common' && asset === 'Lift') ? 'High' : 'Medium');
  const canVisit = !!visit && pri !== 'Emergency';
  // inside the flat it is the flat; a shared problem is where the resident said, or else the equipment itself
  const place = about === 'unit' ? PLACES[0] : about === 'common' ? (loc === 'other' ? other.trim() : loc ?? asset ?? '') : '';
  const sharedSounding = about !== 'common' && SHARED.test(title);
  // in the order they appear on the form: the first one is where the screen goes
  const problems = {
    what: title.trim().length < 4,
    about: !about,
    asset: about === 'common' && !asset,
    other: about === 'common' && ((loc === 'other' && !other.trim()) || (asset === OTHER_ASSET && !loc)),
  };
  const firstProblem = (Object.keys(problems) as (keyof typeof problems)[]).find(k => problems[k]);

  // ask once the problem, flat-or-shared and (for shared) the equipment are known
  const ready = !!about && !(about === 'common' && !asset) && title.trim().length >= 4;
  const where = about === 'common' && loc && loc !== 'other' ? loc : undefined;
  const key = ready ? [about, category, asset ?? '', where ?? ''].join('|') : '';
  useEffect(() => {
    if (!LIVE || !key || !about) return;
    let live = true;
    const h = setTimeout(() => {
      similarIssues({ scope: about, category, asset: about === 'common' && asset !== OTHER_ASSET ? asset ?? undefined : undefined, location: where })
        .then(list => { if (live) setFound({ key, list }); }).catch(() => { if (live) setFound({ key, list: [] }); });
    }, 500);
    return () => { live = false; clearTimeout(h); };
  }, [key, about, category, asset, where]);
  // the demo build has only this phone's own requests to compare with
  const similar: SimilarIssue[] = !key ? []
    : LIVE ? (found.key === key ? found.list : [])
    : state.issues.filter(i => i.cat === category && !['Resolved', 'Closed'].includes(i.status)).slice(0, 3)
      .map(i => ({ ref: i.id, title: i.title, status: i.status, createdAt: i.at ?? '', mine: true }));

  const pick = async () => {
    if (!ImagePicker) { toast(t('issue.photoUnavailable'), 'image'); return; }
    try {
      const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.6 });
      if (!res.canceled) setPhoto(res.assets[0].uri);
    } catch {
      toast(t('issue.photoDenied'), 'image');
    }
  };

  const pickClip = async () => {
    const v = await pickVideo();
    if (v === 'unavailable') toast(t('video.unavailable'), 'videocam');
    else if (v === 'denied') toast(t('video.denied'), 'videocam');
    else if (v === 'too_big') toast(t('video.tooBig', { mb: VIDEO_MAX_MB }), 'videocam');
    else if (v) setVideo(v);
  };

  const submit = async () => {
    setTried(true);
    if (firstProblem) { scroll.current?.scrollTo({ y: Math.max(0, pos.card + pos[firstProblem] - 16), animated: true }); return; }
    if (busy) return;
    // the same abuse guard as the chat, so the form isn't a way around it
    const safety = checkSafety(title + ' ' + desc, state.ai.threshold);
    if (safety.level !== 'safe') { toast(t('form.rephrase', { words: safety.words.slice(0, 2).join(', ') }), 'shield-checkmark'); return; }
    setBusy(true);
    const ids = await actions.createIssueFromForm({ title: title.trim(), desc: desc.trim(), cats, loc: place, pri, photo, video: video?.uri, asset: about === 'common' ? asset ?? undefined : undefined });
    // none: the server refused or couldn't be reached — the reason is on screen, the form keeps what was typed
    if (!ids.length) { setBusy(false); return; }
    // the requests are raised either way; adding them to the visit is a separate ask the manager still has to confirm
    if (canVisit && onVisit === 'next') {
      try {
        for (const id of ids) await requestVisit({ issueRef: id, note: '', extra: false, date: visit!.date, title: title.trim() });
        toast(t('form.visitAsked'), 'calendar');
      } catch { toast(t('form.visitFailed'), 'alert-circle'); }
    }
    // one request opens; several are shown together in My Issues
    if (ids.length === 1) router.replace(`/issues/${ids[0]}`);
    else router.replace('/issues');
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: C.bg }} behavior="padding">
      <Header title={t('form.title')} back="/issues" />
      <ScrollView ref={scroll} contentContainerStyle={{ paddingBottom: 24 }} keyboardShouldPersistTaps="handled">
        <Meta style={s.intro}>{t('form.intro')}</Meta>
        <View onLayout={at('card')}>
        <Card>
          <View onLayout={at('what')}>
          <Txt w={700} style={s.label}>{t('form.what')}</Txt>
          <Input value={title} onChangeText={setTitle} placeholder={t('form.whatPh')} maxLength={80}
            style={tried && problems.what ? { borderColor: C.bad } : undefined} />
          {tried && problems.what && <Meta style={s.err}>{t('form.whatReq')}</Meta>}
          </View>

          <Txt w={700} style={s.label}>{t('form.details')}</Txt>
          <Input value={desc} onChangeText={setDesc} placeholder={t('form.detailsPh')} multiline maxLength={600}
            style={{ minHeight: 76, textAlignVertical: 'top' }} />

          <Txt w={700} style={s.label}>{t('form.cat')}</Txt>
          <View style={s.chips}>
            {CATEGORIES.map(c => <Chip key={c} label={tx('cat', c)} on={cats.includes(c)} onPress={() => toggleCat(c)} />)}
          </View>
          {auto && typed.length > 0 && <Meta>{t('form.catAuto')}</Meta>}
          {cats.length > 1 && <Meta style={{ color: C.acc }}>{t('form.catMany', { n: cats.length })}</Meta>}

          <View onLayout={at('about')}>
          <Txt w={700} style={s.label}>{t('form.about')}</Txt>
          {/* chips rather than a two-way switch: a switch always has one side on, and nothing should be until it's chosen */}
          <View style={s.chips}>
            <Chip label={t('form.aboutUnit')} on={about === 'unit'} onPress={() => setAbout('unit')} />
            <Chip label={t('form.aboutCommon')} on={about === 'common'} onPress={() => setAbout('common')} />
          </View>
          {sharedSounding && <Meta style={{ marginTop: 6, color: C.warn }}>{t('form.commonHint')}</Meta>}
          {tried && problems.about && <Meta style={s.err}>{t('form.aboutReq')}</Meta>}
          {about === 'unit' && <Meta style={{ marginTop: 6 }}>{t('form.flatOnly', { unit: PLACES[0] })}</Meta>}
          </View>

          {about === 'common' && <>
          <View onLayout={at('asset')}>
          <Txt w={700} style={s.label}>{t('form.assetWhat')}</Txt>
          <View style={s.chips}>{ASSETS.map(a => <Chip key={a} label={a === OTHER_ASSET ? t('form.assetOther') : a} on={asset === a} onPress={() => setAsset(a)} />)}</View>
          {tried && problems.asset && <Meta style={s.err}>{t('form.assetReq')}</Meta>}
          </View>

          <View onLayout={at('other')}>
          <Txt w={700} style={s.label}>{t(asset === OTHER_ASSET ? 'form.where' : 'form.whereCommon')}</Txt>
          <View style={s.chips}>
            {PLACES.slice(1).map(p => <Chip key={p} label={p} on={loc === p} onPress={() => setLoc(loc === p ? null : p)} />)}
            <Chip label={t('form.otherPlace')} on={loc === 'other'} onPress={() => setLoc(loc === 'other' ? null : 'other')} />
          </View>
          {loc === 'other' && (
            <Input value={other} onChangeText={setOther} placeholder={t('form.otherPh')} maxLength={60} autoFocus
              style={[{ marginTop: 6 }, tried && problems.other ? { borderColor: C.bad } : undefined]} />
          )}
          {tried && problems.other && <Meta style={s.err}>{t('form.otherReq')}</Meta>}
          </View>
          </>}

          {similar.length > 0 && (
            <View style={s.similar} accessibilityLiveRegion="polite">
              <Txt w={700} style={{ fontSize: 13, color: C.warn }}>{t('form.similar.t')}</Txt>
              <Meta style={{ marginTop: 2, marginBottom: 6 }}>{t('form.similar.b')}</Meta>
              {similar.map(x => (
                <Pressable key={x.ref} disabled={!x.mine} onPress={() => router.push(`/issues/${x.ref}`)} style={s.simRow}
                  accessibilityRole={x.mine ? 'link' : undefined}>
                  <View style={{ flex: 1 }}>
                    <Txt w={600} style={{ fontSize: 12.5 }}>{x.ref} · {x.title}</Txt>
                    <Meta>{t(x.mine ? 'form.similar.mine' : 'form.similar.other', { status: tx('status', x.status) })}</Meta>
                  </View>
                  {x.mine && <Txt w={700} style={{ fontSize: 12, color: C.acc }}>{t('form.similar.open')}</Txt>}
                </Pressable>
              ))}
            </View>
          )}

          <Txt w={700} style={s.label}>{t('form.urgency')}</Txt>
          <Segmented items={[['Low', tx('pri', 'Low')], ['Medium', tx('pri', 'Medium')], ['High', tx('pri', 'High')], ['Emergency', tx('pri', 'Emergency')]]} value={pri} onChange={setPri} />
          {pri === 'Emergency' && <Meta style={{ color: C.bad, marginTop: 6 }}>{t('form.emergencyNote')}</Meta>}

          {canVisit && <>
            <Txt w={700} style={s.label}>{t('form.visit')}</Txt>
            {/* chips, like the form's other choices: the visit's label is too long for half a switch on a phone */}
            <View style={s.chips}>
              <Chip label={t('form.visitAny')} on={onVisit === 'any'} onPress={() => setOnVisit('any')} />
              <Chip label={t('form.visitNext', { date: `${t(('vpm.dy.' + weekdayOf(visit!.date)) as Key)} ${dayMonth(visit!.date)}` })} on={onVisit === 'next'} onPress={() => setOnVisit('next')} />
            </View>
            <Meta style={{ marginTop: 6 }}>{t('form.visitNote')}</Meta>
          </>}

          <Txt w={700} style={s.label}>{t('form.photo')}</Txt>
          {photo ? (
            <View>
              <Image source={{ uri: photo }} style={s.photo} resizeMode="cover" />
              <Pressable onPress={() => setPhoto(undefined)} hitSlop={8} style={s.remove} accessibilityLabel={t('form.removePhoto')}>
                <Icon name="close" size={16} color="#fff" />
              </Pressable>
            </View>
          ) : (
            <Btn variant="ghost" icon="camera-outline" label={t('form.addPhoto')} onPress={pick} style={{ alignSelf: 'flex-start' }} />
          )}

          <Txt w={700} style={s.label}>{t('form.video')}</Txt>
          {video ? (
            <PickedVideoRow v={video} onRemove={() => setVideo(undefined)} />
          ) : (
            <Btn variant="ghost" icon="videocam-outline" label={t('video.add')} onPress={pickClip} style={{ alignSelf: 'flex-start' }} />
          )}
          <Meta style={{ marginTop: 6 }}>{t('video.hint', { mb: VIDEO_MAX_MB })}</Meta>
        </Card>
        </View>
        <Btn full icon="send" label={busy ? (video ? t('video.sending') : t('ai.creating')) : cats.length > 1 ? t('form.submitN', { n: cats.length }) : t('form.submit')} onPress={submit} disabled={busy} />
        <Meta style={s.intro}>{t('form.note')}</Meta>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  intro: { paddingHorizontal: 18, paddingTop: 10, paddingBottom: 2 },
  label: { fontSize: 13, marginTop: 14, marginBottom: 6 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  err: { color: C.bad, marginTop: 4 },
  similar: { marginTop: 14, borderRadius: 12, borderWidth: 1, borderColor: '#F2D9AC', backgroundColor: C.warnBg, padding: 12 },
  simRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6, borderTopWidth: 1, borderTopColor: '#F2D9AC' },
  photo: { width: '100%', height: 170, borderRadius: 12, backgroundColor: C.dimBg },
  remove: { position: 'absolute', top: 8, right: 8, width: 28, height: 28, borderRadius: 14, backgroundColor: 'rgba(0,0,0,.55)', alignItems: 'center', justifyContent: 'center' },
});
