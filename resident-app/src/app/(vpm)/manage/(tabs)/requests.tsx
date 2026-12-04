import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { useUI } from '@/components/Overlay';
import { actNow, isLate, isOpen, kit, ReqCard, slaLine, statusWord, TabTop } from '@/components/vpm/Kit';
import { EmptyState, Icon, Txt } from '@/components/ui';
import { useT, type Key } from '@/i18n';
import { ApiError } from '@/lib/api';
import { tickets, type Ticket } from '@/lib/vpm';
import { useHub } from '@/lib/vpmHub';
import { C } from '@/theme';

type Tab = 'act' | 'open' | 'fixed';
type Row = Ticket & { aid: string; society: string };
const WEEK = 7 * 86_400_000;
const fixedAt = (r: Row) => Date.parse([...r.timeline].reverse().find(e => e.status === 'Resolved' || e.status === 'Closed')?.at ?? r.createdAt);

/** Every request in every society the manager looks after: what to act on now, everything open, and what was fixed this week. */
export default function VpmRequests() {
  const { tab: start } = useLocalSearchParams<{ tab?: string }>();
  const router = useRouter();
  const { t } = useT();
  const { toast } = useUI();
  const hub = useHub();
  const { me, boards, reload } = hub;
  const valid = (x?: string): x is Tab => x === 'act' || x === 'open' || x === 'fixed';
  const [tab, setTab] = useState<Tab>(valid(start) ? start : 'act');
  // a number on Today opens its list here, also when this tab is already open
  const [seen, setSeen] = useState(start);
  if (start !== seen) { setSeen(start); if (valid(start)) setTab(start); }
  const [soc, setSoc] = useState<string | null>(null);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [loading, setLoading] = useState(false);
  // when the list was read: "fixed this week" counts back from then
  const [readAt, setReadAt] = useState(0);

  // the societies as one stable key, so a fresh copy of the same list doesn't read every request again
  const key = (me?.societies ?? []).map(so => so.id + '|' + so.short).join(',');
  const load = useCallback(async () => {
    if (!key) return;
    setLoading(true);
    try {
      const all = await Promise.all(key.split(',').map(async k => {
        const [id, short] = k.split('|') as [string, string];
        return (await tickets(id)).map(i => ({ ...i, aid: id, society: short }));
      }));
      setRows(all.flat());
      setReadAt(Date.now());
    } catch (e) { toast(e instanceof ApiError ? e.message : t('live.failed'), 'alert-circle'); } finally { setLoading(false); }
  }, [key, toast, t]);
  useFocusEffect(useCallback(() => { void reload(); void load(); }, [reload, load]));

  // what is planned for an on-site visit is said so, instead of its status
  const onVisit = new Set(Object.values(boards).flatMap(b => b.days.flatMap(d => d.items.filter(i => i.status === 'Scheduled' && i.ref).map(i => i.ref!))));
  const all = (rows ?? []).filter(r => !soc || r.aid === soc);
  const lists: Record<Tab, Row[]> = {
    act: all.filter(actNow).sort((a, b) => rank(a) - rank(b) || Date.parse(a.slaDueAt) - Date.parse(b.slaDueAt)),
    open: all.filter(isOpen).sort((a, b) => rank(a) - rank(b) || Date.parse(a.slaDueAt) - Date.parse(b.slaDueAt)),
    fixed: all.filter(r => !isOpen(r) && readAt - fixedAt(r) < WEEK).sort((a, b) => fixedAt(b) - fixedAt(a)),
  };
  const shown = lists[tab];
  const TABS: [Tab, Key][] = [['act', 'pm.r.act'], ['open', 'pm.r.open'], ['fixed', 'pm.r.fixed']];

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <TabTop title={t('pm.tab.requests')} />
      <ScrollView refreshControl={<RefreshControl refreshing={loading} onRefresh={() => { void reload(true); void load(); }} tintColor={C.acc} />} stickyHeaderIndices={[0]}>
        <View style={{ backgroundColor: C.bg, paddingBottom: 6 }}>
          <View style={s.seg} accessibilityRole="tablist">
            {TABS.map(([k, label]) => {
              const on = tab === k, n = rows ? lists[k].length : null;
              return (
                <Pressable key={k} onPress={() => setTab(k)} accessibilityRole="tab" accessibilityState={{ selected: on }} style={[s.segItem, on && s.segOn]}>
                  <Txt w={800} style={{ fontSize: 14, color: on ? C.ink : C.ink2 }}>{t(label)}</Txt>
                  {n !== null && <View style={[s.segN, k === 'act' && n > 0 && { backgroundColor: '#E5483D' }]}><Txt w={800} style={{ fontSize: 11.5, color: k === 'act' && n > 0 ? '#fff' : C.ink2, lineHeight: 16, textAlign: 'center', includeFontPadding: false }}>{n}</Txt></View>}
                </Pressable>
              );
            })}
          </View>
          {(me?.societies.length ?? 0) > 1 && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.chips}>
              {[null, ...me!.societies.map(so => so.id)].map(id => {
                const on = soc === id;
                const label = id ? me!.societies.find(so => so.id === id)!.short : t('pm.r.allSoc');
                return (
                  <Pressable key={id ?? 'all'} onPress={() => setSoc(id)} accessibilityRole="radio" accessibilityState={{ selected: on }} style={[s.chip, on && s.chipOn]}>
                    <Txt w={700} style={{ fontSize: 13.5, color: on ? '#fff' : C.ink }}>{label}</Txt>
                  </Pressable>
                );
              })}
            </ScrollView>
          )}
        </View>

        {rows !== null && !shown.length && <EmptyState icon="checkmark-done-outline" title={t(tab === 'act' ? 'pm.r.noneAct' : tab === 'open' ? 'mgr.noActive' : 'mgr.noDone')} />}
        {shown.map((r, i) => (
          <ReqCard key={r.aid + r.ref} index={i} category={r.category} title={r.title}
            where={`${r.society} · ${r.scope === 'common' ? t('pm.common') : r.unit ?? r.location}`}
            word={statusWord(r, onVisit.has(r.ref))} sla={slaLine(r, t)}
            onPress={() => router.push({ pathname: '/manage/[aid]/[ref]', params: { aid: r.aid, ref: r.ref } })} />
        ))}

        <Pressable onPress={() => router.push(soc ? { pathname: '/manage/log', params: { aid: soc } } : '/manage/log')} accessibilityRole="button"
          style={({ pressed }) => [s.log, pressed && { opacity: 0.85 }]}>
          <Icon name="add-circle-outline" size={20} color={C.acc} />
          <Txt w={800} style={{ fontSize: 15, color: C.acc }}>{t('pm.r.log')}</Txt>
        </Pressable>
        <View style={kit.end} />
      </ScrollView>
    </View>
  );
}

/** emergencies first, then what is late, then what nobody has picked up */
const rank = (r: Ticket) => (r.priority === 'Emergency' ? 0 : isLate(r) ? 1 : r.status === 'Submitted' ? 2 : 3);

const s = StyleSheet.create({
  seg: { flexDirection: 'row', marginHorizontal: 16, backgroundColor: '#ECE8F6', borderRadius: 16, padding: 4 },
  segItem: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, borderRadius: 12, paddingVertical: 10 },
  segOn: { backgroundColor: '#fff', shadowColor: '#2A1A6E', shadowOpacity: 0.08, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 1 },
  segN: { minWidth: 22, height: 20, borderRadius: 10, paddingHorizontal: 6, backgroundColor: C.dimBg, alignItems: 'center', justifyContent: 'center' },
  chips: { gap: 8, paddingHorizontal: 16, paddingTop: 12, paddingBottom: 4 },
  chip: { borderRadius: 999, borderWidth: 1, borderColor: C.line, backgroundColor: '#fff', paddingHorizontal: 16, paddingVertical: 9 },
  chipOn: { backgroundColor: '#1D1640', borderColor: '#1D1640' },
  log: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginHorizontal: 16, marginTop: 4, borderRadius: 18, borderWidth: 1.5, borderStyle: 'dashed', borderColor: C.accBorder, paddingVertical: 15, backgroundColor: '#fff' },
});
