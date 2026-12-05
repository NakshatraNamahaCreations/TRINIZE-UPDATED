import { LinearGradient } from 'expo-linear-gradient';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Chips, Label } from '@/components/Chips';
import { useUI } from '@/components/Overlay';
import { TimePicker } from '@/components/TimePicker';
import { ago, Check, clockOf, Head, kit, PageTop, Panel, Sheet, span as openFor, Tag } from '@/components/vpm/Kit';
import { Btn, FadeIn, Icon, Input, Meta, Txt, type IconName } from '@/components/ui';
import { useT, type Key } from '@/i18n';
import { ApiError } from '@/lib/api';
import { confirm } from '@/lib/confirm';
import { addDays, clock, dayMonth, todayIst, weekdayOf } from '@/lib/manager';
import { useFocusEffect } from '@/lib/refresh';
import {
  addSiteItem, checkIn, checkOut, move, removeSiteItem, saveReport, setDay, siteBoard, tickets, updateSiteItem, vpmMe,
  type SiteDay, type SiteItem, type Ticket,
} from '@/lib/vpm';
import { C } from '@/theme';

const KINDS = ['Inspection', 'Meeting', 'Follow-up'] as const;
type Kind = (typeof KINDS)[number];
const OPEN = ['Submitted', 'Acknowledged', 'Assigned', 'In Progress', 'On Hold'];
/** '1 h 16 min' on site so far */
const between = (a: string, b: string) => { const m = Math.max(0, Math.round((Date.parse(b) - Date.parse(a)) / 60000)); return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`; };
const onSiteFor = (iso: string) => between(iso, new Date().toISOString());

/**
 * One on-site visit, as the day goes:
 *   before it   — the plan: what to look at, in time order, with open requests that could be added
 *   on the day  — check in, then tap what happened to each thing (fixed, or a follow-up) and finish with a report
 *   after it    — what was done, and the report residents saw
 */
export default function VpmVisit() {
  // content ends above the phone's navigation bar (test report B10)
  const insets = useSafeAreaInsets();
  const { aid, date, name: given } = useLocalSearchParams<{ aid: string; date: string; name?: string }>();
  const router = useRouter();
  const { t, tx } = useT();
  const { toast } = useUI();
  const [day, setDayState] = useState<SiteDay | null>(null);
  const [name, setName] = useState(given ?? '');
  const [city, setCity] = useState('');
  const [open, setOpen] = useState<Ticket[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notes, setNotes] = useState<Record<string, string>>({});
  // the sheets
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState('');
  const [time, setTime] = useState('');
  const [kind, setKind] = useState<Kind>('Inspection');
  const [finishing, setFinishing] = useState(false);
  const [report, setReport] = useState('');
  // send the report as the visit ends, or keep it as a draft to finish later
  const [sendNow, setSendNow] = useState(true);
  const [draft, setDraft] = useState<string | null>(null);

  const fail = useCallback((e: unknown) => toast(e instanceof ApiError ? e.message : t('live.failed'), 'alert-circle'), [toast, t]);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const b = await siteBoard(aid, date, 1);
      const d = b.days.find(x => x.date === date) ?? null;
      setDayState(d);
      if (d) setNotes(Object.fromEntries(d.items.map(i => [i.id, i.reply])));
      setDraft(d?.checkedOutAt && d.reportPublishedAt === null ? d.report ?? '' : null);
      tickets(aid).then(l => setOpen(l.filter(i => OPEN.includes(i.status)))).catch(() => {});
    } catch (e) { fail(e); } finally { setLoading(false); }
  }, [aid, date, fail]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  // the society's name and area, when the screen was opened without them
  useEffect(() => {
    vpmMe().then(m => { const so = m.societies.find(x => x.id === aid); if (so) { setName(n => n || so.name); setCity(so.city); } }).catch(() => {});
  }, [aid]);

  const run = async (fn: () => Promise<unknown>, done?: string) => {
    if (busy) return;
    setBusy(true);
    try { await fn(); if (done) toast(done, 'checkmark-circle'); await load(); } catch (e) { fail(e); } finally { setBusy(false); }
  };

  const today = todayIst();
  const live = !!day?.checkedInAt && !day.checkedOutAt;
  const finished = !!day?.checkedOutAt || day?.status === 'Done';
  const cancelled = day?.status === 'Cancelled';
  const items = day?.items ?? [];
  const marked = items.filter(i => i.status === 'Done' || i.status === 'Follow-up').length;
  const dayWord = date === today ? t('vpm.today') : date === addDays(today, 1) ? t('pm.tomorrow') : `${t(('vpm.dy.' + weekdayOf(date)) as Key)} ${dayMonth(date)}`;
  const onPlan = new Set(items.map(i => i.ref).filter(Boolean));
  // open requests here that someone on site could look at: common areas first, the oldest first
  const suggest = open.filter(i => !onPlan.has(i.ref)).sort((a, b) => Number(b.scope === 'common') - Number(a.scope === 'common') || Date.parse(a.createdAt) - Date.parse(b.createdAt)).slice(0, 3);

  /** tap what happened; tapping the same again takes it back */
  const mark = (i: SiteItem, to: 'Done' | 'Follow-up') => {
    const next = i.status === to ? 'Scheduled' : to;
    setDayState(d => d && { ...d, items: d.items.map(x => (x.id === i.id ? { ...x, status: next } : x)) });
    updateSiteItem(aid, i.id, { status: next }).catch(e => { fail(e); void load(); });
  };
  const saveNote = (i: SiteItem) => {
    const v = (notes[i.id] ?? '').trim();
    if (v === i.reply) return;
    updateSiteItem(aid, i.id, { reply: v }).then(() => setDayState(d => d && { ...d, items: d.items.map(x => (x.id === i.id ? { ...x, reply: v } : x)) })).catch(fail);
  };
  /** the request behind a fixed item, closed for the resident too — through "Acknowledged" when nobody picked it up yet */
  const closeRequest = (i: SiteItem) => void run(async () => {
    const note = (notes[i.id] ?? '').trim() || t('pm.v.fixedOnVisit');
    if (i.issueStatus === 'Submitted') await move(aid, i.ref!, 'Acknowledged');
    await move(aid, i.ref!, 'Resolved', { note });
  }, t('pm.v.requestClosed', { ref: i.ref! }));

  const add = () => {
    if (title.trim().length < 3) { toast(t('mgr.v.titleReq'), 'alert-circle'); return; }
    void run(async () => { await addSiteItem(aid, { date, title: title.trim(), kind, ...(time ? { time } : {}) }); setAdding(false); setTitle(''); setTime(''); }, t('mgr.v.added'));
  };
  const addRequest = (i: Ticket) => void run(() => addSiteItem(aid, { date, title: i.title, kind: 'Inspection', issueRef: i.ref, location: i.scope === 'common' ? i.location : i.unit ?? i.location }), t('mgr.v.added'));
  const startFinish = () => {
    // a first draft of the report from what was marked — the manager edits it before it goes to residents
    const fixed = items.filter(i => i.status === 'Done').map(i => i.title + (i.reply ? ` (${i.reply})` : ''));
    const follow = items.filter(i => i.status === 'Follow-up').map(i => i.title + (i.reply ? ` (${i.reply})` : ''));
    setReport([fixed.length ? t('pm.v.rFixed', { list: fixed.join('; ') }) : '', follow.length ? t('pm.v.rFollow', { list: follow.join('; ') }) : ''].filter(Boolean).join('\n'));
    setSendNow(true);
    setFinishing(true);
  };
  const finish = () => void run(async () => {
    const r = await checkOut(aid, date, report.trim(), sendNow);
    setFinishing(false);
    if (r.returned) toast(t('mgr.v.returned', { n: r.returned }), 'information-circle');
  }, sendNow ? t('mgr.v.finished') : t('pmx.v.draftSaved'));
  /** a draft report: keep working on it, or send it to residents (and the notice board) — once sent it is final */
  const keepDraft = () => {
    if ((draft ?? '').trim().length < 10) { toast(t('pmx.v.reportShort'), 'alert-circle'); return; }
    void run(() => saveReport(aid, date, draft!.trim(), false), t('pmx.v.draftSaved'));
  };
  const sendDraft = () => {
    if ((draft ?? '').trim().length < 10) { toast(t('pmx.v.reportShort'), 'alert-circle'); return; }
    confirm(t('pmx.v.sendT'), t('pmx.v.sendB'), t('pmx.v.send'), t('common.cancel'),
      () => void run(() => saveReport(aid, date, draft!.trim(), true), t('pmx.v.sent')), { tone: 'primary', icon: 'send' });
  };
  /** the plan as a notice for everyone: the common-area things only — a resident's own request stays theirs */
  const planNotice = () => {
    const shared = items.filter(i => i.kind !== 'Request' && !i.resident);
    const lines = shared.map(i => `• ${i.time ? clock(i.time) + ' — ' : ''}${i.title}${i.location ? ' (' + i.location + ')' : ''}`);
    router.push({ pathname: '/manage/[aid]/notice', params: {
      aid, name: short,
      title: t('pmx.v.planTitle', { day: `${t(('vpm.dy.' + weekdayOf(date)) as Key)} ${dayMonth(date)}` }),
      body: [t('pmx.v.planIntro', { from: clock(day!.start), to: clock(day!.end) }), ...lines, '', t('pmx.v.planOutro')].join('\n'),
    } });
  };

  const back = () => (router.canGoBack() ? router.back() : router.navigate('/manage/visits'));
  const short = name.split(' ')[0] || t('mgr.v.title');

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <PageTop title={name || t('mgr.v.title')} right={`${t(('vpm.dy.' + weekdayOf(date)) as Key)} ${Number(date.slice(8))}`} onBack={back} />
      <ScrollView contentContainerStyle={{ paddingBottom: 24 + insets.bottom }} keyboardShouldPersistTaps="handled" refreshControl={<RefreshControl refreshing={loading} onRefresh={load} tintColor={C.acc} />}>
        {!day && !loading && <Panel><Txt w={700}>{t('pm.v.noVisit')}</Txt><Meta style={{ marginTop: 4 }}>{t('pm.v.noVisitB')}</Meta></Panel>}

        {day && live && (
          <FadeIn>
            <LinearGradient colors={['#231660', '#3B1FA8', '#4C2BC4']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={s.live}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <View style={s.liveDot} />
                <Txt w={800} style={{ color: 'rgba(255,255,255,.85)', fontSize: 12, letterSpacing: 0.8 }}>{t('pm.v.checkedIn', { time: clockOf(new Date(day.checkedInAt!)), for: onSiteFor(day.checkedInAt!) }).toUpperCase()}</Txt>
              </View>
              <Txt w={800} style={{ color: '#fff', fontSize: 22, marginTop: 6 }}>{t('pm.v.progress', { done: marked, all: items.length })}</Txt>
              <View style={s.track}><View style={[s.fill, { width: `${items.length ? Math.max(4, (marked / items.length) * 100) : 4}%` }]} /></View>
              <Txt style={{ color: 'rgba(255,255,255,.85)', fontSize: 13.5, marginTop: 10 }}>{t('pm.v.until', { time: clock(day.end) })}</Txt>
            </LinearGradient>
          </FadeIn>
        )}

        {day && !live && (
          <Panel>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Icon name={finished ? 'checkmark-circle-outline' : cancelled ? 'close-circle-outline' : 'calendar-outline'} size={16} color={finished ? C.good : cancelled ? C.bad : C.ink2} />
              <Txt w={800} style={{ fontSize: 12, letterSpacing: 0.8, color: finished ? C.good : cancelled ? C.bad : C.ink2 }}>
                {(finished ? t('pm.v.doneKicker') : cancelled ? t('vpm.cancelled') : t('pm.v.whenKicker', { day: dayWord, from: clock(day.start), to: clock(day.end) })).toUpperCase()}
              </Txt>
            </View>
            <Txt w={800} style={{ fontSize: 18, marginTop: 6 }}>{name}</Txt>
            <Meta style={{ fontSize: 13.5, marginTop: 2 }}>{t('pm.items', { n: items.length })}{city ? ' · ' + city : ''}</Meta>
            {finished && day.checkedInAt && day.checkedOutAt && (
              <Meta style={{ fontSize: 13.5, marginTop: 8 }}>{t('mgr.v.onSiteFor', { from: clockOf(new Date(day.checkedInAt)), to: clockOf(new Date(day.checkedOutAt)), dur: between(day.checkedInAt, day.checkedOutAt) })}</Meta>
            )}
            {finished && !!day.report && draft === null && <>
              {!!day.reportPublishedAt && <View style={{ marginTop: 10 }}><Tag icon="checkmark" label={t('pmx.v.sentAgo', { when: ago(day.reportPublishedAt, t) })} fg={C.good} bg={C.goodBg} /></View>}
              <Txt style={{ fontSize: 14, lineHeight: 21, color: C.ink2, marginTop: 10 }}>{day.report}</Txt>
            </>}
            {/* a report kept as a draft: residents haven't seen it yet */}
            {finished && draft !== null && <>
              <View style={{ marginTop: 10 }}><Tag icon="time-outline" label={t('pmx.v.notSent')} fg={C.warn} bg={C.warnBg} /></View>
              <Input value={draft} onChangeText={setDraft} multiline maxLength={3000} style={{ minHeight: 120, textAlignVertical: 'top', marginTop: 10 }} accessibilityLabel={t('mgr.v.report')} />
              <Meta style={{ marginTop: 6, fontSize: 12.5 }}>{t('pmx.v.draftHint')}</Meta>
              <View style={{ flexDirection: 'row', gap: 10, marginTop: 12 }}>
                <Btn variant="ghost" icon="save-outline" label={t('pmx.v.saveDraft')} disabled={busy} onPress={keepDraft} style={{ flex: 1, minHeight: 46 }} />
                <Btn icon="send" label={t('pmx.v.send')} disabled={busy} onPress={sendDraft} style={{ flex: 1, minHeight: 46 }} />
              </View>
            </>}
            {cancelled && !!day.note && <Meta style={{ fontSize: 13.5, marginTop: 8 }}>{day.note}</Meta>}
            {!finished && !cancelled && date > today && (
              <View style={s.lock}><Icon name="lock-closed-outline" size={15} color={C.ink2} /><Meta style={{ fontSize: 13.5 }}>{t('pm.v.opensOn', { day: `${t(('vpm.dy.' + weekdayOf(date)) as Key)} ${dayMonth(date)}` })}</Meta></View>
            )}
            {!finished && !cancelled && date === today && (
              <Btn full icon="location" label={t('mgr.v.checkIn')} disabled={busy} onPress={() => void run(() => checkIn(aid, date), t('mgr.v.checkedIn'))} style={{ marginHorizontal: 0, marginTop: 14, minHeight: 50 }} />
            )}
            {/* a past visit nobody checked in to can still be closed */}
            {!finished && !cancelled && date < today && (
              <Btn full variant="ghost" icon="checkmark-done" label={t('mgr.v.dayDone')} disabled={busy} onPress={() => void run(() => setDay(aid, date, { status: 'Done' }))} style={{ marginHorizontal: 0, marginTop: 14 }} />
            )}
            {cancelled && <Btn full variant="ghost" label={t('mgr.v.restoreDay')} disabled={busy} onPress={() => void run(() => setDay(aid, date, { status: 'Planned', note: '' }))} style={{ marginHorizontal: 0, marginTop: 14 }} />}
          </Panel>
        )}

        {/* on site: each thing on the plan, marked as it happens */}
        {day && live && <>
          <Meta style={{ fontSize: 13.5, paddingHorizontal: 18, marginBottom: 10 }}>{t('pm.v.tapHint')}</Meta>
          {!items.length && <Panel><Meta>{t('mgr.v.empty')}</Meta></Panel>}
          {items.map(i => {
            const done = i.status === 'Done', fu = i.status === 'Follow-up';
            const isReq = !!i.ref;
            const state: { icon: IconName; bg: string } | null = done ? { icon: 'checkmark', bg: C.good } : fu ? { icon: 'arrow-redo', bg: '#B45309' } : null;
            return (
              <View key={i.id} style={[s.item, done && s.itemDone, fu && s.itemFu]}>
                <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
                  {state ? <View style={[s.state, { backgroundColor: state.bg }]}><Icon name={state.icon} size={15} color="#fff" /></View> : <View style={[s.state, s.stateNone]} />}
                  <View style={{ flex: 1 }}>
                    <Txt w={800} style={{ fontSize: 15.5 }}>{i.title}</Txt>
                    <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', marginTop: 2 }}>
                      <Meta style={{ fontSize: 13 }}>{[i.time ? clock(i.time) : null, i.location || null].filter(Boolean).join(' · ')}{i.ref && (i.time || i.location) ? ' · ' : ''}</Meta>
                      {!!i.ref && (
                        <Pressable onPress={() => router.push({ pathname: '/manage/[aid]/[ref]', params: { aid, ref: i.ref! } })} hitSlop={6} accessibilityRole="link">
                          <Txt w={800} style={{ fontSize: 13, color: C.acc }}>{i.ref}</Txt>
                        </Pressable>
                      )}
                    </View>
                    {!!i.resident && <Meta style={{ marginTop: 2 }}>{t('pm.v.askedBy', { name: i.resident.name, unit: i.resident.unit ?? '' })}</Meta>}
                  </View>
                </View>
                <View style={s.marks}>
                  <Pressable onPress={() => mark(i, 'Done')} accessibilityRole="button" accessibilityState={{ selected: done }} style={[s.markBtn, done && s.markDone]}>
                    <Icon name={isReq ? 'construct-outline' : 'checkmark-done-outline'} size={17} color={done ? C.good : C.ink} />
                    <Txt w={700} style={{ fontSize: 14.5, color: done ? C.good : C.ink }}>{t(isReq ? 'pm.v.fixed' : 'pm.v.done')}</Txt>
                  </Pressable>
                  <Pressable onPress={() => mark(i, 'Follow-up')} accessibilityRole="button" accessibilityState={{ selected: fu }} style={[s.markBtn, fu && s.markFu]}>
                    <Icon name="arrow-redo-outline" size={17} color={fu ? '#B45309' : C.ink} />
                    <Txt w={700} style={{ fontSize: 14.5, color: fu ? '#B45309' : C.ink }}>{t('pm.v.followUp')}</Txt>
                  </Pressable>
                </View>
                {(done || fu) && (
                  <Input value={notes[i.id] ?? ''} onChangeText={v => setNotes(n => ({ ...n, [i.id]: v }))} onBlur={() => saveNote(i)} onSubmitEditing={() => saveNote(i)}
                    placeholder={t(done ? 'pm.v.notePhDone' : 'pm.v.notePhFu')} maxLength={300} style={{ marginTop: 10, borderRadius: 12 }} accessibilityLabel={t('pm.v.noteLabel')} />
                )}
                {done && isReq && !!i.issueStatus && OPEN.includes(i.issueStatus) && (
                  <Pressable onPress={() => closeRequest(i)} disabled={busy} accessibilityRole="button" style={s.closeReq}>
                    <Icon name="checkmark-circle-outline" size={16} color={C.good} />
                    <Txt w={700} style={{ fontSize: 13.5, color: C.good }}>{t('pm.v.closeReq', { ref: i.ref! })}</Txt>
                  </Pressable>
                )}
              </View>
            );
          })}
          <Pressable onPress={() => router.push({ pathname: '/manage/log', params: { aid, visit: date } })} accessibilityRole="button" style={({ pressed }) => [s.logNew, pressed && { opacity: 0.85 }]}>
            <Icon name="camera-outline" size={19} color={C.acc} />
            <Txt w={800} style={{ fontSize: 15, color: C.acc }}>{t('pm.v.logNew')}</Txt>
          </Pressable>
          <Btn full icon="flag" label={t('mgr.v.finish')} disabled={busy} onPress={startFinish} style={{ marginHorizontal: 16, marginTop: 4, minHeight: 52, borderRadius: 16 }} />
        </>}

        {/* before the visit (or after it): the plan, in time order */}
        {day && !live && <>
          <Head title={t('pm.v.plan')} right={!finished && !cancelled ? t('pm.v.add') : undefined} onRight={() => { setAdding(true); setTitle(''); setTime(''); setKind('Inspection'); }} />
          <Panel style={{ paddingVertical: 4 }}>
            {!items.length && <Meta style={{ paddingVertical: 12 }}>{t('mgr.v.empty')}</Meta>}
            {items.map((i, idx) => (
              <View key={i.id} style={[s.planRow, idx > 0 && s.planLine]}>
                <Txt w={700} style={s.planTime}>{i.time ? clock(i.time) : '—'}</Txt>
                <View style={{ flex: 1 }}>
                  <Txt w={600} style={{ fontSize: 14.5, lineHeight: 20, textDecorationLine: i.status === 'Done' ? 'line-through' : 'none', color: i.status === 'Done' ? C.ink3 : C.ink }}>{i.title}</Txt>
                  <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
                    {!!i.ref && (
                      <Pressable onPress={() => router.push({ pathname: '/manage/[aid]/[ref]', params: { aid, ref: i.ref! } })} accessibilityRole="link" style={s.refChip}>
                        <Icon name="link-outline" size={12} color={C.acc} /><Txt w={700} style={{ fontSize: 12, color: C.acc }}>{i.ref}</Txt>
                      </Pressable>
                    )}
                    {i.status === 'Follow-up' && <Txt w={700} style={{ fontSize: 12, color: '#B45309' }}>{t('pm.v.followUp')}</Txt>}
                    {!!i.reply && finished && <Meta style={{ fontSize: 12.5 }}>{i.reply}</Meta>}
                    {!!i.resident && <Meta style={{ fontSize: 12.5 }}>{t('pm.v.askedBy', { name: i.resident.name, unit: i.resident.unit ?? '' })}</Meta>}
                  </View>
                </View>
                {/* a resident's own request is answered in the planner, not deleted from here */}
                {!finished && !cancelled && i.kind !== 'Request' && (
                  <Pressable onPress={() => void run(() => removeSiteItem(aid, i.id))} hitSlop={10} accessibilityRole="button" accessibilityLabel={t('pm.v.removeIt', { title: i.title })}>
                    <Icon name="close" size={20} color={C.ink3} />
                  </Pressable>
                )}
              </View>
            ))}
          </Panel>

          {!finished && !cancelled && suggest.length > 0 && <>
            <Head title={t('pm.v.suggest')} />
            <Meta style={{ fontSize: 13, paddingHorizontal: 18, marginTop: -6, marginBottom: 8 }}>{t('pm.v.suggestB')}</Meta>
            <Panel style={{ paddingVertical: 4 }}>
              {suggest.map((i, idx) => (
                <View key={i.ref} style={[s.planRow, idx > 0 && s.planLine, { alignItems: 'center' }]}>
                  <View style={{ flex: 1 }}>
                    <Txt w={700} style={{ fontSize: 14.5 }} numberOfLines={2}>{i.title}</Txt>
                    <Meta>{i.ref} · {t('pm.sla.open', { open: openFor(i.createdAt, t) })}</Meta>
                  </View>
                  <Pressable onPress={() => addRequest(i)} disabled={busy} accessibilityRole="button" accessibilityLabel={t('pm.v.addIt', { title: i.title })} style={s.addBtn}>
                    <Icon name="add" size={16} color={C.acc} /><Txt w={800} style={{ fontSize: 13, color: C.acc }}>{t('pm.v.add')}</Txt>
                  </Pressable>
                </View>
              ))}
            </Panel>
          </>}
          {!finished && !cancelled && items.some(i => i.kind !== 'Request' && !i.resident) && (
            <Btn variant="ghost" icon="megaphone-outline" label={t('pmx.v.planNotice')} disabled={busy} onPress={planNotice} style={{ marginHorizontal: 16, marginBottom: 8, minHeight: 46 }} />
          )}
          {!finished && !cancelled && <Meta style={{ fontSize: 13, textAlign: 'center', marginHorizontal: 24, marginTop: 4 }}>{t('pm.v.residentsSee', { name: short })}</Meta>}
        </>}

        {!!day && !finished && (
          <Pressable onPress={() => router.push({ pathname: '/manage/[aid]/visits', params: { aid, name: short } })} accessibilityRole="link" style={{ alignSelf: 'center', marginTop: 16, padding: 8 }}>
            <Txt w={700} style={{ fontSize: 13.5, color: C.acc }}>{t('pm.v.planner')}</Txt>
          </Pressable>
        )}
        <View style={kit.end} />
      </ScrollView>

      <Sheet visible={adding} onClose={() => setAdding(false)} title={t('pm.v.addTitle')}>
        <Label>{t('mgr.v.itemTitle')}</Label>
        <Input value={title} onChangeText={setTitle} placeholder={t('mgr.v.itemTitlePh')} maxLength={120} />
        <Label>{t('mgr.v.kind')}</Label>
        <Chips items={KINDS.map(k => [k, tx('vpm.kind', k)] as const)} value={kind} onChange={setKind} />
        <Label>{t('mgr.v.time')}</Label>
        <TimePicker value={time} onChange={setTime} from={day?.start ?? '09:00'} to={day?.end ?? '12:00'} step={15} optional noneLabel={t('mgr.v.anyTime')} />
        <Btn full icon="add" label={t('mgr.v.add')} disabled={busy} onPress={add} style={{ marginHorizontal: 0, marginTop: 18, minHeight: 50 }} />
      </Sheet>

      <Sheet visible={finishing} onClose={() => setFinishing(false)} title={t('mgr.v.finish')} sub={t('pm.v.finishB')}>
        <Input value={report} onChangeText={setReport} placeholder={t('mgr.v.reportPh')} multiline maxLength={3000} style={{ minHeight: 140, textAlignVertical: 'top' }} accessibilityLabel={t('mgr.v.report')} />
        {items.length - marked > 0 && <Meta style={{ marginTop: 8, fontSize: 13 }}>{t('pm.v.unmarked', { n: items.length - marked })}</Meta>}
        <Pressable onPress={() => setSendNow(v => !v)} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 14 }} accessibilityRole="checkbox" accessibilityState={{ checked: sendNow }}>
          <Check on={sendNow} onPress={() => setSendNow(v => !v)} label={t('pmx.v.sendNow')} />
          <View style={{ flex: 1 }}>
            <Txt w={700} style={{ fontSize: 14 }}>{t('pmx.v.sendNow')}</Txt>
            <Meta style={{ fontSize: 12.5 }}>{t(sendNow ? 'pmx.v.sendNowB' : 'pmx.v.draftB')}</Meta>
          </View>
        </Pressable>
        <Btn full icon={sendNow ? 'flag' : 'save-outline'} label={t(sendNow ? 'pm.v.sendFinish' : 'pmx.v.finishDraft')} disabled={busy || report.trim().length < 10} onPress={finish} style={{ marginHorizontal: 0, marginTop: 14, minHeight: 50 }} />
      </Sheet>
    </View>
  );
}

const s = StyleSheet.create({
  live: { marginHorizontal: 16, marginBottom: 12, borderRadius: 22, padding: 18 },
  liveDot: { width: 9, height: 9, borderRadius: 5, backgroundColor: '#4ADE80' },
  track: { height: 7, borderRadius: 4, backgroundColor: 'rgba(255,255,255,.18)', marginTop: 12, overflow: 'hidden' },
  fill: { height: 7, borderRadius: 4, backgroundColor: '#4ADE80' },
  lock: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 12, paddingTop: 12, borderTopWidth: 1, borderTopColor: C.line },
  item: { marginHorizontal: 16, marginBottom: 12, backgroundColor: '#fff', borderRadius: 20, borderWidth: 1, borderColor: C.line, padding: 14 },
  itemDone: { backgroundColor: '#F3FBF6', borderColor: '#BFE6CF' },
  itemFu: { backgroundColor: '#FFF8EB', borderColor: '#F2D9A8' },
  state: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center', marginTop: 1 },
  stateNone: { borderWidth: 2, borderColor: C.accBorder, backgroundColor: '#fff' },
  marks: { flexDirection: 'row', gap: 10, marginTop: 12 },
  markBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 46, borderRadius: 14, borderWidth: 1.5, borderColor: C.line, backgroundColor: '#fff' },
  markDone: { borderColor: C.good, backgroundColor: '#E4F7EE' },
  markFu: { borderColor: '#D97706', backgroundColor: '#FEF3C7' },
  closeReq: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 10, alignSelf: 'flex-start', paddingVertical: 4 },
  logNew: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginHorizontal: 16, marginBottom: 10, borderRadius: 16, borderWidth: 1.5, borderStyle: 'dashed', borderColor: C.accBorder, paddingVertical: 14, backgroundColor: '#fff' },
  planRow: { flexDirection: 'row', gap: 12, paddingVertical: 12, alignItems: 'flex-start' },
  planLine: { borderTopWidth: 1, borderTopColor: C.line },
  planTime: { width: 64, fontSize: 13, color: C.ink2, marginTop: 1 },
  refChip: { flexDirection: 'row', alignItems: 'center', gap: 3, backgroundColor: C.accBg, borderRadius: 8, paddingHorizontal: 7, paddingVertical: 3 },
  addBtn: { flexDirection: 'row', alignItems: 'center', gap: 3, borderRadius: 12, borderWidth: 1, borderColor: C.accBorder, paddingHorizontal: 12, paddingVertical: 8 },
});
