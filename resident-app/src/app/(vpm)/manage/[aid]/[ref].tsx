import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Image, KeyboardAvoidingView, Linking, Pressable, ScrollView, StyleSheet, View, type ScrollViewInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useUI } from '@/components/Overlay';
import { ago, Avatar, CATEGORY_ICON, Option, PageTop, Panel, Sheet, slaLine, statusWord } from '@/components/vpm/Kit';
import { Chip } from '@/components/Sheets';
import { TatLadder } from '@/components/vpm/Tat';
import { VideoClip } from '@/components/VideoClip';
import { Btn, Card, EmptyState, Icon, Input, Meta, Pill, Row, Sect, Txt } from '@/components/ui';
import { useT, type Key } from '@/i18n';
import { API_URL, ApiError } from '@/lib/api';
import { confirm } from '@/lib/confirm';
import { uploadPhoto } from '@/lib/live';
import { clock, dayMonth, todayIst, weekdayOf } from '@/lib/manager';
import { ImagePicker } from '@/lib/native';
import {
  addInvoice, addNote, addSiteItem, decideEstimate, invoicesFor, messages, move, rupees, sendMessage, setEstimate, setInvoice, setPriority, siteBoard, ticket, tickets, vendorProgress, vendors, vpmMe, when,
  type Invoice, type Message, type SiteDay, type Ticket, type Vendor, type VendorRow,
} from '@/lib/vpm';
import { nextDays } from '@/store/dates';
import { Chips, Label } from '@/components/Chips';
import { C } from '@/theme';

const TIMES: [string, number, number][] = [['9:00 AM', 9, 0], ['11:00 AM', 11, 0], ['2:00 PM', 14, 0], ['4:00 PM', 16, 0], ['6:00 PM', 18, 0]];
const INV_TONE = { Pending: 'warn', Approved: 'acc', Paid: 'good', Rejected: 'bad' } as const;
const PRI_ORDER: Ticket['priority'][] = ['Emergency', 'High', 'Medium', 'Low'];
/** how long the office has to fix it, by priority, counted from when it was raised (as the server works it out) */
const SLA_H: Record<Ticket['priority'], number> = { Emergency: 4, High: 24, Medium: 72, Low: 168 };
const PRI_FG = { Emergency: C.bad, High: C.bad, Medium: '#9A6700', Low: C.ink2 } as const;
/** a vendor whose trade matches the job: "Plumbing" for a plumbing request, "Lifts" for a lift */
const matches = (v: Vendor, category: string) => { const a = v.category.toLowerCase(), b = category.toLowerCase(); return a.includes(b.slice(0, 5)) || b.includes(a.slice(0, 5)); };

/** One request, as the property manager works it: the next step, the vendor, the money, the resident. */
export default function VpmTicket() {
  // content ends above the phone's navigation bar (test report B10)
  const insets = useSafeAreaInsets();
  const { aid, ref } = useLocalSearchParams<{ aid: string; ref: string }>();
  const router = useRouter();
  const { t, tx } = useT();
  const { toast } = useUI();
  const [it, setIt] = useState<Ticket | null>(null);
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [vlist, setVlist] = useState<VendorRow[]>([]);
  const [vendorId, setVendorId] = useState('');
  const [access, setAccess] = useState('');
  // why another vendor takes over the job — required when it already has one
  const [why, setWhy] = useState('');
  const [note, setNote] = useState('');
  const [days] = useState(() => ['Today', ...nextDays(6)]);
  const [day, setDay] = useState(0);
  const [slot, setSlot] = useState(1);
  const [estimate, setEst] = useState('');
  // interior (inside the flat → the flat approves) or exterior (common area → the society approves), and the bill or quote
  const [scope, setScope] = useState<'unit' | 'common'>('unit');
  const [estFile, setEstFile] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [bill, setBill] = useState('');
  const [billNote, setBillNote] = useState('');
  const [invs, setInvs] = useState<Invoice[]>([]);
  const [msgs, setMsgs] = useState<Message[]>([]);
  const [msg, setMsg] = useState('');
  const [internal, setInternal] = useState('');
  // closing it without a vendor: resolved by the manager, or a duplicate of another open request
  const [closeMode, setCloseMode] = useState<null | 'resolve' | 'duplicate'>(null);
  const [closeNote, setCloseNote] = useState('');
  const [others, setOthers] = useState<Ticket[]>([]);
  const [dupOf, setDupOf] = useState('');
  // the sheets the buttons at the top open: send or change the vendor, mark it fixed, put it on a visit
  const [sheet, setSheet] = useState<null | 'vendor' | 'fix' | 'visit' | 'priority'>(null);
  const [newPri, setNewPri] = useState<Ticket['priority']>('Medium');
  const [priWhy, setPriWhy] = useState('');
  const [fixNote, setFixNote] = useState('');
  const [visitDays, setVisitDays] = useState<SiteDay[] | null>(null);
  const [society, setSociety] = useState('');
  const scroller = useRef<ScrollViewInstance>(null);
  const [msgY, setMsgY] = useState(0);

  const fail = useCallback((e: unknown) => toast(e instanceof ApiError ? e.message : t('live.failed'), 'alert-circle'), [toast, t]);
  const side = useCallback(() => {
    invoicesFor(aid, ref).then(setInvs).catch(() => {});
    messages(aid, ref).then(setMsgs).catch(() => {});
  }, [aid, ref]);
  useEffect(() => {
    ticket(aid, ref).then(x => { setIt(x); setEst(x.costEstimate ? String(x.costEstimate) : ''); setScope(x.category === 'Lifts' ? 'common' : x.scope); /* a lift is common area, even on a request filed before that rule (test report B14) */ setEstFile(x.estimateFile ?? null); }).catch(e => { if (e instanceof ApiError && e.status === 404) setMissing(true); else fail(e); });
    vendors(aid).then(setVlist).catch(() => {});
    vpmMe().then(m => setSociety(m.societies.find(x => x.id === aid)?.name ?? '')).catch(() => {});
    side();
  }, [aid, ref, fail, side]);

  /** another vendor than the one the job already has */
  const changingTo = (id: string) => !!it?.vendor && !!id && id !== vlist.find(v => v.name === it.vendor)?.id;
  /** send a vendor — picking it up first when nobody has; changing one puts the job on hold for a moment, then gives it to the new vendor */
  const sendVendor = () => act(async () => {
    if (it?.status === 'Submitted') await move(aid, ref, 'Acknowledged');
    if (it?.status === 'Assigned' || it?.status === 'In Progress') await move(aid, ref, 'On Hold', { note: t('pm.q.changingVendor') });
    const r = await move(aid, ref, 'Assigned', { vendorId, accessNote: access.trim() || undefined, ...(changingTo(vendorId) ? { reason: why.trim() } : {}) });
    setSheet(null);
    return r;
  }, t('mgr.assigned'));
  const openVisits = () => {
    setSheet('visit'); setVisitDays(null);
    const today = todayIst();
    siteBoard(aid, today, 28).then(b => setVisitDays(b.days.filter(d => d.status === 'Planned' && !d.checkedOutAt && d.date >= today))).catch(e => { fail(e); setVisitDays([]); });
  };
  const toVisit = async (d: SiteDay) => {
    if (busy || !it) return;
    setBusy(true);
    try {
      await addSiteItem(aid, { date: d.date, title: it.title, kind: 'Inspection', issueRef: ref, location: it.scope === 'common' ? it.location : it.unit ?? it.location });
      setSheet(null);
      toast(t('pm.q.onVisit', { day: `${t(('vpm.dy.' + weekdayOf(d.date)) as Key)} ${dayMonth(d.date)}` }), 'calendar');
    } catch (e) { fail(e); } finally { setBusy(false); }
  };

  /** run one action on the ticket and show what the server now holds */
  /** "Plumbing · 2 open jobs · ★ 4.3": enough to choose who goes */
  const vendorLine = (v: VendorRow) => [v.category, t('pmx.q.openJobsN', { n: v.openJobs ?? 0 }), v.rating ? `★ ${v.rating}` : ''].filter(Boolean).join(' · ');
  const act = async (work: () => Promise<Ticket>, done: string) => {
    if (busy) return;
    setBusy(true);
    try { setIt(await work()); setNote(''); toast(done, 'checkmark-circle'); } catch (e) { fail(e); } finally { setBusy(false); }
  };
  const n = note.trim() || undefined;

  /** Resolved without a vendor — moving through Acknowledged first when it hasn't been picked up yet. The note is on the resident's timeline. */
  const closeYourself = (resolution: string, done: string) => act(async () => {
    if (it?.status === 'Submitted') await move(aid, ref, 'Acknowledged');
    return move(aid, ref, 'Resolved', { note: resolution });
  }, done);
  const openDuplicate = () => {
    setCloseMode('duplicate'); setDupOf('');
    tickets(aid).then(l => setOthers(l.filter(x => x.ref !== ref && x.status !== 'Resolved' && x.status !== 'Closed'))).catch(fail);
  };

  const schedule = () => {
    const d = new Date();
    d.setDate(d.getDate() + day);
    d.setHours(TIMES[slot]![1], TIMES[slot]![2], 0, 0);
    if (d.getTime() < Date.now()) { toast(t('mgr.pastTime'), 'alert-circle'); return; }
    void act(() => vendorProgress(aid, ref, 'Scheduled', { scheduledAt: d.toISOString(), note: n }), t('mgr.scheduled'));
  };
  const saveEstimate = () => {
    if (!estimate) { toast(t('mgr.amountReq'), 'alert-circle'); return; }
    void act(() => setEstimate(aid, ref, Number(estimate), scope, estFile), t('mgr.estimateSaved'));
  };
  /** the bill or quotation: a photo of it, uploaded now and saved with the estimate */
  const attachBill = async () => {
    if (!ImagePicker) { toast(t('issue.photoUnavailable'), 'image'); return; }
    try {
      const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.7 });
      if (res.canceled) return;
      setUploading(true);
      // keep just /files/… — the app adds whichever server address it uses when it shows the photo
      setEstFile((await uploadPhoto(res.assets[0]!.uri)).replace(/^https?:\/\/[^/]+/, ''));
    } catch (e) { toast(e instanceof ApiError ? e.message : t('live.failed'), 'alert-circle'); }
    finally { setUploading(false); }
  };
  const recordBill = async () => {
    const amount = Number(bill);
    if (!amount) { toast(t('mgr.amountReq'), 'alert-circle'); return; }
    setBusy(true);
    try { await addInvoice(aid, ref, amount, billNote.trim()); setBill(''); setBillNote(''); side(); toast(t('mgr.billSaved'), 'receipt'); } catch (e) { fail(e); } finally { setBusy(false); }
  };
  const decideBill = async (id: string, status: 'Approved' | 'Paid' | 'Rejected') => {
    try { await setInvoice(aid, id, status); side(); setIt(await ticket(aid, ref)); } catch (e) { fail(e); }
  };
  const send = async () => {
    const v = msg.trim();
    if (!v) return;
    setMsg('');
    try { setMsgs(await sendMessage(aid, ref, v)); } catch (e) { setMsg(v); fail(e); }
  };
  const saveInternal = () => {
    const v = internal.trim();
    if (!v) return;
    setInternal('');
    void act(() => addNote(aid, ref, v), t('mgr.noteSaved'));
  };

  const header = <PageTop title={t('pm.q.title')} right={ref} onBack={() => (router.canGoBack() ? router.back() : router.navigate('/manage/requests'))} />;
  if (missing) return <View style={s.page}>{header}<EmptyState icon="ticket-outline" title={t('issue.nf.t')} /></View>;
  if (!it) return <View style={s.page}>{header}</View>;

  const closed = it.status === 'Resolved' || it.status === 'Closed';
  const vs = it.vendorState ?? 'Assigned';
  const withVendor = !!it.vendor && (it.status === 'Assigned' || it.status === 'In Progress');
  const vendorPhone = vlist.find(v => v.name === it.vendor)?.phone;
  const word = statusWord(it, false);
  const sla = slaLine(it, t);
  const best = [...vlist].sort((a, b) => Number(matches(b, it.category)) - Number(matches(a, it.category)));

  return (
    <KeyboardAvoidingView style={s.page} behavior="padding">
      {header}
      <ScrollView ref={scroller} contentContainerStyle={{ paddingBottom: 28 + insets.bottom }} keyboardShouldPersistTaps="handled">
        {/* what it is, where, and how it stands */}
        <View style={s.hero}>
          <View style={s.heroIc}><Icon name={CATEGORY_ICON[it.category] ?? 'construct-outline'} size={26} color={C.acc} /></View>
          <View style={{ flex: 1 }}>
            <Txt w={800} style={{ fontSize: 21, lineHeight: 27 }} accessibilityRole="header">{it.title}</Txt>
            <Meta style={{ fontSize: 13.5, marginTop: 4 }}>{[society, it.scope === 'common' ? `${t('pm.common')}${it.asset ? ' · ' + it.asset : ''}` : it.unit ?? it.location].filter(Boolean).join(' · ')}</Meta>
          </View>
        </View>
        <View style={s.tags}>
          <Txt w={800} style={{ fontSize: 14, color: word.fg }}>{t(word.key)}</Txt>
          {closed
            ? <Txt w={700} style={{ fontSize: 14, color: PRI_FG[it.priority] }}>{t('pm.q.priority', { p: tx('pri', it.priority) })}</Txt>
            : <Pressable onPress={() => { setNewPri(it.priority); setPriWhy(''); setSheet('priority'); }} hitSlop={6} accessibilityRole="button" accessibilityHint={t('pmx.pri.hint')}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                <Txt w={700} style={{ fontSize: 14, color: PRI_FG[it.priority] }}>{t('pm.q.priority', { p: tx('pri', it.priority) })}</Txt>
                <Icon name="create-outline" size={14} color={PRI_FG[it.priority]} />
              </Pressable>}
          <Pill tone="dim">{tx('cat', it.category)}</Pill>
        </View>
        {!!sla.text && (
          <View style={[s.tags, { marginTop: 4 }]}>
            {sla.alarm && <Icon name="alarm-outline" size={15} color={sla.fg} />}
            <Txt w={700} style={{ fontSize: 13.5, color: sla.fg }}>{sla.text}</Txt>
          </View>
        )}
        {!closed && <Meta style={{ fontSize: 12.5, marginHorizontal: 18, marginTop: 2 }}>{t('mgr.respondBy')}: {when(it.slaDueAt)}</Meta>}
        {/* the complaint TAT ladder: who answers for it while nobody has acted (an older server sends no `tat`) */}
        <TatLadder tat={it.tat} status={it.status} style={{ marginTop: 12 }} />
        {it.updates.some(u => u.text || u.photoUrl || u.videoUrl) && (
          <Panel style={{ marginTop: 12 }}>
            {it.updates.filter(u => u.text).map((u, i) => <Txt key={i} style={s.body}>“{u.text}”</Txt>)}
            {it.updates.filter(u => u.photoUrl).map((u, i) => <Image key={i} source={{ uri: u.photoUrl! }} style={s.photo} resizeMode="cover" />)}
            {it.updates.filter(u => u.videoUrl).map((u, i) => <VideoClip key={'v' + i} uri={u.videoUrl!} style={{ marginTop: 8 }} />)}
          </Panel>
        )}

        {/* who raised it (call or message them) and who is doing it */}
        <Panel style={{ marginTop: 12 }}>
          <View style={s.person}>
            <Avatar name={it.reporter ?? '?'} size={42} />
            <View style={{ flex: 1 }}>
              <Txt w={800} style={{ fontSize: 15.5 }}>{it.reporter ?? '—'}</Txt>
              <Meta style={{ fontSize: 13 }}>{[it.unit, t('pm.q.reported', { when: ago(it.createdAt, t) })].filter(Boolean).join(' · ')}</Meta>
            </View>
          </View>
          <View style={{ flexDirection: 'row', gap: 10, marginTop: 12 }}>
            {!!it.reporterPhone && <Btn variant="ghost" icon="call-outline" label={t('pm.q.call')} onPress={() => void Linking.openURL('tel:' + it.reporterPhone).catch(() => {})} style={{ flex: 1, minHeight: 44, borderColor: C.line }} textStyle={{ color: C.ink, fontSize: 14 }} />}
            <Btn variant="ghost" icon="chatbubble-outline" label={t('pm.q.message')} onPress={() => scroller.current?.scrollTo({ y: msgY, animated: true })} style={{ flex: 1, minHeight: 44, borderColor: C.line }} textStyle={{ color: C.ink, fontSize: 14 }} />
          </View>
          {!!it.vendor && (
            <View style={[s.person, s.personLine]}>
              <Avatar name={it.vendor} size={42} />
              <View style={{ flex: 1 }}>
                <Txt w={800} style={{ fontSize: 15.5 }}>{it.vendor}</Txt>
                <Meta style={{ fontSize: 13 }}>{[vlist.find(v => v.name === it.vendor)?.category, tx('vstate', vs), it.scheduledAt ? when(it.scheduledAt) : null].filter(Boolean).join(' · ')}</Meta>
              </View>
              {!!vendorPhone && (
                <Pressable onPress={() => Linking.openURL('tel:' + vendorPhone.replace(/\s/g, '')).catch(() => {})} hitSlop={8} accessibilityRole="button" accessibilityLabel={t('mgr.callVendor', { name: it.vendor })} style={s.roundCall}>
                  <Icon name="call-outline" size={19} color={C.acc} />
                </Pressable>
              )}
            </View>
          )}
          {!!it.accessNote && <Meta style={{ marginTop: 10, fontSize: 13 }}>{t('mgr.access')}: {it.accessNote}</Meta>}
          {it.rating !== null && <Meta style={{ marginTop: 6, fontSize: 13 }}>{t('mgr.rating')}: {it.rating} / 5</Meta>}
        </Panel>

        {/* the one step that moves it on, then the others */}
        {!closed && (
          <View style={{ marginHorizontal: 16, gap: 10 }}>
            {it.status === 'Submitted' && <Btn full icon="hand-right-outline" label={t('pm.q.start')} disabled={busy} onPress={() => act(() => move(aid, ref, 'Acknowledged'), t('mgr.acknowledged'))} style={s.primary} textStyle={s.primaryT} />}
            {it.status === 'Acknowledged' && <Btn full icon="construct-outline" label={t('pm.q.sendVendor')} disabled={busy} onPress={() => { setVendorId(''); setAccess(''); setWhy(''); setSheet('vendor'); }} style={s.primary} textStyle={s.primaryT} />}
            {(it.status === 'Assigned' || it.status === 'In Progress') && <Btn full icon="checkmark-circle-outline" label={t('pm.q.fixed')} disabled={busy} onPress={() => { setFixNote(''); setSheet('fix'); }} style={s.primary} textStyle={s.primaryT} />}
            {it.status === 'On Hold' && <Btn full icon="play-outline" label={t('mgr.resume')} disabled={busy} onPress={() => act(() => move(aid, ref, it.vendor ? 'Assigned' : 'In Progress', { note: t('mgr.resumedNote') }), t('mgr.saved'))} style={s.primary} textStyle={s.primaryT} />}
            {it.status === 'Submitted' && <Btn full variant="ghost" icon="construct-outline" label={t('pm.q.sendVendor')} disabled={busy} onPress={() => { setVendorId(''); setAccess(''); setWhy(''); setSheet('vendor'); }} style={s.second} textStyle={s.secondT} />}
            {(it.status === 'Assigned' || it.status === 'In Progress') && <Btn full variant="ghost" icon="swap-horizontal" label={t('pm.q.changeVendor')} disabled={busy} onPress={() => { setVendorId(''); setAccess(it.accessNote ?? ''); setWhy(''); setSheet('vendor'); }} style={s.second} textStyle={s.secondT} />}
            <Btn full variant="ghost" icon="calendar-outline" label={t('pm.q.addVisit')} disabled={busy} onPress={openVisits} style={s.second} textStyle={s.secondT} />
          </View>
        )}

        {/* fixed: close it now rather than wait, or reopen it if the fix didn't hold */}
        {it.status === 'Resolved' && (
          <View style={{ marginHorizontal: 16, gap: 10 }}>
            <Btn full variant="ghost" icon="lock-closed-outline" label={t('pmx.q.close')} disabled={busy}
              onPress={() => confirm(t('pmx.q.closeT'), t('pmx.q.closeB'), t('pmx.q.close'), t('common.cancel'), () => act(() => move(aid, ref, 'Closed', { note: t('pmx.q.closeNote') }), t('pmx.q.closed')), { tone: 'primary', icon: 'lock-closed-outline' })}
              style={s.second} textStyle={s.secondT} />
            <Btn full variant="ghost" icon="refresh-outline" label={t('pmx.q.reopen')} disabled={busy}
              onPress={() => confirm(t('pmx.q.reopenT'), t('pmx.q.reopenB'), t('pmx.q.reopen'), t('common.cancel'), () => act(() => move(aid, ref, 'Acknowledged', { note: t('pmx.q.reopenNote') }), t('pmx.q.reopened')), { tone: 'primary', icon: 'refresh-outline' })}
              style={s.second} textStyle={s.secondT} />
          </View>
        )}

        {!closed && (
          <>
            <Sect title={t('mgr.next')} />
            <Card>
              {it.approval === 'pending' && (
                <View style={s.banner}>
                  <Icon name="hourglass-outline" size={16} color={C.warn} />
                  <Txt w={600} style={s.bannerText}>{t('mgr.approvalNeeded', { amount: rupees(it.costEstimate ?? 0) })}</Txt>
                </View>
              )}
              {it.approval === 'pending' && (
                <View style={{ flexDirection: 'row', gap: 8, marginBottom: 10 }}>
                  <Btn icon="checkmark" label={t('mgr.approve')} disabled={busy} onPress={() => act(() => decideEstimate(aid, ref, 'approved'), t('mgr.approved'))} style={{ flex: 1 }} />
                  <Btn variant="ghost" label={t('mgr.reject')} disabled={busy} onPress={() => act(() => decideEstimate(aid, ref, 'rejected'), t('mgr.rejected'))} style={{ flex: 1 }} />
                </View>
              )}


              {withVendor && (
                <>
                  {vs === 'Accepted' && (
                    <>
                      <Txt w={700} style={s.label}>{t('mgr.pickDay')}</Txt>
                      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                        {days.map((d, i) => <Chip key={d} label={i === 0 ? t('mgr.today') : d} on={day === i} onPress={() => setDay(i)} />)}
                      </ScrollView>
                      <Txt w={700} style={s.label}>{t('mgr.pickTime')}</Txt>
                      <View style={s.chips}>{TIMES.map(([l], i) => <Chip key={l} label={l} on={slot === i} onPress={() => setSlot(i)} />)}</View>
                    </>
                  )}
                  <Input value={note} onChangeText={setNote} placeholder={t(vs === 'Visited' ? 'mgr.notePhDone' : 'mgr.notePh')} maxLength={500} multiline style={{ marginTop: 10, minHeight: 52, textAlignVertical: 'top' }} />
                  {vs === 'Assigned' && <Btn full icon="checkmark" label={t('mgr.vendorConfirmed')} disabled={busy} onPress={() => act(() => vendorProgress(aid, ref, 'Accepted', { note: n }), t('mgr.saved'))} style={{ marginTop: 10 }} />}
                  {vs === 'Accepted' && <Btn full icon="calendar-outline" label={t('mgr.schedule')} disabled={busy || it.approval === 'pending'} onPress={schedule} style={{ marginTop: 10 }} />}
                  {vs === 'Scheduled' && <Btn full icon="walk-outline" label={t('mgr.visited')} disabled={busy} onPress={() => act(() => vendorProgress(aid, ref, 'Visited', { note: n }), t('mgr.saved'))} style={{ marginTop: 10 }} />}
                  {vs === 'Visited' && <Btn full icon="checkmark-done" label={t('mgr.complete')} disabled={busy} onPress={() => act(() => vendorProgress(aid, ref, 'Completed', { note: n }), t('mgr.completed'))} style={{ marginTop: 10 }} />}
                </>
              )}

              {it.status !== 'On Hold' && it.status !== 'Submitted' && <Btn full variant="ghost" icon="pause-outline" label={t('mgr.hold')} disabled={busy} onPress={() => act(() => move(aid, ref, 'On Hold', { note: n ?? t('mgr.holdNote') }), t('mgr.saved'))} style={{ marginTop: 8 }} />}

              {/* closing it without a vendor (N-06): sorted on the spot, or the same as another request */}
              <View style={s.closeBox}>
                <Txt w={700} style={s.label0}>{t('mgr.closeSelf')}</Txt>
                {!closeMode && (
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <Btn variant="soft" icon="checkmark-done-outline" label={t('mgr.resolveSelf')} disabled={busy} onPress={() => { setCloseMode('resolve'); setCloseNote(''); }} style={{ flex: 1 }} />
                    <Btn variant="soft" icon="copy-outline" label={t('mgr.dup')} disabled={busy} onPress={openDuplicate} style={{ flex: 1 }} />
                  </View>
                )}
                {closeMode === 'resolve' && (
                  <>
                    <Input value={closeNote} onChangeText={setCloseNote} placeholder={t('mgr.resolveNotePh')} maxLength={500} multiline style={{ minHeight: 60, textAlignVertical: 'top' }} />
                    <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
                      <Btn icon="checkmark-done" label={t('mgr.resolveBtn')} disabled={busy || closeNote.trim().length < 3} onPress={() => { void closeYourself(closeNote.trim(), t('mgr.resolvedSelf')); setCloseMode(null); }} style={{ flex: 1 }} />
                      <Btn variant="ghost" label={t('common.cancel')} onPress={() => setCloseMode(null)} style={{ flex: 1 }} />
                    </View>
                  </>
                )}
                {closeMode === 'duplicate' && (
                  <>
                    <Meta style={{ marginBottom: 6 }}>{t('mgr.dupOf')}</Meta>
                    {!others.length && <Meta>{t('mgr.dupNone')}</Meta>}
                    <View style={s.chips}>{others.slice(0, 12).map(o => <Chip key={o.ref} label={`${o.ref} · ${o.title}`} on={dupOf === o.ref} onPress={() => setDupOf(o.ref)} />)}</View>
                    <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
                      <Btn icon="copy" label={t('mgr.dupBtn')} disabled={busy || !dupOf} onPress={() => { void closeYourself(t('mgr.dupNote', { ref: dupOf }), t('mgr.dupDone')); setCloseMode(null); }} style={{ flex: 1 }} />
                      <Btn variant="ghost" label={t('common.cancel')} onPress={() => setCloseMode(null)} style={{ flex: 1 }} />
                    </View>
                  </>
                )}
              </View>
            </Card>
          </>
        )}

        <Sect title={t('mgr.money')} />
        <Card>
          <Txt w={700} style={s.label0}>{t('mgr.workType')}</Txt>
          <Row style={{ gap: 8, marginBottom: 12 }}>
            {(['unit', 'common'] as const).map(k => (
              <Pressable key={k} onPress={() => !closed && setScope(k)} disabled={closed} accessibilityRole="radio" accessibilityState={{ selected: scope === k }}
                style={[s.scope, scope === k && s.scopeOn]}>
                <Icon name={k === 'unit' ? 'home' : 'business'} size={16} color={scope === k ? '#fff' : C.acc} />
                <View style={{ flex: 1 }}>
                  <Txt w={700} style={{ fontSize: 13, color: scope === k ? '#fff' : C.ink }}>{t(k === 'unit' ? 'mgr.interior' : 'mgr.exterior')}</Txt>
                  <Txt style={{ fontSize: 11, color: scope === k ? 'rgba(255,255,255,.85)' : C.ink3 }}>{t(k === 'unit' ? 'mgr.interiorB' : 'mgr.exteriorB')}</Txt>
                </View>
              </Pressable>
            ))}
          </Row>
          <Txt w={700} style={s.label0}>{t('mgr.estimate')}</Txt>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Input value={estimate} onChangeText={v => setEst(v.replace(/[^\d]/g, ''))} placeholder="0" keyboardType="number-pad" maxLength={9} style={{ flex: 1 }} editable={!closed} />
            {!closed && <Btn variant="ghost" label={t('mgr.save')} disabled={busy} onPress={saveEstimate} />}
          </View>
          <Txt w={700} style={[s.label0, { marginTop: 12 }]}>{t('mgr.billQuote')}</Txt>
          {estFile ? (
            <View style={s.billRow}>
              <Pressable onPress={() => void Linking.openURL(API_URL + estFile)} accessibilityRole="imagebutton" accessibilityLabel={t('mgr.billView')}>
                <Image source={{ uri: API_URL + estFile }} style={s.billImg} />
              </Pressable>
              <View style={{ flex: 1, gap: 6 }}>
                <Meta>{t('mgr.billAttached')}</Meta>
                {!closed && (
                  <Row style={{ gap: 8 }}>
                    <Btn variant="ghost" label={t('mgr.billReplace')} disabled={busy || uploading} onPress={attachBill} />
                    <Btn variant="ghost" label={t('mgr.billRemove')} disabled={busy || uploading} onPress={() => setEstFile(null)} />
                  </Row>
                )}
              </View>
            </View>
          ) : !closed && (
            <Btn variant="ghost" icon="camera-outline" label={uploading ? t('mgr.billUploading') : t('mgr.billAttach')} disabled={busy || uploading} onPress={attachBill} />
          )}
          <Meta style={{ marginTop: 8 }}>{t(scope === 'unit' ? 'mgr.approverFlat' : 'mgr.approverSociety')}</Meta>
          {it.ownerApproval === 'pending' && <Meta style={{ color: C.warn, marginTop: 4 }}>{t('mgr.waitFlat')}</Meta>}
          {it.ownerApproval === 'approved' && <Meta style={{ color: C.good, marginTop: 4 }}>{t('mgr.flatApproved')}</Meta>}
          {it.ownerApproval === 'rejected' && <Meta style={{ color: C.bad, marginTop: 4 }}>{t('mgr.flatRejected')}</Meta>}
          {it.approval === 'pending' && <Meta style={{ color: C.warn, marginTop: 4 }}>{t('mgr.waitSociety')}</Meta>}
          {it.approval === 'approved' && <Meta style={{ color: C.good, marginTop: 4 }}>{t('mgr.estApproved')}</Meta>}
          {it.approval === 'rejected' && <Meta style={{ color: C.bad, marginTop: 4 }}>{t('mgr.estRejected')}</Meta>}
          {it.costActual !== null && <Meta style={{ marginTop: 4 }}>{t('mgr.actual', { amount: rupees(it.costActual) })}</Meta>}

          {invs.map(inv => (
            <View key={inv.id} style={s.inv}>
              <View style={{ flex: 1 }}>
                <Txt w={700} style={{ fontSize: 14 }}>{rupees(inv.amount)}</Txt>
                {!!inv.note && <Meta>{inv.note}</Meta>}
              </View>
              <Pill tone={INV_TONE[inv.status]}>{tx('inv', inv.status)}</Pill>
              {inv.status === 'Pending' && <Btn variant="ghost" label={t('mgr.approve')} onPress={() => decideBill(inv.id, 'Approved')} />}
              {inv.status === 'Approved' && <Btn variant="ghost" label={t('mgr.markPaid')} onPress={() => decideBill(inv.id, 'Paid')} />}
            </View>
          ))}
          {!!it.vendor && (
            <>
              <Txt w={700} style={s.label}>{t('mgr.bill')}</Txt>
              <Input value={bill} onChangeText={v => setBill(v.replace(/[^\d]/g, ''))} placeholder={t('mgr.billPh')} keyboardType="number-pad" maxLength={9} />
              <Input value={billNote} onChangeText={setBillNote} placeholder={t('mgr.billNotePh')} maxLength={200} style={{ marginTop: 8 }} />
              <Btn full variant="ghost" icon="receipt-outline" label={t('mgr.recordBill')} disabled={busy} onPress={recordBill} style={{ marginTop: 8 }} />
            </>
          )}
        </Card>

        <View onLayout={e => setMsgY(e.nativeEvent.layout.y)}><Sect title={t('mgr.resident')} /></View>
        <Card>
          {!msgs.length && <Meta>{t('mgr.noMsgs')}</Meta>}
          {msgs.map(m => (
            <View key={m.id} style={[s.msg, m.from === 'staff' ? s.mine : s.theirs]}>
              {m.from !== 'staff' && <Txt w={700} style={{ fontSize: 12, color: C.acc }}>{m.by ?? it.reporter ?? ''}</Txt>}
              <Txt style={{ fontSize: 13, lineHeight: 19, color: m.from === 'staff' ? '#fff' : C.ink }}>{m.text}</Txt>
            </View>
          ))}
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
            <Input value={msg} onChangeText={setMsg} placeholder={t('mgr.msgPh')} maxLength={1000} style={{ flex: 1 }} onSubmitEditing={send} />
            <Pressable onPress={send} accessibilityLabel={t('ai.send')} style={[s.send, !msg.trim() && { opacity: 0.45 }]}><Icon name="send" size={17} color="#fff" /></Pressable>
          </View>
        </Card>

        <Sect title={t('mgr.history')} />
        <Card>
          {it.timeline.map((e, i) => (
            <View key={i} style={s.tl}>
              <Txt w={700} style={{ fontSize: 12.5 }}>{tx('status', e.status)} <Txt style={{ fontSize: 12, color: C.ink3 }}>· {when(e.at)}</Txt></Txt>
              {!!e.note && <Txt style={{ fontSize: 12.5, color: C.ink2 }}>{e.note}</Txt>}
            </View>
          ))}
          {it.internalNotes.map((x, i) => (
            <View key={'n' + i} style={[s.tl, s.internal]}>
              <Txt w={700} style={{ fontSize: 12, color: C.warn }}>{t('mgr.internal')} · {x.by ?? ''} · {when(x.at)}</Txt>
              <Txt style={{ fontSize: 12.5, color: C.ink2 }}>{x.text}</Txt>
            </View>
          ))}
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
            <Input value={internal} onChangeText={setInternal} placeholder={t('mgr.internalPh')} maxLength={1000} style={{ flex: 1 }} />
            <Btn variant="ghost" label={t('mgr.save')} onPress={saveInternal} />
          </View>
        </Card>
      </ScrollView>

      <Sheet visible={sheet === 'vendor'} onClose={() => setSheet(null)} title={t(it.vendor ? 'pm.q.changeVendor' : 'pm.q.sendVendor')} sub={it.title}>
        {!!it.vendor && <Meta style={{ marginTop: 4, fontSize: 13.5 }}>{t('pm.q.nowWith', { name: it.vendor })}</Meta>}
        <Txt w={800} style={s.sheetLabel}>{t('pm.q.whoGoes')}</Txt>
        {!vlist.length && <Meta>{t('pm.q.noVendors')}</Meta>}
        {/* changing the vendor: the one already on the job isn't a choice */}
        {best.filter(v => !(withVendor && v.name === it.vendor)).map(v => (
          <Option key={v.id} on={vendorId === v.id} title={v.name} sub={vendorLine(v)} badge={matches(v, it.category) ? t('pm.q.best') : undefined} onPress={() => setVendorId(v.id)} />
        ))}
        {changingTo(vendorId) && <>
          <Txt w={800} style={s.sheetLabel}>{t('pm.q.why')}</Txt>
          <Input value={why} onChangeText={setWhy} placeholder={t('pm.q.whyPh')} maxLength={300} multiline style={{ minHeight: 70, textAlignVertical: 'top' }} accessibilityLabel={t('pm.q.why')} />
          <Meta style={{ marginTop: 6, fontSize: 12.5 }}>{t('pm.q.whySeen')}</Meta>
        </>}
        <Txt w={800} style={s.sheetLabel}>{t('mgr.access')}</Txt>
        <Input value={access} onChangeText={setAccess} placeholder={t('mgr.accessPh')} maxLength={300} />
        <Btn full icon="construct-outline" label={vendorId ? t('pm.q.sendName', { name: vlist.find(v => v.id === vendorId)?.name ?? '' }) : t('pm.q.pickFirst')} disabled={busy || !vendorId || (changingTo(vendorId) && why.trim().length < 5)}
          onPress={() => void sendVendor()} style={{ marginHorizontal: 0, marginTop: 16, minHeight: 50 }} />
      </Sheet>

      <Sheet visible={sheet === 'priority'} onClose={() => setSheet(null)} title={t('pmx.pri.title')} sub={it.title}>
        <Label>{t('pmx.pri.label')}</Label>
        <Chips items={PRI_ORDER.map(p => [p, tx('pri', p)] as const)} value={newPri} onChange={setNewPri} />
        <Meta style={{ marginTop: 8, fontSize: 13 }}>
          {t('pmx.pri.deadline', { h: SLA_H[newPri] >= 48 ? t('pmx.pri.days', { n: SLA_H[newPri] / 24 }) : t('pmx.pri.hours', { n: SLA_H[newPri] }) })}
        </Meta>
        <Label>{t('pmx.pri.why')}</Label>
        <Input value={priWhy} onChangeText={setPriWhy} placeholder={t('pmx.pri.whyPh')} maxLength={200} accessibilityLabel={t('pmx.pri.why')} />
        <Meta style={{ marginTop: 6, fontSize: 12.5 }}>{t('pmx.pri.seen')}</Meta>
        <Btn full icon="flag-outline" label={t('pmx.pri.save')} disabled={busy || newPri === it.priority}
          onPress={() => { setSheet(null); void act(() => setPriority(aid, ref, newPri, priWhy.trim() || undefined), t('pmx.pri.done', { p: tx('pri', newPri) })); }}
          style={{ marginHorizontal: 0, marginTop: 16, minHeight: 50 }} />
      </Sheet>

      <Sheet visible={sheet === 'fix'} onClose={() => setSheet(null)} title={t('pm.q.fixed')} sub={it.title}>
        <Txt w={800} style={s.sheetLabel}>{t('pm.q.whatDone')}</Txt>
        <Input value={fixNote} onChangeText={setFixNote} placeholder={t('mgr.resolveNotePh')} maxLength={500} multiline style={{ minHeight: 90, textAlignVertical: 'top' }} />
        <Meta style={{ marginTop: 8, fontSize: 13 }}>{t('pm.q.fixB')}</Meta>
        <Btn full icon="checkmark-done" label={t('pm.q.fixed')} disabled={busy || fixNote.trim().length < 3}
          onPress={() => { void closeYourself(fixNote.trim(), t('mgr.resolvedSelf')); setSheet(null); }} style={{ marginHorizontal: 0, marginTop: 16, minHeight: 50 }} />
      </Sheet>

      <Sheet visible={sheet === 'visit'} onClose={() => setSheet(null)} title={t('pm.q.addVisit')} sub={t('pm.q.addVisitB')}>
        {visitDays === null && <Meta>{t('pm.loading')}</Meta>}
        {visitDays?.length === 0 && <>
          <Meta style={{ fontSize: 13.5 }}>{t('pm.q.noVisits')}</Meta>
          <Btn full variant="ghost" icon="calendar-outline" label={t('pm.v.planner')} onPress={() => { setSheet(null); router.push({ pathname: '/manage/[aid]/visits', params: { aid } }); }} style={{ marginHorizontal: 0, marginTop: 12 }} />
        </>}
        {(visitDays ?? []).map(d => (
          <Option key={d.date} on={false} title={`${t(('vpm.day.' + weekdayOf(d.date)) as Key)} ${dayMonth(d.date)}`} sub={`${clock(d.start)} – ${clock(d.end)} · ${t('pm.items', { n: d.items.length })}`} onPress={() => void toVisit(d)} />
        ))}
      </Sheet>
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  hero: { flexDirection: 'row', gap: 14, alignItems: 'flex-start', marginHorizontal: 18, marginTop: 4 },
  heroIc: { width: 54, height: 54, borderRadius: 16, backgroundColor: C.accBg, borderWidth: 1, borderColor: C.accBorder, alignItems: 'center', justifyContent: 'center' },
  tags: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginHorizontal: 18, marginTop: 12 },
  person: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  personLine: { marginTop: 14, paddingTop: 14, borderTopWidth: 1, borderTopColor: C.line },
  roundCall: { width: 40, height: 40, borderRadius: 20, backgroundColor: C.accBg, alignItems: 'center', justifyContent: 'center' },
  primary: { marginHorizontal: 0, marginVertical: 0, minHeight: 52, borderRadius: 16, backgroundColor: '#5B34D6', borderColor: '#5B34D6' },
  primaryT: { fontSize: 15.5 },
  second: { marginHorizontal: 0, marginVertical: 0, minHeight: 50, borderRadius: 16, borderColor: C.line },
  secondT: { fontSize: 15, color: C.ink },
  sheetLabel: { fontSize: 14.5, marginTop: 12, marginBottom: 8 },
  closeBox: { marginTop: 14, paddingTop: 12, borderTopWidth: 1, borderTopColor: C.line },
  page: { flex: 1, backgroundColor: C.bg },
  hdr: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, paddingBottom: 10, backgroundColor: '#fff', borderBottomWidth: 1, borderBottomColor: C.line },
  body: { fontSize: 13.5, color: C.ink2, lineHeight: 20, marginTop: 6 },
  photo: { width: '100%', height: 170, borderRadius: 12, marginTop: 8, backgroundColor: C.dimBg },
  facts: { marginTop: 10, gap: 8 },
  fact: { flexDirection: 'row', gap: 8 },
  banner: { flexDirection: 'row', gap: 8, alignItems: 'center', backgroundColor: '#FEF7E6', borderRadius: 10, padding: 10, marginBottom: 10 },
  bannerText: { flex: 1, fontSize: 12.5, color: C.warn },
  label: { fontSize: 13, marginTop: 10, marginBottom: 6 },
  label0: { fontSize: 13, marginBottom: 6 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  inv: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8, borderTopWidth: 1, borderTopColor: C.line, marginTop: 8 },
  msg: { maxWidth: '86%', paddingVertical: 8, paddingHorizontal: 12, borderRadius: 14, marginTop: 6 },
  mine: { alignSelf: 'flex-end', backgroundColor: C.acc, borderBottomRightRadius: 5 },
  theirs: { alignSelf: 'flex-start', backgroundColor: C.dimBg, borderBottomLeftRadius: 5 },
  send: { width: 44, height: 44, borderRadius: 22, backgroundColor: C.acc, alignItems: 'center', justifyContent: 'center' },
  tl: { paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: C.line },
  internal: { backgroundColor: '#FFFBEF', paddingHorizontal: 8, borderRadius: 8 },
  scope: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1.5, borderColor: C.accBorder, borderRadius: 12, padding: 10, backgroundColor: '#fff' },
  scopeOn: { backgroundColor: C.acc, borderColor: C.acc },
  billRow: { flexDirection: 'row', gap: 12, alignItems: 'center' },
  billImg: { width: 72, height: 72, borderRadius: 10, backgroundColor: C.dimBg },
});
