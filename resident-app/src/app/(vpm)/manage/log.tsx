import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Chips, Label } from '@/components/Chips';
import { useUI } from '@/components/Overlay';
import { Option, PageTop } from '@/components/vpm/Kit';
import { Btn, Icon, Input, Meta, Txt } from '@/components/ui';
import { useT } from '@/i18n';
import { ApiError } from '@/lib/api';
import { uploadPhoto } from '@/lib/live';
import { ImagePicker } from '@/lib/native';
import { addSiteItem, CATEGORIES, logIssue, vpmMe, type Category, type Society, type Ticket } from '@/lib/vpm';
import { C } from '@/theme';

const PRIORITIES: Ticket['priority'][] = ['Low', 'Medium', 'High', 'Emergency'];
/** 'HH:MM' now, on the phone's clock */
const nowHHMM = () => { const d = new Date(); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

/**
 * The manager logs a request: something found on site (then it also goes on that visit's checklist), or what a
 * resident wrote in a message (then it is theirs, on their flat, and they follow it in their app).
 */
export default function VpmLog() {
  // content ends above the phone's navigation bar (test report B10)
  const insets = useSafeAreaInsets();
  const p = useLocalSearchParams<{ aid?: string; visit?: string; title?: string; details?: string; reporterId?: string; unitId?: string; unit?: string; resident?: string }>();
  const router = useRouter();
  const { t, tx } = useT();
  const { toast } = useUI();
  const [societies, setSocieties] = useState<Society[]>([]);
  const [aid, setAid] = useState<string | null>(p.aid ?? null);
  const [title, setTitle] = useState(p.title ?? '');
  const [details, setDetails] = useState(p.details ?? '');
  const [category, setCategory] = useState<Category | null>(null);
  // a resident's flat when it came from their message; a common area otherwise
  const [scope, setScope] = useState<'unit' | 'common'>(p.unitId ? 'unit' : 'common');
  const [where, setWhere] = useState('');
  const [priority, setPriority] = useState<Ticket['priority']>('Medium');
  // a photo of it, on the phone until the request is sent
  const [photo, setPhoto] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);

  useEffect(() => { vpmMe().then(m => { setSocieties(m.societies); if (!p.aid && m.societies.length === 1) setAid(m.societies[0]!.id); }).catch(() => {}); }, [p.aid]);

  const errors = {
    aid: !aid ? t('pm.log.needSoc') : null,
    title: title.trim().length < 4 ? t('pm.log.needTitle') : null,
    category: !category ? t('pm.log.needCat') : null,
    where: scope === 'common' && where.trim().length < 2 ? t('pm.log.needWhere') : null,
  };
  const firstError = Object.values(errors).find(Boolean) ?? null;

  const pick = async (camera: boolean) => {
    if (!ImagePicker) { toast(t('issue.photoUnavailable'), 'image'); return; }
    try {
      if (camera && !(await ImagePicker.requestCameraPermissionsAsync()).granted) { toast(t('issue.photoDenied'), 'image'); return; }
      const res = camera ? await ImagePicker.launchCameraAsync({ quality: 0.6 }) : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.6 });
      if (!res.canceled && res.assets[0]) setPhoto(res.assets[0].uri);
    } catch { toast(t('issue.photoDenied'), 'image'); }
  };

  const submit = async () => {
    setTried(true);
    if (firstError) { toast(firstError, 'alert-circle'); return; }
    setBusy(true);
    try {
      const photoUrl = photo ? await uploadPhoto(photo) : undefined;
      const made = await logIssue(aid!, {
        title: title.trim(), ...(details.trim() ? { details: details.trim() } : {}), category: category!, priority, scope,
        location: scope === 'unit' ? t('pm.log.flatOf', { unit: p.unit ?? '' }).trim() : where.trim(),
        ...(scope === 'unit' && p.unitId ? { unitId: p.unitId } : {}), ...(p.reporterId ? { reporterId: p.reporterId } : {}),
        ...(photoUrl ? { photoUrl } : {}),
      });
      if (p.visit) {
        // found on the visit: on its checklist, already looked at
        await addSiteItem(aid!, { date: p.visit, title: made.title, kind: 'Inspection', issueRef: made.ref, location: made.location, time: nowHHMM() }).catch(() => {});
        toast(t('pm.log.addedVisit', { ref: made.ref }), 'checkmark-circle');
        router.back();
      } else {
        toast(t('pm.log.done', { ref: made.ref }), 'checkmark-circle');
        router.replace({ pathname: '/manage/[aid]/[ref]', params: { aid: aid!, ref: made.ref } });
      }
    } catch (e) { toast(e instanceof ApiError ? e.message : t('live.failed'), 'alert-circle'); } finally { setBusy(false); }
  };
  const err = (k: keyof typeof errors) => tried && errors[k] ? <Txt w={600} style={s.err}>{errors[k]}</Txt> : null;

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <PageTop title={p.visit ? t('pm.v.logNew') : t('pm.r.log')} onBack={() => (router.canGoBack() ? router.back() : router.navigate('/manage/requests'))} />
      <ScrollView contentContainerStyle={{ paddingHorizontal: 18, paddingBottom: 40 + insets.bottom }} keyboardShouldPersistTaps="handled">
        {!!p.resident && (
          <View style={s.from}>
            <Icon name="person-circle-outline" size={18} color={C.acc} />
            <Txt w={600} style={{ fontSize: 13.5, color: C.ink2, flex: 1 }}>{t('pm.log.forResident', { name: p.resident, unit: p.unit ?? '' })}</Txt>
          </View>
        )}
        {!p.aid && societies.length > 1 && <>
          <Label>{t('pm.log.society')}</Label>
          {societies.map(so => <Option key={so.id} on={aid === so.id} title={so.name} sub={so.city} onPress={() => setAid(so.id)} />)}
          {err('aid')}
        </>}

        <Label>{t(p.visit ? 'pm.log.found' : 'pm.log.what')}</Label>
        <Input value={title} onChangeText={setTitle} placeholder={t('pm.log.whatPh')} maxLength={120} accessibilityLabel={t('pm.log.what')} />
        {err('title')}

        <Label>{t('pm.log.details')}</Label>
        <Input value={details} onChangeText={setDetails} placeholder={t('pm.log.detailsPh')} maxLength={2000} multiline style={{ minHeight: 80, textAlignVertical: 'top' }} />

        <Label>{t('pmx.log.photo')}</Label>
        {photo ? (
          <View style={s.photo}>
            <Image source={{ uri: photo }} style={s.thumb} accessibilityIgnoresInvertColors />
            <View style={{ flex: 1, gap: 8 }}>
              <Meta style={{ fontSize: 12.5 }}>{t('pmx.log.photoHint')}</Meta>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Btn variant="soft" icon="camera-outline" label={t('pmx.log.retake')} onPress={() => void pick(true)} style={{ flex: 1, marginHorizontal: 0, minHeight: 38 }} textStyle={{ fontSize: 13 }} />
                <Btn variant="ghost" icon="trash-outline" label={t('pmx.log.removePhoto')} onPress={() => setPhoto(null)} style={{ flex: 1, marginHorizontal: 0, minHeight: 38 }} textStyle={{ fontSize: 13 }} />
              </View>
            </View>
          </View>
        ) : (
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Pressable onPress={() => void pick(true)} accessibilityRole="button" style={s.scope}>
              <Icon name="camera-outline" size={18} color={C.acc} />
              <Txt w={700} style={{ fontSize: 14 }}>{t('pmx.log.camera')}</Txt>
            </Pressable>
            <Pressable onPress={() => void pick(false)} accessibilityRole="button" style={s.scope}>
              <Icon name="images-outline" size={18} color={C.acc} />
              <Txt w={700} style={{ fontSize: 14 }}>{t('pmx.log.gallery')}</Txt>
            </Pressable>
          </View>
        )}

        <Label>{t('pm.log.category')}</Label>
        <Chips items={CATEGORIES.map(c => [c, tx('cat', c)] as const)} value={category} onChange={setCategory} />
        {err('category')}

        <Label>{t('pm.log.where')}</Label>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <Pressable onPress={() => setScope('common')} accessibilityRole="radio" accessibilityState={{ selected: scope === 'common' }} style={[s.scope, scope === 'common' && s.scopeOn]}>
            <Icon name="business-outline" size={18} color={scope === 'common' ? '#fff' : C.acc} />
            <Txt w={700} style={{ fontSize: 14, color: scope === 'common' ? '#fff' : C.ink }}>{t('pm.common')}</Txt>
          </Pressable>
          {!!p.unitId && (
            <Pressable onPress={() => setScope('unit')} accessibilityRole="radio" accessibilityState={{ selected: scope === 'unit' }} style={[s.scope, scope === 'unit' && s.scopeOn]}>
              <Icon name="home-outline" size={18} color={scope === 'unit' ? '#fff' : C.acc} />
              <Txt w={700} style={{ fontSize: 14, color: scope === 'unit' ? '#fff' : C.ink }}>{t('pm.log.theirFlat', { unit: p.unit ?? '' })}</Txt>
            </Pressable>
          )}
        </View>
        {scope === 'common' && <>
          <Input value={where} onChangeText={setWhere} placeholder={t('pm.log.wherePh')} maxLength={80} style={{ marginTop: 10 }} accessibilityLabel={t('pm.log.where')} />
          {err('where')}
        </>}

        <Label>{t('pm.log.urgency')}</Label>
        <Chips items={PRIORITIES.map(k => [k, tx('pri', k)] as const)} value={priority} onChange={setPriority} />
        {priority === 'Emergency' && <Meta style={{ marginTop: 8, color: C.bad, fontSize: 13 }}>{t('pm.log.emergencyB')}</Meta>}

        <Btn full icon={p.visit ? 'checkmark-done' : 'add-circle-outline'} label={t(p.visit ? 'pm.log.submitVisit' : 'pm.log.submit')} disabled={busy} onPress={submit}
          style={{ marginHorizontal: 0, marginTop: 24, minHeight: 52, borderRadius: 16 }} />
      </ScrollView>
    </View>
  );
}

const s = StyleSheet.create({
  from: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: C.accBg, borderRadius: 12, padding: 12, marginTop: 6 },
  scope: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1.5, borderColor: C.accBorder, borderRadius: 14, padding: 12, backgroundColor: '#fff', minHeight: 50 },
  scopeOn: { backgroundColor: C.acc, borderColor: C.acc },
  err: { color: C.bad, fontSize: 12.5, marginTop: 6 },
  photo: { flexDirection: 'row', gap: 12, alignItems: 'center', backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: C.line, padding: 10 },
  thumb: { width: 84, height: 84, borderRadius: 10, backgroundColor: C.dimBg },
});
