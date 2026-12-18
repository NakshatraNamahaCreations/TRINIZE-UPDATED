import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useUI } from '@/components/Overlay';
import { NavRow } from '@/components/Settings';
import { Check, Head, PageTop, Panel, Sheet } from '@/components/vpm/Kit';
import { cleanRef, emptyTask, groupOf, GROUPS, sortTasks, TaskFields, TaskMeta, type TaskDraft } from '@/components/vpm/Tasks';
import { Btn, Icon, Meta, Txt } from '@/components/ui';
import { LANGS, useT } from '@/i18n';
import { ApiError } from '@/lib/api';
import { confirm } from '@/lib/confirm';
import { showPhone } from '@/lib/phone';
import { todayIst } from '@/lib/manager';
import { addMyNote, alerts, editNote, groupAlerts, myRatings, notes, removeNote, setNote, vpmMe, when, type MyRatings, type Note, type RatingSum, type Society } from '@/lib/vpm';
import { useAuth } from '@/store/auth';
import { C } from '@/theme';

type Task = Note & { aid: string; society: string };
const stars = (n: number) => '★★★★★'.slice(0, Math.round(n)) + '☆☆☆☆☆'.slice(0, 5 - Math.round(n));
/** "4.3 ★ (12)", or a dash when nobody has rated yet */
const short = (r: RatingSum) => (r.count ? `${r.avg} ★ (${r.count})` : '—');
const GOLD = '#E3A008';

/** The property manager's own page: who is signed in, their tasks, their week and ratings, their societies, language, sign out. */
export default function VpmProfile() {
  // content ends above the phone's navigation bar (test report B10)
  const insets = useSafeAreaInsets();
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
  // who they report to at Trinize; undefined from a server that doesn't say
  const [boss, setBoss] = useState<{ name: string; title: string } | null | undefined>(undefined);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState<TaskDraft>(emptyTask);
  // the task being changed; null while adding a new one
  const [editing, setEditing] = useState<Task | null>(null);
  const [saving, setSaving] = useState(false);
  const [taskSoc, setTaskSoc] = useState<string | null>(null);
  const fail = useCallback((e: unknown) => toast(e instanceof ApiError ? e.message : t('live.failed'), 'alert-circle'), [toast, t]);

  const load = useCallback(async () => {
    try {
      const m = await vpmMe();
      setMe(m.user); setBoss(m.reportsTo); setSocieties(m.societies); setWeek(m.week ?? null); setBand(m.band ?? null);
      const lists = await Promise.all(m.societies.map(so => notes(so.id).then(l => l.map(n => ({ ...n, aid: so.id, society: so.short }))).catch(() => [] as Task[])));
      setTasks(lists.flat().sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)));
      alerts().then(a => setUnread(groupAlerts(a).filter(x => !x.read).length)).catch(() => {});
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
  const openAdd = () => { setEditing(null); setDraft(emptyTask()); setTaskSoc(null); setAdding(true); };
  const openEdit = (n: Task) => { setEditing(n); setDraft({ text: n.text, due: n.due ?? null, priority: n.priority ?? 'Normal', issueRef: n.issueRef ?? '' }); setAdding(true); };
  const save = async () => {
    const aid = editing?.aid ?? taskSoc ?? (societies.length === 1 ? societies[0]!.id : null);
    if (!draft.text.trim() || !aid) { toast(t(aid ? 'pm.p.taskReq' : 'pm.log.needSoc'), 'alert-circle'); return; }
    const issueRef = draft.issueRef.trim() ? cleanRef(draft.issueRef) : null;
    if (draft.issueRef.trim() && !issueRef) { toast(t('pmx.task.refBad'), 'alert-circle'); return; }
    const o = { due: draft.due, priority: draft.priority, issueRef };
    setSaving(true);
    try {
      if (editing) {
        const n = await editNote(aid, editing.id, { text: draft.text.trim(), ...o });
        setTasks(l => l?.map(x => (x.id === n.id ? { ...x, ...n } : x)) ?? l);
      } else {
        const n = await addMyNote(aid, draft.text.trim(), o);
        setTasks(l => [{ ...n, aid, society: societies.find(so => so.id === aid)?.short ?? '' }, ...(l ?? [])]);
      }
      setAdding(false);
    } catch (e) { fail(e); } finally { setSaving(false); }
  };
  const askSignOut = () => confirm(t('signout.title'), t('mgr.signoutB'), t('profile.signout'), t('common.cancel'), signOut, { icon: 'log-out-outline' });
  const shownPhone = me?.phone || phone;
  const today = todayIst();
  const open = sortTasks((tasks ?? []).filter(n => !n.done), today), done = (tasks ?? []).filter(n => n.done);
  const openRef = (aid: string, ref: string) => router.push({ pathname: '/manage/[aid]/[ref]', params: { aid, ref } });

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <PageTop title={t('mgr.p.title')} onBack={() => (router.canGoBack() ? router.back() : router.navigate('/manage'))} />
      <ScrollView contentContainerStyle={{ paddingBottom: 30 + insets.bottom }}>
        <Panel style={s.who}>
          {/* the company's logo, not the manager's initials */}
          <Image source={require('../../../../assets/icon.png')} style={s.logo} accessibilityIgnoresInvertColors importantForAccessibility="no" />
          <View style={{ flex: 1 }}>
            <Txt w={800} style={{ fontSize: 19 }}>{me?.name ?? ' '}</Txt>
            <Meta style={{ fontSize: 13.5, marginTop: 2 }}>{t('pm.p.role', { n: societies.length })}</Meta>
            <Meta style={{ fontSize: 13.5 }}>{[...new Set(societies.map(so => so.city))].join(', ')}{shownPhone ? ` · ${showPhone(shownPhone)}` : ''}</Meta>
            {boss !== undefined && (
              <Meta style={{ fontSize: 13.5, marginTop: 4 }}>{boss ? t('pm.p.reportsTo', { name: boss.name, title: boss.title }) : t('pm.p.reportsToNone')}</Meta>
            )}
          </View>
        </Panel>

        <Head title={t('pm.p.tasks')} right={'+ ' + t('pm.v.add')} onRight={openAdd} />
        {tasks !== null && !open.length && <Panel><Meta style={{ fontSize: 13.5 }}>{t('pm.p.noTasks')}</Meta></Panel>}
        {GROUPS.map(g => {
          const here = open.filter(n => groupOf(n, today) === g);
          if (!here.length) return null;
          return (
            <View key={g}>
              <Txt w={800} style={[s.group, g === 'overdue' && { color: C.bad }]}>{t(('pmx.task.g.' + g) as 'pmx.task.g.today')} · {here.length}</Txt>
              {here.map(n => (
                <Panel key={n.id} style={s.task}>
                  <Check on={false} onPress={() => void toggle(n)} label={n.text} />
                  <Pressable style={{ flex: 1 }} onPress={() => openEdit(n)} accessibilityRole="button" accessibilityHint={t('pmx.task.editHint')}>
                    <Txt w={700} style={{ fontSize: 14.5, lineHeight: 20 }}>{n.text}</Txt>
                    <TaskMeta n={n} society={n.society} today={today} onRef={ref => openRef(n.aid, ref)} />
                  </Pressable>
                </Panel>
              ))}
            </View>
          );
        })}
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

        <Head title={t('pmx.manage')} />
        <Panel style={{ paddingVertical: 4 }}>
          <NavRow icon="people-outline" title={t('pmx.res.title')} sub={t('pmx.res.nav')} onPress={() => router.push('/manage/residents')} />
          <NavRow icon="construct-outline" title={t('pmx.ven.title')} sub={t('pmx.ven.nav')} onPress={() => router.push('/manage/vendors')} />
          <NavRow icon="megaphone-outline" title={t('pmx.not.title')} sub={t('pmx.not.nav')} onPress={() => router.push('/manage/notices')} />
          <NavRow icon="bar-chart-outline" title={t('pmx.rep.title')} sub={t('pmx.rep.nav')} onPress={() => router.push('/manage/reports')} last />
        </Panel>

        <Head title={t('pm.p.more')} />
        <Panel style={{ paddingVertical: 4 }}>
          <NavRow icon="notifications-outline" title={unread ? t('pm.p.alertsN', { n: unread }) : t('header.notifications')} onPress={() => router.push('/manage/notifications')} />
          {societies.map(so => (
            <NavRow key={so.id} icon="business-outline" title={so.name} sub={so.homes ? t('mgr.p.society.s', { city: so.city, homes: so.homes, residents: so.residents }) : `${so.city} · ${t('pm.soc.noHomes')}`}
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

      <Sheet visible={adding} onClose={() => setAdding(false)} title={editing ? t('pmx.task.edit') : t('pm.p.addTask')} sub={editing?.society}>
        <TaskFields value={draft} onChange={setDraft} today={today} societies={editing ? undefined : societies} society={taskSoc} onSociety={setTaskSoc}
          submit={editing ? t('pmx.task.save') : t('pm.p.addTask')} onSubmit={() => void save()} busy={saving} />
      </Sheet>
    </View>
  );
}

const s = StyleSheet.create({
  who: { flexDirection: 'row', gap: 14, alignItems: 'center', marginTop: 4 },
  logo: { width: 64, height: 64, borderRadius: 32 },
  task: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 14, marginBottom: 10 },
  group: { fontSize: 12.5, color: C.ink2, paddingHorizontal: 18, marginBottom: 8, marginTop: 2, letterSpacing: 0.3 },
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
