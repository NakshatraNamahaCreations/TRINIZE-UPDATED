import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Chips, Label } from '@/components/Chips';
import { useUI } from '@/components/Overlay';
import { NavRow } from '@/components/Settings';
import { Avatar, Check, Head, PageTop, Panel, Sheet } from '@/components/vpm/Kit';
import { Btn, Icon, Input, Meta, Txt } from '@/components/ui';
import { LANGS, useT } from '@/i18n';
import { ApiError } from '@/lib/api';
import { confirm } from '@/lib/confirm';
import { showPhone } from '@/lib/phone';
import { addMyNote, alerts, myRatings, notes, removeNote, setNote, vpmMe, when, type MyRatings, type Note, type RatingSum, type Society } from '@/lib/vpm';
import { useAuth } from '@/store/auth';
import { C } from '@/theme';

type Task = Note & { aid: string; society: string };
const stars = (n: number) => '★★★★★'.slice(0, Math.round(n)) + '☆☆☆☆☆'.slice(0, 5 - Math.round(n));
/** "4.3 ★ (12)", or a dash when nobody has rated yet */
const short = (r: RatingSum) => (r.count ? `${r.avg} ★ (${r.count})` : '—');
const GOLD = '#E3A008';

/** The property manager's own page: who is signed in, their tasks, their week and ratings, their societies, language, sign out. */
export default function VpmProfile() {
  const router = useRouter();
  const { t, lang, setLang } = useT();
  const { toast } = useUI();
  const { phone, signOut } = useAuth();
  const [me, setMe] = useState<{ name: string; phone?: string | null } | null>(null);
  const [societies, setSocieties] = useState<Society[]>([]);
  const [week, setWeek] = useState<{ hours: number; visits: number } | null>(null);
  const [band, setBand] = useState<{ min: number; max: number } | null>(null);
  const [unread, setUnread] = useState(0);
  const [ratings, setRatings] = useState<MyRatings | null>(null);
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [showDone, setShowDone] = useState(false);
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState('');
  const [taskSoc, setTaskSoc] = useState<string | null>(null);
  const fail = useCallback((e: unknown) => toast(e instanceof ApiError ? e.message : t('live.failed'), 'alert-circle'), [toast, t]);

  const load = useCallback(async () => {
    try {
      const m = await vpmMe();
      setMe(m.user); setSocieties(m.societies); setWeek(m.week ?? null); setBand(m.band ?? null);
      const lists = await Promise.all(m.societies.map(so => notes(so.id).then(l => l.map(n => ({ ...n, aid: so.id, society: so.short }))).catch(() => [] as Task[])));
      setTasks(lists.flat().sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)));
      alerts().then(a => setUnread(a.filter(x => !x.read).length)).catch(() => {});
      // ratings load on their own: a server without them yet leaves the section out, not the page
      myRatings().then(setRatings).catch(() => setRatings(null));
    } catch (e) { fail(e); }
  }, [fail]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  const toggle = async (n: Task) => {
    setTasks(l => l?.map(x => (x.id === n.id ? { ...x, done: !n.done } : x)) ?? l);
    try { await setNote(n.aid, n.id, !n.done); } catch (e) { setTasks(l => l?.map(x => (x.id === n.id ? { ...x, done: n.done } : x)) ?? l); fail(e); }
  };
  const drop = async (n: Task) => {
    setTasks(l => l?.filter(x => x.id !== n.id) ?? l);
    try { await removeNote(n.aid, n.id); } catch (e) { fail(e); void load(); }
  };
  const add = async () => {
    const aid = taskSoc ?? (societies.length === 1 ? societies[0]!.id : null);
    if (!text.trim() || !aid) { toast(t(aid ? 'pm.p.taskReq' : 'pm.log.needSoc'), 'alert-circle'); return; }
    try {
      const n = await addMyNote(aid, text.trim());
      setTasks(l => [{ ...n, aid, society: societies.find(so => so.id === aid)?.short ?? '' }, ...(l ?? [])]);
      setText(''); setAdding(false);
    } catch (e) { fail(e); }
  };
  const askSignOut = () => confirm(t('signout.title'), t('mgr.signoutB'), t('profile.signout'), t('common.cancel'), signOut, { icon: 'log-out-outline' });
  const shownPhone = me?.phone || phone;
  const open = (tasks ?? []).filter(n => !n.done), done = (tasks ?? []).filter(n => n.done);

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <PageTop title={t('mgr.p.title')} onBack={() => (router.canGoBack() ? router.back() : router.navigate('/manage'))} />
      <ScrollView contentContainerStyle={{ paddingBottom: 30 }}>
        <Panel style={s.who}>
          <Avatar name={me?.name ?? ''} size={64} />
          <View style={{ flex: 1 }}>
            <Txt w={800} style={{ fontSize: 19 }}>{me?.name ?? ' '}</Txt>
            <Meta style={{ fontSize: 13.5, marginTop: 2 }}>{t('pm.p.role', { n: societies.length })}</Meta>
            <Meta style={{ fontSize: 13.5 }}>{[...new Set(societies.map(so => so.city))].join(', ')}{shownPhone ? ` · ${showPhone(shownPhone)}` : ''}</Meta>
          </View>
        </Panel>

        <Head title={t('pm.p.tasks')} right={'+ ' + t('pm.v.add')} onRight={() => { setAdding(true); setText(''); setTaskSoc(null); }} />
        {tasks !== null && !open.length && <Panel><Meta style={{ fontSize: 13.5 }}>{t('pm.p.noTasks')}</Meta></Panel>}
        {open.map(n => (
          <Panel key={n.id} style={s.task}>
            <Check on={false} onPress={() => void toggle(n)} label={n.text} />
            <View style={{ flex: 1 }}>
              <Txt w={700} style={{ fontSize: 14.5, lineHeight: 20 }}>{n.text}</Txt>
              <Meta style={{ marginTop: 2 }}>{n.society}</Meta>
            </View>
          </Panel>
        ))}
        {done.length > 0 && (
          <Pressable onPress={() => setShowDone(v => !v)} accessibilityRole="button" accessibilityState={{ expanded: showDone }} style={s.doneToggle}>
            <Icon name={showDone ? 'chevron-up' : 'chevron-down'} size={16} color={C.ink2} />
            <Txt w={700} style={{ fontSize: 13.5, color: C.ink2 }}>{done.length === 1 ? t('pm.p.doneOne') : t('pm.p.doneN', { n: done.length })}</Txt>
          </Pressable>
        )}
        {showDone && done.map(n => (
          <Panel key={n.id} style={[s.task, { opacity: 0.75 }]}>
            <Check on onPress={() => void toggle(n)} label={n.text} />
            <View style={{ flex: 1 }}>
              <Txt style={{ fontSize: 14, textDecorationLine: 'line-through', color: C.ink2 }}>{n.text}</Txt>
              <Meta style={{ marginTop: 2 }}>{n.society}</Meta>
            </View>
            <Pressable onPress={() => void drop(n)} hitSlop={10} accessibilityRole="button" accessibilityLabel={t('pm.p.deleteTask')}><Icon name="trash-outline" size={18} color={C.ink3} /></Pressable>
          </Panel>
        ))}

        {week && band && <>
          <Head title={t('mgr.p.week')} />
          <Panel>
            <Txt w={700} style={{ fontSize: 14.5 }}>{t('mgr.weekHours', { h: week.hours, min: band.min, max: band.max })}</Txt>
            <Meta style={{ marginTop: 2 }}>{week.visits === 1 ? t('mgr.weekVisits.one') : t('mgr.weekVisits', { n: week.visits })}</Meta>
          </Panel>
        </>}

        {ratings && <>
          <Head title={t('mgr.r.title')} />
          <Panel>
            {!ratings.mine.count ? <Meta>{t('mgr.r.none')}</Meta> : <>
              <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
                <Txt w={800} style={{ fontSize: 30 }}>{ratings.mine.avg}</Txt>
                <Meta>/ 5</Meta>
                <Txt style={{ color: GOLD, fontSize: 17 }}>{stars(ratings.mine.avg ?? 0)}</Txt>
              </View>
              <Meta style={{ marginBottom: 8 }}>{ratings.mine.count === 1 ? t('mgr.r.from.one') : t('mgr.r.from', { n: ratings.mine.count })}</Meta>
              {ratings.mine.dist.map(d => (
                <View key={d.star} style={s.barRow}>
                  <Txt style={{ width: 34, fontSize: 12, color: C.ink2 }}>{d.star} ★</Txt>
                  <View style={s.track}><View style={[s.fill, { width: `${(d.n / ratings.mine.count) * 100}%`, backgroundColor: d.star >= 4 ? C.good : d.star === 3 ? GOLD : C.bad }]} /></View>
                  <Txt w={700} style={{ width: 28, textAlign: 'right', fontSize: 12 }}>{d.n}</Txt>
                </View>
              ))}
            </>}
            <Meta style={{ marginTop: 10, fontSize: 11 }}>{t('mgr.r.how')}</Meta>
          </Panel>
          <Panel style={{ paddingVertical: 4 }}>
            <View style={[s.socRow, { paddingVertical: 6 }]}>
              <View style={{ flex: 1 }} />
              <Meta style={s.col}>{t('mgr.r.everyone')}</Meta>
              <Meta style={s.col}>{t('mgr.r.you')}</Meta>
            </View>
            {ratings.societies.map((so, i) => (
              <Pressable key={so.id} accessibilityRole="button" accessibilityLabel={`${so.name}: ${short(so.all)}`}
                onPress={() => router.push({ pathname: '/manage/[aid]/dashboard', params: { aid: so.id, name: so.short } })}
                style={({ pressed }) => [s.socRow, i === ratings.societies.length - 1 && { borderBottomWidth: 0 }, pressed && { opacity: 0.7 }]}>
                <Txt w={700} style={{ flex: 1, fontSize: 13.5 }} numberOfLines={1}>{so.name}</Txt>
                <Txt w={700} style={[s.col, { color: so.all.count ? C.ink : C.ink3 }]}>{short(so.all)}</Txt>
                <Txt w={700} style={[s.col, { color: so.mine.count ? C.acc : C.ink3 }]}>{short(so.mine)}</Txt>
              </Pressable>
            ))}
          </Panel>
          {ratings.recent.length > 0 && (
            <Panel style={{ paddingVertical: 4 }}>
              {ratings.recent.map((r, i) => (
                <Pressable key={r.aid + r.ref} accessibilityRole="button" accessibilityLabel={`${r.ref}: ${r.rating} / 5`}
                  onPress={() => router.push({ pathname: '/manage/[aid]/[ref]', params: { aid: r.aid, ref: r.ref } })}
                  style={({ pressed }) => [s.rated, i === ratings.recent.length - 1 && { borderBottomWidth: 0 }, pressed && { opacity: 0.7 }]}>
                  <View style={{ flex: 1 }}>
                    <Txt w={700} style={{ fontSize: 13.5 }} numberOfLines={1}>{r.title}</Txt>
                    <Meta style={{ marginTop: 2 }}>{r.ref} · {r.society}{r.at ? ' · ' + when(r.at) : ''}</Meta>
                  </View>
                  <Txt style={{ color: GOLD, fontSize: 14 }}>{stars(r.rating)}</Txt>
                </Pressable>
              ))}
            </Panel>
          )}
        </>}

        <Head title={t('pm.p.more')} />
        <Panel style={{ paddingVertical: 4 }}>
          <NavRow icon="notifications-outline" title={unread ? t('pm.p.alertsN', { n: unread }) : t('header.notifications')} onPress={() => router.push('/manage/notifications')} />
          {societies.map(so => (
            <NavRow key={so.id} icon="business-outline" title={so.name} sub={t('mgr.p.society.s', { city: so.city, homes: so.homes, residents: so.residents })}
              onPress={() => router.push({ pathname: '/manage/[aid]/dashboard', params: { aid: so.id, name: so.short } })} />
          ))}
          <NavRow icon="lock-open-outline" title={t('legal.privacy')} onPress={() => router.push('/legal/privacy')} />
          <NavRow icon="reader-outline" title={t('legal.terms')} onPress={() => router.push('/legal/terms')} last />
        </Panel>

        <Head title={t('profile.lang')} />
        <Panel style={{ paddingVertical: 4 }}>
          {LANGS.map((l, i) => {
            const on = l.code === lang;
            return (
              <Pressable key={l.code} onPress={() => setLang(l.code)} accessibilityRole="radio" accessibilityState={{ checked: on }}
                style={[s.lang, i === LANGS.length - 1 && { borderBottomWidth: 0 }]}>
                <View style={{ flex: 1 }}>
                  <Txt w={700} style={{ fontSize: 14 }}>{l.native}</Txt>
                  <Meta>{l.english}</Meta>
                </View>
                <View style={[s.radio, on && s.radioOn]}>{on && <Icon name="checkmark" size={14} color="#fff" />}</View>
              </Pressable>
            );
          })}
        </Panel>

        <Btn full variant="danger" icon="log-out-outline" label={t('profile.signout')} onPress={askSignOut} style={{ marginHorizontal: 16, minHeight: 50, borderRadius: 16 }} />
      </ScrollView>

      <Sheet visible={adding} onClose={() => setAdding(false)} title={t('pm.p.addTask')}>
        <Input value={text} onChangeText={setText} placeholder={t('pm.p.taskPh')} maxLength={300} multiline style={{ minHeight: 70, textAlignVertical: 'top' }} accessibilityLabel={t('pm.p.addTask')} />
        {societies.length > 1 && <>
          <Label>{t('pm.log.society')}</Label>
          <Chips items={societies.map(so => [so.id, so.short] as const)} value={taskSoc} onChange={setTaskSoc} />
        </>}
        <Btn full icon="add" label={t('pm.p.addTask')} onPress={() => void add()} style={{ marginHorizontal: 0, marginTop: 16, minHeight: 50 }} />
      </Sheet>
    </View>
  );
}

const s = StyleSheet.create({
  who: { flexDirection: 'row', gap: 14, alignItems: 'center', marginTop: 4 },
  task: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 14, marginBottom: 10 },
  doneToggle: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'center', padding: 8 },
  lang: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line },
  radio: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, borderColor: C.ink3, alignItems: 'center', justifyContent: 'center' },
  radioOn: { backgroundColor: C.acc, borderColor: C.acc },
  barRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 3 },
  track: { flex: 1, height: 8, borderRadius: 4, backgroundColor: C.dimBg, overflow: 'hidden' },
  fill: { height: 8, borderRadius: 4 },
  socRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 11, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line },
  col: { width: 82, textAlign: 'right', fontSize: 12.5 },
  rated: { flexDirection: 'row', gap: 10, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line },
});
