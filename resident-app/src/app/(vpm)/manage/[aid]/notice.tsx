import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Chips } from '@/components/Chips';
import { useUI } from '@/components/Overlay';
import { Chip } from '@/components/Sheets';
import { TimePicker } from '@/components/TimePicker';
import { Check } from '@/components/vpm/Kit';
import { Btn, Card, Icon, IconTile, Input, Meta, Pill, Segmented, Txt } from '@/components/ui';
import { useT, type Key } from '@/i18n';
import { ApiError } from '@/lib/api';
import { confirm } from '@/lib/confirm';
import { addDays, clock, dayMonth, todayIst, weekdayOf } from '@/lib/manager';
import { createEvent, draftNotice, residentsOf, sendNotice, towers as loadTowers, vpmMe, type Resident, type Society } from '@/lib/vpm';
import { C } from '@/theme';

type Kind = 'notice' | 'event';
const LENGTHS = [30, 60, 90, 120, 180, 240] as const;
/** a fact the assistant was not given and left for the manager to fill in, e.g. "[time]" */
const BLANK = /\[[^\]\n]{1,40}\]/;

/**
 * A notice to residents, from the property manager's phone (N-11): what it says, how important it is, who gets it
 * (everyone, or some towers), then a preview of exactly what residents will see before it is published.
 * It can instead be an event residents can say they're coming to, go to every society the manager looks after
 * at once, and be written by the assistant from a line about it.
 */
export default function VpmNotice() {
  const { aid, name, title: draftTitle, body: draftBody } = useLocalSearchParams<{ aid: string; name?: string; title?: string; body?: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { t } = useT();
  const { toast } = useUI();
  const [kind, setKind] = useState<Kind>('notice');
  const [title, setTitle] = useState(draftTitle ?? '');
  const [body, setBody] = useState(draftBody ?? '');
  const [important, setImportant] = useState<'Normal' | 'High'>('Normal');
  const [who, setWho] = useState<'all' | 'towers' | 'people'>('all');
  const [all, setAll] = useState<string[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  // one resident, or a few: the society's verified residents, found by name or flat, loaded the first time they're needed
  const [residents, setResidents] = useState<Resident[] | null>(null);
  const [people, setPeople] = useState<Resident[]>([]);
  const [find, setFind] = useState('');
  const [step, setStep] = useState<'write' | 'preview'>('write');
  const [busy, setBusy] = useState(false);
  // every society the manager looks after, for sending to all of them at once
  const [societies, setSocieties] = useState<Society[]>([]);
  const [everywhere, setEverywhere] = useState(false);
  // the event's details
  const today = todayIst();
  const [date, setDate] = useState(addDays(today, 1));
  const [time, setTime] = useState('18:00');
  const [minutes, setMinutes] = useState<number>(60);
  const [place, setPlace] = useState('');
  const [capacity, setCapacity] = useState('100');
  // "write it for me"
  const [asking, setAsking] = useState(false);
  const [about, setAbout] = useState('');
  const [drafting, setDrafting] = useState(false);
  // the assistant wrote it: its [blanks] must be filled in before it goes (a hand-written "[Tower B]" is left alone)
  const [drafted, setDrafted] = useState(false);
  // after a send to all societies that some didn't get: only those are left to send to, so a retry doesn't repeat
  const [only, setOnly] = useState<string[] | null>(null);

  useEffect(() => { loadTowers(aid).then(setAll).catch(() => {}); }, [aid]);
  useEffect(() => { vpmMe().then(m => setSocieties(m.societies)).catch(() => {}); }, []);
  const wantPeople = who === 'people';
  useEffect(() => {
    if (!wantPeople) return;
    let live = true;
    residentsOf(aid).then(r => { if (live) setResidents(r.filter(x => x.memberStatus === 'active')); }).catch(() => { if (live) setResidents([]); });
    return () => { live = false; };
  }, [wantPeople, aid]);
  const toggle = (tw: string) => setPicked(p => (p.includes(tw) ? p.filter(x => x !== tw) : [...p, tw]));
  const addPerson = (r: Resident) => { setPeople(p => (p.some(x => x.userId === r.userId) ? p : [...p, r])); setFind(''); };
  const dropPerson = (id: string) => setPeople(p => p.filter(x => x.userId !== id));
  const needle = find.trim().toLowerCase();
  // one row per person (someone with two flats is listed once), not the ones already picked
  const matches = needle.length < 1 ? [] : [...new Map((residents ?? [])
    .filter(r => !people.some(p => p.userId === r.userId) && (r.name.toLowerCase().includes(needle) || r.unit.toLowerCase().includes(needle)))
    .map(r => [r.userId, r] as const)).values()].slice(0, 8);
  const many = societies.length > 1;
  // each society has its own towers and residents, so a message to all of them goes to everyone in each
  const toTowers = who === 'towers' && !everywhere && kind === 'notice';
  const toPeople = who === 'people' && !everywhere && kind === 'notice';
  const all_ = everywhere && many ? societies.map(so => ({ id: so.id, name: so.short })) : [{ id: aid, name: name ?? '' }];
  const targets = only ? all_.filter(x => only.includes(x.id)) : all_;
  const audience = everywhere && many ? (only ? targets.map(x => x.name).join(', ') : t('pmx.n.allSocieties', { n: societies.length }))
    : toTowers ? picked.join(', ')
    : toPeople ? (people.length <= 3 ? people.map(p => `${p.name} (${p.unit})`).join(', ') : t('notice.nPeople', { n: people.length }))
    : t('notice.everyone');
  const startsAt = `${date}T${time}:00+05:30`;
  const day = (d: string) => `${t(('vpm.dy.' + weekdayOf(d)) as Key)} ${dayMonth(d)}`;
  const length = (m: number) => (m < 60 ? t('pmx.n.min', { n: m }) : m % 60 ? t('pmx.n.hm', { h: Math.floor(m / 60), m: m % 60 }) : t('pmx.n.h', { n: m / 60 }));
  const maxTitle = kind === 'event' ? 80 : 120, maxBody = kind === 'event' ? 600 : 2000;

  const write = async () => {
    if (about.trim().length < 4) { toast(t('pmx.n.aboutReq'), 'alert-circle'); return; }
    const go = async () => {
      setDrafting(true);
      try {
        const r = await draftNotice(aid, about.trim(), kind === 'event' ? 'Meeting invitation' : 'Maintenance notice');
        setTitle(r.title.slice(0, maxTitle)); setBody(r.body.slice(0, maxBody)); setDrafted(true);
        setAsking(false); setAbout('');
        toast(t(BLANK.test(r.title + r.body) ? 'pmx.n.draftedBlanks' : 'pmx.n.drafted'), 'sparkles');
      } catch (e) { toast(e instanceof ApiError ? e.message : t('live.failed'), 'alert-circle'); } finally { setDrafting(false); }
    };
    if (title.trim() || body.trim()) confirm(t('pmx.n.replaceT'), t('pmx.n.replaceB'), t('pmx.n.replace'), t('common.cancel'), () => void go(), { tone: 'primary', icon: 'sparkles' });
    else await go();
  };

  const preview = () => {
    if (title.trim().length < 3 || (kind === 'notice' && body.trim().length < 3)) { toast(t('mgr.noticeReq'), 'alert-circle'); return; }
    if (drafted && BLANK.test(title + body)) { toast(t('pmx.n.fillBlanks'), 'alert-circle'); return; }
    if (toTowers && !picked.length) { toast(t('notice.pickTower'), 'alert-circle'); return; }
    if (toPeople && !people.length) { toast(t('notice.pickPerson'), 'alert-circle'); return; }
    if (kind === 'event') {
      if (place.trim().length < 2) { toast(t('pmx.n.placeReq'), 'alert-circle'); return; }
      const cap = Number(capacity);
      if (!Number.isInteger(cap) || cap < 1 || cap > 100000) { toast(t('pmx.n.capReq'), 'alert-circle'); return; }
      if (Date.parse(startsAt) <= Date.now()) { toast(t('pmx.n.past'), 'alert-circle'); return; }
    }
    setStep('preview');
  };

  const publish = async () => {
    setBusy(true);
    const failed: { id: string; name: string }[] = [];
    let reached = 0, ref = '';
    for (const so of targets) {
      try {
        if (kind === 'event') {
          await createEvent(so.id, { title: title.trim(), description: body.trim(), location: place.trim(), startsAt, minutes, capacity: Number(capacity) });
        } else {
          const r = await sendNotice(so.id, { title: title.trim(), body: body.trim(), important: important === 'High', towers: toTowers ? picked : null, people: toPeople ? people.map(p => p.userId) : null });
          reached += r.stats.recipients; ref = r.ref;
        }
      } catch (e) {
        failed.push(so);
        if (targets.length === 1) { toast(e instanceof ApiError ? e.message : t('live.failed'), 'alert-circle'); setBusy(false); return; }
      }
    }
    setBusy(false);
    const ok = targets.length - failed.length;
    if (failed.length) {
      // the ones that went stay sent; say which didn't, and stay here with only those left, so sending again doesn't repeat it
      if (ok) setOnly(failed.map(f => f.id));
      toast(ok ? t('pmx.n.someFailed', { names: failed.map(f => f.name).join(', '), n: ok }) : t('pmx.n.allFailed'), 'alert-circle');
      return;
    } else if (kind === 'event') toast(targets.length > 1 ? t('pmx.n.eventSentAll', { n: ok }) : t('pmx.n.eventSent'), 'calendar');
    else toast(targets.length > 1 ? t('pmx.n.sentAll', { n: ok, people: reached }) : t('notice.sent', { ref, n: reached }), 'megaphone');
    router.back();
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: C.bg }} behavior="padding">
      <View style={[s.hdr, { paddingTop: insets.top + 10 }]}>
        <Pressable hitSlop={12} accessibilityLabel={t('common.back')} onPress={() => (step === 'preview' ? setStep('write') : router.canGoBack() ? router.back() : router.navigate('/manage'))}>
          <Icon name="chevron-back" size={24} color={C.ink2} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Txt w={800} style={{ fontSize: 16 }}>{step === 'preview' ? t('notice.previewTitle') : kind === 'event' ? t('pmx.n.eventTitle') : t('notice.title')}</Txt>
          {!!name && <Meta numberOfLines={1}>{everywhere && many ? t('pmx.n.allSocieties', { n: societies.length }) : name}</Meta>}
        </View>
      </View>
      <ScrollView contentContainerStyle={{ paddingBottom: 30 + insets.bottom }} keyboardShouldPersistTaps="handled">
        {step === 'write' ? (<>
          <Card>
            <Segmented items={[['notice', t('pmx.n.kindNotice')], ['event', t('pmx.n.kindEvent')]]} value={kind}
              onChange={k => { setKind(k); if (k === 'event') { setTitle(x => x.slice(0, 80)); setBody(x => x.slice(0, 600)); } }} />
            {kind === 'event' && <Meta style={{ marginTop: 8 }}>{t('pmx.n.eventHint')}</Meta>}

            {/* the assistant writes a first version from a line about it */}
            {asking ? (
              <View style={s.ask}>
                <Txt w={700} style={{ fontSize: 13 }}>{t('pmx.n.aboutT')}</Txt>
                <Input value={about} onChangeText={setAbout} placeholder={kind === 'event' ? t('pmx.n.aboutPhEvent') : t('pmx.n.aboutPh')} multiline maxLength={600}
                  style={{ minHeight: 64, textAlignVertical: 'top', marginTop: 6 }} accessibilityLabel={t('pmx.n.aboutT')} />
                <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
                  <Btn icon="sparkles" label={drafting ? t('pmx.n.writing') : t('pmx.n.write')} disabled={drafting} onPress={() => void write()} style={{ flex: 1, marginHorizontal: 0 }} />
                  <Btn variant="ghost" label={t('common.cancel')} onPress={() => setAsking(false)} style={{ flex: 1, marginHorizontal: 0 }} />
                </View>
              </View>
            ) : (
              <Pressable onPress={() => setAsking(true)} style={({ pressed }) => [s.magic, pressed && { opacity: 0.85 }]} accessibilityRole="button">
                <Icon name="sparkles" size={16} color={C.acc} />
                <Txt w={800} style={{ fontSize: 13.5, color: C.acc, flex: 1 }}>{t('pmx.n.writeForMe')}</Txt>
                <Icon name="chevron-forward" size={15} color={C.acc} />
              </Pressable>
            )}

            <Txt w={700} style={s.label}>{t('mgr.noticeTitle')}</Txt>
            <Input value={title} onChangeText={setTitle} placeholder={kind === 'event' ? t('pmx.n.eventTitlePh') : t('mgr.noticeTitlePh')} maxLength={maxTitle} accessibilityLabel={t('mgr.noticeTitle')} />
            <Txt w={700} style={s.label}>{kind === 'event' ? t('pmx.n.eventBody') : t('mgr.noticeBody')}</Txt>
            <Input value={body} onChangeText={setBody} placeholder={kind === 'event' ? t('pmx.n.eventBodyPh') : t('mgr.noticeBodyPh')} multiline maxLength={maxBody}
              style={{ minHeight: 110, textAlignVertical: 'top' }} accessibilityLabel={t('mgr.noticeBody')} />
            {kind === 'notice' && <Meta style={{ marginTop: 4 }}>{t('mgr.noticeHint')}</Meta>}

            {kind === 'event' ? <>
              <Txt w={700} style={s.label}>{t('pmx.n.place')}</Txt>
              <Input value={place} onChangeText={setPlace} placeholder={t('pmx.n.placePh')} maxLength={80} accessibilityLabel={t('pmx.n.place')} />
              <Txt w={700} style={s.label}>{t('pmx.n.date')}</Txt>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled">
                <Chips items={Array.from({ length: 30 }, (_, i) => addDays(today, i)).map(d => [d, d === today ? t('vpm.today') : d === addDays(today, 1) ? t('pm.tomorrow') : day(d)] as const)}
                  value={date} onChange={setDate} />
              </ScrollView>
              <Txt w={700} style={s.label}>{t('pmx.n.time')}</Txt>
              <TimePicker value={time} onChange={setTime} from="06:00" to="22:00" step={30} />
              <Txt w={700} style={s.label}>{t('pmx.n.length')}</Txt>
              <Chips items={LENGTHS.map(m => [String(m), length(m)] as const)} value={String(minutes)} onChange={m => setMinutes(Number(m))} />
              <Txt w={700} style={s.label}>{t('pmx.n.capacity')}</Txt>
              <Input value={capacity} onChangeText={v => setCapacity(v.replace(/\D/g, ''))} keyboardType="number-pad" maxLength={6} accessibilityLabel={t('pmx.n.capacity')} />
              <Meta style={{ marginTop: 4 }}>{t('pmx.n.capacityHint')}</Meta>
            </> : <>
              <Txt w={700} style={s.label}>{t('mgr.noticePri')}</Txt>
              <Segmented items={[['Normal', t('mgr.priNormal')], ['High', t('mgr.priHigh')]]} value={important} onChange={setImportant} />
            </>}

            {many && (
              <Pressable onPress={() => { setEverywhere(v => !v); setOnly(null); }} style={s.everywhere} accessibilityRole="checkbox" accessibilityState={{ checked: everywhere }}>
                <Check on={everywhere} onPress={() => { setEverywhere(v => !v); setOnly(null); }} label={t('pmx.n.everywhere')} />
                <View style={{ flex: 1 }}>
                  <Txt w={700} style={{ fontSize: 14 }}>{t('pmx.n.everywhere')}</Txt>
                  <Meta style={{ marginTop: 2 }} numberOfLines={2}>{societies.map(so => so.short).join(' · ')}</Meta>
                </View>
              </Pressable>
            )}

            {kind === 'notice' && !(everywhere && many) && <>
              <Txt w={700} style={s.label}>{t('notice.who')}</Txt>
              <Segmented items={[['all', t('notice.everyone')], ['towers', t('notice.someTowers')], ['people', t('notice.somePeople')]]} value={who} onChange={setWho} />
              {who === 'towers' && (
                <View style={s.chips}>
                  {all.map(tw => <Chip key={tw} label={tw} on={picked.includes(tw)} onPress={() => toggle(tw)} />)}
                  {!all.length && <Meta>{t('notice.noTowers')}</Meta>}
                </View>
              )}
              {who === 'people' && <>
                {people.length > 0 && (
                  <View style={s.chips}>
                    {people.map(p => (
                      <Pressable key={p.userId} onPress={() => dropPerson(p.userId)} style={s.person} accessibilityRole="button" accessibilityLabel={`${p.name}, ${p.unit}`} accessibilityHint={t('common.close')}>
                        <Txt w={700} style={{ fontSize: 12.5, color: C.acc }}>{p.name} · {p.unit}</Txt>
                        <Icon name="close" size={14} color={C.acc} />
                      </Pressable>
                    ))}
                  </View>
                )}
                <Input value={find} onChangeText={setFind} placeholder={t('notice.findPerson')} maxLength={60} style={{ marginTop: 10 }} accessibilityLabel={t('notice.findPerson')} />
                {!!needle && residents && (
                  <View style={s.found}>
                    {matches.map((r, i) => (
                      <Pressable key={r.userId} onPress={() => addPerson(r)} style={({ pressed }) => [s.foundRow, i > 0 && s.foundLine, pressed && { backgroundColor: C.accBg }]} accessibilityRole="button">
                        <Icon name="person-circle-outline" size={20} color={C.ink2} />
                        <View style={{ flex: 1 }}>
                          <Txt w={700} style={{ fontSize: 13.5 }}>{r.name}</Txt>
                          <Meta>{r.unit} · {r.role}</Meta>
                        </View>
                        <Icon name="add-circle-outline" size={20} color={C.acc} />
                      </Pressable>
                    ))}
                    {!matches.length && <Meta style={{ padding: 12 }}>{t('notice.noMatch')}</Meta>}
                  </View>
                )}
                <Meta style={{ marginTop: 6 }}>{t('notice.peopleHint')}</Meta>
              </>}
            </>}
            {everywhere && many && <Meta style={{ marginTop: 10 }}>{t('pmx.n.everywhereHint')}</Meta>}
            <Btn full icon="eye-outline" label={t('notice.preview')} onPress={preview} style={{ marginTop: 16 }} />
          </Card>
        </>) : (
          <>
            <Meta style={{ marginHorizontal: 16, marginTop: 12 }}>{kind === 'event' ? t('pmx.n.previewEvent') : t('notice.previewNote')}</Meta>
            {/* as residents will see it */}
            <Card>
              <View style={{ flexDirection: 'row', gap: 10 }}>
                {kind === 'event'
                  ? <IconTile name="calendar-outline" size={40} radius={12} bg={C.accBg} fg={C.acc} />
                  : <IconTile name="megaphone-outline" size={40} radius={12} bg={important === 'High' ? C.badBg : C.accBg} fg={important === 'High' ? C.bad : C.acc} />}
                <View style={{ flex: 1 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <Txt w={800} style={{ fontSize: 14.5 }}>{title.trim()}</Txt>
                    {kind === 'notice' && important === 'High' && <Pill tone="bad">{t('notice.importantPill')}</Pill>}
                  </View>
                  {kind === 'event' && (
                    <Txt w={700} style={{ fontSize: 13, color: C.acc, marginTop: 4 }}>
                      {day(date)} · {clock(time)} · {length(minutes)} · {place.trim()}
                    </Txt>
                  )}
                  {!!body.trim() && <Txt style={{ fontSize: 13.5, lineHeight: 20, color: C.ink2, marginTop: 4 }}>{body.trim()}</Txt>}
                  <Meta style={{ marginTop: 6 }}>
                    {kind === 'event' ? t('pmx.n.spaces', { n: Number(capacity) }) : audience + (important === 'High' ? ' · ' + t('notice.ackNeeded') : '')}
                  </Meta>
                </View>
              </View>
            </Card>
            <Card>
              <Txt w={700} style={{ fontSize: 13 }}>{t('notice.goesTo', { who: audience })}</Txt>
              <Meta style={{ marginTop: 2 }}>{kind === 'event' ? t('pmx.n.eventChannels') : t('notice.channels')}</Meta>
              <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
                <Btn icon={kind === 'event' ? 'calendar-outline' : 'megaphone-outline'} label={kind === 'event' ? t('pmx.n.publishEvent') : t('mgr.noticeSend')} disabled={busy}
                  onPress={() => void publish()} style={{ flex: 1 }} />
                <Btn variant="ghost" label={t('notice.edit')} onPress={() => setStep('write')} style={{ flex: 1 }} />
              </View>
            </Card>
          </>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  hdr: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, paddingBottom: 10, backgroundColor: '#fff', borderBottomWidth: 1, borderBottomColor: C.line },
  label: { fontSize: 13, marginTop: 12, marginBottom: 6 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 10 },
  magic: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 12, paddingHorizontal: 12, paddingVertical: 11, borderRadius: 12, backgroundColor: C.accBg },
  ask: { marginTop: 12, padding: 12, borderRadius: 12, backgroundColor: C.accBg },
  person: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 6, paddingHorizontal: 10, borderRadius: 16, backgroundColor: C.accBg },
  found: { marginTop: 6, borderRadius: 12, borderWidth: 1, borderColor: C.line, backgroundColor: '#fff', overflow: 'hidden' },
  foundRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 10 },
  foundLine: { borderTopWidth: 1, borderTopColor: C.line },
  everywhere: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 14, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: C.line },
});
