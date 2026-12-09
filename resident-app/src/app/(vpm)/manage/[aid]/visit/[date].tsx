import { LinearGradient } from 'expo-linear-gradient';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Linking, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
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
import { list as inspectionsOf, type Head as Inspection } from '@/lib/inspections';
import { metres, metresBetween, useSitePosition, type Where } from '@/lib/position';
import { useFocusEffect } from '@/lib/refresh';
import {
  addSiteItem, checkIn, checkOut, move, removeSiteItem, saveReport, setDay, siteBoard, tickets, updateSiteItem, vpmMe,
  type SiteDay, type SiteItem, type SiteSpot, type Ticket,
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
  // which visit day it goes on: this one by default, or another day in the next two weeks
  const [addDay, setAddDay] = useState(date);
  const [visitDays, setVisitDays] = useState<Record<string, SiteDay>>({});
  const [finishing, setFinishing] = useState(false);
  const [report, setReport] = useState('');
  // send the report as the visit ends, or keep it as a draft to finish later
  const [sendNow, setSendNow] = useState(true);
  const [draft, setDraft] = useState<string | null>(null);
  // the society's location: check-in and check-out work only near it
  const [site, setSite] = useState<SiteSpot | null>(null);
  // inspections done on this visit: started here between check-in and check-out
  const [inspections, setInspections] = useState<Inspection[]>([]);
  // after check-out: where to go next (undefined while looking, null when nothing is planned)
  const [next, setNext] = useState<{ v: SiteDay; aid: string; name: string; away: number | null } | null | undefined>(undefined);

  const fail = useCallback((e: unknown) => toast(e instanceof ApiError ? e.message : t('live.failed'), 'alert-circle'), [toast, t]);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const b = await siteBoard(aid, date, 1);
      const d = b.days.find(x => x.date === date) ?? null;
      setDayState(d);
      setSite(b.site ?? null);
      if (d) setNotes(Object.fromEntries(d.items.map(i => [i.id, i.reply])));
      setDraft(d?.checkedOutAt && d.reportPublishedAt === null ? d.report ?? '' : null);
      tickets(aid).then(l => setOpen(l.filter(i => OPEN.includes(i.status)))).catch(() => {});
      if (d?.checkedInAt) {
        const from = Date.parse(d.checkedInAt), to = d.checkedOutAt ? Date.parse(d.checkedOutAt) : Infinity;
        inspectionsOf(aid).then(l => setInspections(l.filter(x => Date.parse(x.startedAt) >= from && Date.parse(x.startedAt) <= to))).catch(() => {});
      } else setInspections([]);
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
  // once this visit is over: the manager's next visit, at any of their societies
  useEffect(() => {
    if (!finished) return;
    let gone = false;
    (async () => {
      const m = await vpmMe();
      const boards = (await Promise.all(m.societies.map(so => siteBoard(so.id, todayIst(), 21).then(b => ({ so, b })).catch(() => null)))).filter(x => !!x);
      const here = boards.find(x => x.so.id === aid)?.b.site ?? null;
      const ahead = boards.flatMap(({ so, b }) => b.days.map(v => ({ v, so, site: b.site ?? null })))
        .filter(x => !(x.so.id === aid && x.v.date === date) && x.v.status === 'Planned' && !x.v.checkedOutAt && x.v.date >= todayIst())
        .sort((a, b) => a.v.date.localeCompare(b.v.date) || a.v.start.localeCompare(b.v.start));
      const n = ahead[0];
      if (gone) return;
      setNext(n ? { v: n.v, aid: n.so.id, name: n.so.name, away: here && n.site && n.so.id !== aid ? metresBetween(here, n.site) : null } : null);
    })().catch(() => { if (!gone) setNext(null); });
    return () => { gone = true; };
  }, [finished, aid, date]);
  const cancelled = day?.status === 'Cancelled';
  // on the visit day the phone has to be at the society to check in, and again to finish
  const gateIn = !!day && !live && !finished && !cancelled && date === today;
  const gateOut = live && date === today;
  const { where, retry, fixNow } = useSitePosition(site, gateIn || gateOut);
  const here = where.kind === 'fix' && where.near;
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

  const openAdd = () => {
    setAdding(true); setTitle(''); setTime(''); setKind('Inspection'); setAddDay(date);
    siteBoard(aid, today, 14).then(b => setVisitDays(Object.fromEntries(b.days.map(d => [d.date, d])))).catch(() => {});
  };
  const dayName = (d: string) => `${t(('vpm.dy.' + weekdayOf(d)) as Key)} ${dayMonth(d)}`;
  // the next two weeks, and this visit's own day wherever it falls
  const addChoices = [...new Set([date, ...Array.from({ length: 14 }, (_, i) => addDays(today, i))])].filter(d => d >= today || d === date).sort();
  const addTo = addDay === date ? day : visitDays[addDay] ?? null;
  const add = () => {
    if (title.trim().length < 3) { toast(t('mgr.v.titleReq'), 'alert-circle'); return; }
    void run(async () => { await addSiteItem(aid, { date: addDay, title: title.trim(), kind, ...(time ? { time } : {}) }); setAdding(false); setTitle(''); setTime(''); },
      addDay === date ? t('mgr.v.added') : t('pmx.a.addedOn', { day: dayName(addDay) }));
  };
  const addRequest = (i: Ticket) => void run(() => addSiteItem(aid, { date, title: i.title, kind: 'Inspection', issueRef: i.ref, location: i.scope === 'common' ? i.location : i.unit ?? i.location }), t('mgr.v.added'));
  /** a fresh reading, then the check-in itself — the server checks the distance too */
  const doCheckIn = async () => {
    if (busy) return;
    setBusy(true);
    const fix = await fixNow();
    setBusy(false);
    if (!fix) { toast(t('pm.geo.failed'), 'alert-circle'); return; }
    void run(() => checkIn(aid, date, fix), t('mgr.v.checkedIn'));
  };
  const startFinish = () => {
    // a first draft of the report from what was marked — the manager edits it before it goes to residents
    const fixed = items.filter(i => i.status === 'Done').map(i => i.title + (i.reply ? ` (${i.reply})` : ''));
    const follow = items.filter(i => i.status === 'Follow-up').map(i => i.title + (i.reply ? ` (${i.reply})` : ''));
    // and each inspection submitted on the visit, in a line
    const checked = inspections.filter(x => x.status === 'Submitted').map(x => t('pm.ins.rLine', { ref: x.ref, where: x.where, n: x.counts.rated, f: x.counts.findings }));
    setReport([fixed.length ? t('pm.v.rFixed', { list: fixed.join('; ') }) : '', follow.length ? t('pm.v.rFollow', { list: follow.join('; ') }) : '', ...checked].filter(Boolean).join('\n'));
    setSendNow(true);
    setFinishing(true);
  };
  const finish = async () => {
    if (busy) return;
    // on the visit day the phone's location goes with it; a visit closed on a later day goes without
    let fix = null;
    if (gateOut) {
      setBusy(true);
      fix = await fixNow();
      setBusy(false);
      if (!fix) { toast(t('pm.geo.failed'), 'alert-circle'); return; }
    }
    finishWith(fix);
  };
  const finishWith = (fix: Awaited<ReturnType<typeof fixNow>>) => void run(async () => {
    const r = await checkOut(aid, date, report.trim(), sendNow, fix);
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

  /** "Today" / "Tomorrow" / "Thu 11 Dec" */
  const whenWord = (d: string) => (d === today ? t('vpm.today') : d === addDays(today, 1) ? t('pm.tomorrow') : `${t(('vpm.dy.' + weekdayOf(d)) as Key)} ${dayMonth(d)}`);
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
            {finished && (day.checkInPlace?.distance != null || day.checkOutPlace?.distance != null) && (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 }}>
                <Icon name="location-outline" size={14} color={C.ink2} />
                <Meta style={{ fontSize: 13, flex: 1 }}>{[
                  day.checkInPlace?.distance != null ? t('pm.geo.in', { d: metres(day.checkInPlace.distance) }) : null,
                  day.checkOutPlace?.distance != null ? t('pm.geo.out', { d: metres(day.checkOutPlace.distance) }) : null,
                ].filter(Boolean).join(' · ')}</Meta>
              </View>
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
            {finished && inspections.length > 0 && (
              <View style={{ marginTop: 12, gap: 8 }}>
                {inspections.map(x => <InspectionRow key={x.id} x={x} flat onPress={() => router.push({ pathname: '/manage/[aid]/inspections/[id]', params: { aid, id: x.id } })} />)}
              </View>
            )}
            {cancelled && !!day.note && <Meta style={{ fontSize: 13.5, marginTop: 8 }}>{day.note}</Meta>}
            {!finished && !cancelled && date > today && (
              <View style={s.lock}><Icon name="lock-closed-outline" size={15} color={C.ink2} /><Meta style={{ fontSize: 13.5 }}>{t('pm.v.opensOn', { day: `${t(('vpm.dy.' + weekdayOf(date)) as Key)} ${dayMonth(date)}` })}</Meta></View>
            )}
            {gateIn && <>
              <WhereRow where={where} retry={retry} out={false} />
              <Btn full icon="location" label={t('mgr.v.checkIn')} disabled={busy || !here} onPress={() => void doCheckIn()} style={{ marginHorizontal: 0, marginTop: 10, minHeight: 50 }} />
            </>}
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
          {/* the inspection checklist, walked on this visit */}
          <Head title={t('pm.ins.title')} />
          {inspections.map(x => <InspectionRow key={x.id} x={x} onPress={() => router.push({ pathname: '/manage/[aid]/inspections/[id]', params: { aid, id: x.id } })} />)}
          <Pressable onPress={() => router.push({ pathname: '/manage/[aid]/inspections', params: { aid, start: '1' } })} accessibilityRole="button" style={({ pressed }) => [s.logNew, pressed && { opacity: 0.85 }]}>
            <Icon name="clipboard-outline" size={19} color={C.acc} />
            <Txt w={800} style={{ fontSize: 15, color: C.acc }}>{t(inspections.length ? 'pm.ins.another' : 'pm.ins.start')}</Txt>
          </Pressable>
          <Pressable onPress={() => router.push({ pathname: '/manage/log', params: { aid, visit: date } })} accessibilityRole="button" style={({ pressed }) => [s.logNew, pressed && { opacity: 0.85 }]}>
            <Icon name="camera-outline" size={19} color={C.acc} />
            <Txt w={800} style={{ fontSize: 15, color: C.acc }}>{t('pm.v.logNew')}</Txt>
          </Pressable>
          {gateOut && <View style={{ marginHorizontal: 16 }}><WhereRow where={where} retry={retry} out /></View>}
          <Btn full icon="flag" label={t('mgr.v.finish')} disabled={busy || (gateOut && !here)} onPress={startFinish} style={{ marginHorizontal: 16, marginTop: gateOut ? 10 : 4, minHeight: 52, borderRadius: 16 }} />
        </>}

        {/* the visit is over: on to the next one */}
        {day && finished && next !== undefined && <>
          <Head title={t('pm.next.title')} />
          {next ? (
            <Pressable onPress={() => router.push({ pathname: '/manage/[aid]/visit/[date]', params: { aid: next.aid, date: next.v.date, name: next.name } })} accessibilityRole="button"
              style={({ pressed }) => [s.next, pressed && { opacity: 0.85 }]}>
              <View style={s.nextIc}><Icon name="navigate" size={20} color={C.acc} /></View>
              <View style={{ flex: 1 }}>
                <Txt w={800} style={{ fontSize: 15.5 }} numberOfLines={1}>{next.name}</Txt>
                <Meta style={{ marginTop: 2 }}>{`${whenWord(next.v.date)}, ${clock(next.v.start)} – ${clock(next.v.end)} · ${t('pm.items', { n: next.v.items.length })}`}</Meta>
                {next.away != null && <Meta style={{ marginTop: 2 }}>{t('pm.next.away', { d: metres(next.away) })}</Meta>}
              </View>
              <Txt w={800} style={{ fontSize: 14, color: C.acc }}>{t('pm.next.open')}</Txt>
            </Pressable>
          ) : <Panel><Meta>{t('pm.next.none')}</Meta></Panel>}
        </>}

        {/* before the visit (or after it): the plan, in time order */}
        {day && !live && <>
          <Head title={t('pm.v.plan')} right={!finished && !cancelled ? t('pm.v.add') : undefined} onRight={openAdd} />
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
        <Label>{t('pmx.a.day')}</Label>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 7 }}>
          {addChoices.map(d => {
            const sel = d === addDay;
            const v = d === date ? day : visitDays[d];
            const off = v?.status === 'Cancelled' || (d !== date && (v?.status === 'Done' || !!v?.checkedOutAt));
            const note = d === date ? t('pmx.a.this') : v?.status === 'Cancelled' ? t('vpm.cancelled') : off ? t('vpm.done') : v ? t('pmx.a.visit') : '';
            return (
              <Pressable key={d} disabled={off} onPress={() => { setAddDay(d); setTime(''); }} accessibilityRole="radio" accessibilityState={{ selected: sel, disabled: off }}
                accessibilityLabel={`${dayName(d)}${note ? ', ' + note : ''}`} style={[s.dayChip, sel && s.dayChipSel, off && { opacity: 0.45 }]}>
                <Txt w={800} style={{ fontSize: 11, color: sel ? '#fff' : C.ink2 }}>{(d === today ? t('vpm.today') : t(('vpm.dy.' + weekdayOf(d)) as Key)).toUpperCase()}</Txt>
                <Txt w={800} style={{ fontSize: 15, color: sel ? '#fff' : C.ink }}>{dayMonth(d)}</Txt>
                <Txt w={700} style={{ fontSize: 10.5, marginTop: 1, color: sel ? 'rgba(255,255,255,.85)' : v && !off ? C.acc : C.ink3 }}>{note || ' '}</Txt>
              </Pressable>
            );
          })}
        </ScrollView>
        {!addTo && <Meta style={{ marginTop: 8, fontSize: 12.5 }}>{t('pmx.a.extra', { day: dayName(addDay) })}</Meta>}
        <Label>{t('mgr.v.time')}</Label>
        <TimePicker key={addDay} value={time} onChange={setTime} from={addTo?.start ?? day?.start ?? '09:00'} to={addTo?.end ?? day?.end ?? '12:00'} step={15} optional noneLabel={t('mgr.v.anyTime')} />
        <Btn full icon="add" label={addDay === date ? t('mgr.v.add') : t('pmx.a.addTo', { day: dayName(addDay) })} disabled={busy} onPress={add} style={{ marginHorizontal: 0, marginTop: 18, minHeight: 50 }} />
      </Sheet>

      <Sheet visible={finishing} onClose={() => setFinishing(false)} title={t('mgr.v.finish')} sub={t('pm.v.finishB')}>
        <Input value={report} onChangeText={setReport} placeholder={t('mgr.v.reportPh')} multiline maxLength={3000} style={{ minHeight: 140, textAlignVertical: 'top' }} accessibilityLabel={t('mgr.v.report')} />
        {items.length - marked > 0 && <Meta style={{ marginTop: 8, fontSize: 13 }}>{t('pm.v.unmarked', { n: items.length - marked })}</Meta>}
        {inspections.filter(x => x.status !== 'Submitted').map(x => <Meta key={x.id} style={{ marginTop: 6, fontSize: 13, color: '#B45309' }}>{t('pm.ins.notSubmitted', { ref: x.ref })}</Meta>)}
        <Pressable onPress={() => setSendNow(v => !v)} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 14 }} accessibilityRole="checkbox" accessibilityState={{ checked: sendNow }}>
          <Check on={sendNow} onPress={() => setSendNow(v => !v)} label={t('pmx.v.sendNow')} />
          <View style={{ flex: 1 }}>
            <Txt w={700} style={{ fontSize: 14 }}>{t('pmx.v.sendNow')}</Txt>
            <Meta style={{ fontSize: 12.5 }}>{t(sendNow ? 'pmx.v.sendNowB' : 'pmx.v.draftB')}</Meta>
          </View>
        </Pressable>
        {gateOut && !here && <WhereRow where={where} retry={retry} out />}
        <Btn full icon={sendNow ? 'flag' : 'save-outline'} label={t(sendNow ? 'pm.v.sendFinish' : 'pmx.v.finishDraft')} disabled={busy || report.trim().length < 10 || (gateOut && !here)} onPress={() => void finish()} style={{ marginHorizontal: 0, marginTop: 14, minHeight: 50 }} />
      </Sheet>
    </View>
  );
}

/** one inspection on the visit: where, and how far it got */
function InspectionRow({ x, onPress, flat }: { x: Inspection; onPress: () => void; flat?: boolean }) {
  const { t, tx } = useT();
  const done = x.status === 'Submitted';
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => [flat ? s.insFlat : s.ins, pressed && { opacity: 0.85 }]}>
      <View style={[s.nextIc, { backgroundColor: done ? C.goodBg : C.accBg }]}><Icon name={done ? 'clipboard' : 'clipboard-outline'} size={19} color={done ? C.good : C.acc} /></View>
      <View style={{ flex: 1 }}>
        <Txt w={800} style={{ fontSize: 14.5 }} numberOfLines={1}>{x.ref} · {x.where}</Txt>
        <Meta style={{ marginTop: 2 }}>{done
          ? t('pm.ins.submitted', { f: x.counts.findings, w: x.counts.workOrders })
          : t('pm.ins.progress', { type: tx('ins.type', x.type), done: x.counts.rated, all: x.counts.total })}</Meta>
      </View>
      <Icon name="chevron-forward" size={18} color={C.ink3} />
    </Pressable>
  );
}

/** how far the phone is from the society, and what to do when check-in / check-out can't happen yet */
function WhereRow({ where, retry, out }: { where: Where; retry: () => void; out: boolean }) {
  const { t } = useT();
  // no reading after a while: offer to look again
  const [slow, setSlow] = useState(false);
  const finding = where.kind === 'finding';
  useEffect(() => {
    if (!finding) return;
    const id = setTimeout(() => setSlow(true), 15_000);
    return () => { clearTimeout(id); setSlow(false); };
  }, [finding]);
  if (where.kind === 'idle') return null;
  const tone = where.kind === 'fix' && where.near ? { fg: C.good, bg: C.goodBg } : where.kind === 'finding' ? { fg: C.ink2, bg: C.bg } : { fg: '#B45309', bg: C.warnBg };
  let icon: IconName = 'navigate-outline';
  let text: string;
  let act: { label: string; onPress: () => void } | null = null;
  switch (where.kind) {
    case 'noSite': icon = 'map-outline'; text = t('pm.geo.noSite'); break;
    case 'noModule': icon = 'download-outline'; text = t('pm.geo.noModule'); break;
    case 'denied':
      icon = 'lock-closed-outline'; text = t('pm.geo.denied');
      act = where.canAsk ? { label: t('pm.geo.allow'), onPress: retry } : { label: t('pm.geo.settings'), onPress: () => void Linking.openSettings() };
      break;
    case 'coarse': icon = 'locate-outline'; text = t('pm.geo.coarse'); act = { label: t('pm.geo.settings'), onPress: () => void Linking.openSettings() }; break;
    case 'servicesOff': icon = 'location-outline'; text = t('pm.geo.off'); act = { label: t('pm.geo.retry'), onPress: retry }; break;
    case 'finding': text = t('pm.geo.finding'); if (slow) act = { label: t('pm.geo.retry'), onPress: () => { setSlow(false); retry(); } }; break;
    case 'fix':
      icon = where.near ? 'checkmark-circle' : 'navigate-outline';
      text = where.rough ? t('pm.geo.rough', { acc: metres(where.fix.accuracy ?? 0) })
        : where.near ? t('pm.geo.near', { d: metres(where.distance) })
        : t(out ? 'pm.geo.farOut' : 'pm.geo.far', { d: metres(where.distance), r: where.radius });
      break;
  }
  return (
    <View style={[s.where, { backgroundColor: tone.bg }]} accessibilityLiveRegion="polite">
      <Icon name={icon} size={17} color={tone.fg} />
      <Txt w={600} style={{ flex: 1, fontSize: 13.5, lineHeight: 19, color: tone.fg }}>{text}</Txt>
      {act && (
        <Pressable onPress={act.onPress} hitSlop={8} accessibilityRole="button">
          <Txt w={800} style={{ fontSize: 13.5, color: C.acc }}>{act.label}</Txt>
        </Pressable>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  ins: { flexDirection: 'row', alignItems: 'center', gap: 12, marginHorizontal: 16, marginBottom: 10, backgroundColor: '#fff', borderRadius: 18, borderWidth: 1, borderColor: C.line, padding: 12 },
  insFlat: { flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 14, borderWidth: 1, borderColor: C.line, padding: 10 },
  next: { flexDirection: 'row', alignItems: 'center', gap: 12, marginHorizontal: 16, marginBottom: 12, backgroundColor: '#fff', borderRadius: 20, borderWidth: 1.5, borderColor: C.accBorder, padding: 14 },
  nextIc: { width: 42, height: 42, borderRadius: 13, backgroundColor: C.accBg, alignItems: 'center', justifyContent: 'center' },
  dayChip: { alignItems: 'center', minWidth: 64, paddingVertical: 8, paddingHorizontal: 12, borderRadius: 12, borderWidth: 1, borderColor: C.line, backgroundColor: '#fff' },
  dayChipSel: { backgroundColor: '#5B34D6', borderColor: '#5B34D6' },
  where: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 14, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 10 },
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
