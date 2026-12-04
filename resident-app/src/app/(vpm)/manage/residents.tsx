import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Chips, Label } from '@/components/Chips';
import { useUI } from '@/components/Overlay';
import { Avatar, isOpen, PageTop, Sheet, Tag } from '@/components/vpm/Kit';
import { Btn, EmptyState, Icon, Input, Meta, Txt } from '@/components/ui';
import { useT } from '@/i18n';
import { ApiError } from '@/lib/api';
import { INDIA, localValid } from '@/lib/phone';
import { useFocusEffect } from '@/lib/refresh';
import { flatsOf, registerResident, residentsOf, startConvo, tickets, vpmMe, type Resident, type Society } from '@/lib/vpm';
import { C } from '@/theme';

type Row = Resident & { aid: string; society: string; household: number; open: number };
type Role = Resident['role'];
const ROLES: Role[] = ['Owner', 'Tenant', 'Family'];

/** The people in the manager's societies who are registered in a flat. Phone numbers stay hidden: the manager writes to them here instead. */
export default function VpmResidents() {
  // opened from search: already narrowed to that society and name or flat
  const start = useLocalSearchParams<{ aid?: string; q?: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { t } = useT();
  const { toast } = useUI();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [societies, setSocieties] = useState<Society[]>([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');
  const [q, setQ] = useState(start.q ?? '');
  const [soc, setSoc] = useState<string>(start.aid ?? 'all');
  const [busy, setBusy] = useState(false);
  // writing to one resident
  const [to, setTo] = useState<Row | null>(null);
  const [subject, setSubject] = useState('');
  const [text, setText] = useState('');
  // adding a resident to a flat
  const [adding, setAdding] = useState(false);
  const [aName, setAName] = useState('');
  const [aSoc, setASoc] = useState<string | null>(null);
  const [aFlat, setAFlat] = useState('');
  const [aPhone, setAPhone] = useState('');
  const [aRole, setARole] = useState<Role>('Owner');
  const msg = useCallback((e: unknown) => (e instanceof ApiError ? e.message : t('live.failed')), [t]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const me = await vpmMe();
      setSocieties(me.societies);
      const parts = await Promise.all(me.societies.map(async so => {
        // the request counts are a nicety: a society whose requests don't load still lists its people
        const [people, reqs] = await Promise.all([residentsOf(so.id), tickets(so.id).catch(() => [])]);
        const perFlat = new Map<string, number>();
        for (const p of people) perFlat.set(p.unit, (perFlat.get(p.unit) ?? 0) + 1);
        const open = reqs.filter(isOpen);
        return people.map(p => ({
          ...p, aid: so.id, society: so.short, household: perFlat.get(p.unit) ?? 1,
          open: open.filter(r => r.unit === p.unit && r.reporter === p.name).length,
        }));
      }));
      setRows(parts.flat());
      setErr('');
    } catch (e) { setErr(msg(e)); } finally { setLoading(false); }
  }, [msg]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  const back = () => (router.canGoBack() ? router.back() : router.navigate('/manage'));

  const shown = useMemo(() => {
    const k = q.trim().toLowerCase();
    return (rows ?? []).filter(r => (soc === 'all' || r.aid === soc) && (!k || `${r.name} ${r.unit}`.toLowerCase().includes(k)))
      .sort((a, b) => a.society.localeCompare(b.society) || a.unit.localeCompare(b.unit, undefined, { numeric: true }) || a.name.localeCompare(b.name));
  }, [rows, q, soc]);

  const openMessage = (r: Row) => { setTo(r); setSubject(''); setText(''); };
  const send = async () => {
    if (!to) return;
    if (subject.trim().length < 3) { toast(t('pmx.res.subjectReq'), 'alert-circle'); return; }
    if (!text.trim()) { toast(t('pmx.res.textReq'), 'alert-circle'); return; }
    setBusy(true);
    try {
      const c = await startConvo(to.aid, { userId: to.userId, subject: subject.trim(), text: text.trim() });
      const aid = to.aid;
      setTo(null);
      toast(t('pmx.res.sent', { name: to.name }), 'checkmark-circle');
      router.push({ pathname: '/manage/[aid]/messages/[id]', params: { aid, id: c.id } });
    } catch (e) { toast(msg(e), 'alert-circle'); } finally { setBusy(false); }
  };

  const openAdd = () => { setAName(''); setAFlat(''); setAPhone(''); setARole('Owner'); setASoc(societies.length === 1 ? societies[0]!.id : soc !== 'all' ? soc : null); setAdding(true); };
  const add = async () => {
    const phone = aPhone.replace(/\D/g, '').slice(-10);
    if (aName.trim().length < 2) { toast(t('pmx.res.nameReq'), 'alert-circle'); return; }
    if (!aSoc) { toast(t('pmx.ven.socReq'), 'alert-circle'); return; }
    if (!aFlat.trim()) { toast(t('pmx.res.flatReq'), 'alert-circle'); return; }
    if (!localValid(INDIA, phone)) { toast(t('pmx.res.phoneReq'), 'alert-circle'); return; }
    setBusy(true);
    try {
      // the flat is typed as residents say it ("C-402", "c402"); matched to the society's own list
      const norm = (s: string) => s.replace(/[\s-]/g, '').toLowerCase();
      const flat = (await flatsOf(aSoc)).find(f => norm(f.code) === norm(aFlat));
      if (!flat) { toast(t('pmx.res.noFlat', { flat: aFlat.trim() }), 'alert-circle'); return; }
      await registerResident(aSoc, flat.id, { name: aName.trim(), phone, role: aRole });
      setAdding(false);
      toast(t('pmx.res.added', { name: aName.trim(), flat: flat.code }), 'checkmark-circle');
      void load();
    } catch (e) { toast(msg(e), 'alert-circle'); } finally { setBusy(false); }
  };

  const header = (
    <View>
      <Meta style={{ fontSize: 13.5, paddingHorizontal: 18, marginBottom: 12 }}>{t('pmx.res.sub')}</Meta>
      {societies.length > 0 && <Btn icon="person-add-outline" label={t('pmx.res.add')} onPress={openAdd} style={{ marginHorizontal: 16, marginBottom: 12, minHeight: 48, borderRadius: 14 }} />}
      <View style={s.search}>
        <Icon name="search" size={18} color={C.ink3} />
        <Input value={q} onChangeText={setQ} placeholder={t('pmx.res.search')} accessibilityLabel={t('pmx.res.search')} style={s.searchIn} returnKeyType="search" />
      </View>
      {societies.length > 1 && (
        <View style={{ paddingHorizontal: 16, marginBottom: 8 }}>
          <Chips items={[['all', t('pmx.res.allSoc')] as const, ...societies.map(so => [so.id, so.short] as const)]} value={soc} onChange={setSoc} />
        </View>
      )}
      {rows && <Meta style={{ paddingHorizontal: 18, marginBottom: 8 }}>{t('pmx.res.shownN', { n: shown.length })}</Meta>}
      {!!err && !rows && <EmptyState icon="cloud-offline-outline" title={err} action={t('pmx.retry')} onAction={() => void load()} />}
      {rows && !shown.length && <EmptyState icon="people-outline" title={t('pmx.res.none')} body={rows.length ? t('pmx.res.noneB') : undefined} />}
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <PageTop title={t('pmx.res.title')} onBack={back} />
      <FlatList
        data={shown}
        keyExtractor={r => r.aid + r.userId + r.unit}
        ListHeaderComponent={header}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingBottom: 24 + insets.bottom }}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={load} tintColor={C.acc} />}
        initialNumToRender={20}
        renderItem={({ item: r }) => (
          <View style={s.row}>
            <Avatar name={r.name} size={40} />
            <View style={{ flex: 1 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <Txt w={700} style={{ fontSize: 14.5 }} numberOfLines={1}>{r.name}</Txt>
                {r.role !== 'Owner' && <Tag label={t(r.role === 'Tenant' ? 'pmx.res.tenant' : 'pmx.res.family')} fg={C.acc} bg={C.accBg} />}
              </View>
              <Meta style={{ marginTop: 2 }} numberOfLines={1}>
                {r.unit}{societies.length > 1 ? ' · ' + r.society : ''} · {t('pmx.res.householdN', { n: r.household })}
              </Meta>
              <View style={{ flexDirection: 'row', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
                {r.memberStatus === 'pending'
                  ? <Tag icon="time-outline" label={t('pmx.res.pending')} fg={C.warn} bg={C.warnBg} />
                  : <Tag icon="checkmark-circle-outline" label={t('pmx.res.verified')} fg={C.good} bg={C.goodBg} />}
                {r.appActive === true && <Tag icon="phone-portrait-outline" label={t('pmx.res.app')} fg={C.good} bg={C.goodBg} />}
                {r.appActive === false && <Tag icon="phone-portrait-outline" label={t('pmx.res.noApp')} fg={C.ink2} bg={C.dimBg} />}
                {r.open > 0 && <Tag icon="file-tray-outline" label={t('pmx.res.openN', { n: r.open })} fg={C.ink2} bg={C.dimBg} />}
              </View>
            </View>
            <Btn variant="soft" icon="chatbubble-outline" label={t('pmx.res.message')} onPress={() => openMessage(r)} style={{ minHeight: 38, paddingHorizontal: 12 }} textStyle={{ fontSize: 13 }} />
          </View>
        )}
      />

      <Sheet visible={!!to} onClose={() => setTo(null)} title={to ? t('pmx.res.writeTo', { name: to.name }) : ''} sub={to ? `${to.unit} · ${to.society}` : undefined}>
        <Label>{t('pmx.res.subject')}</Label>
        <Input value={subject} onChangeText={setSubject} maxLength={120} placeholder={t('pmx.res.subjectPh')} accessibilityLabel={t('pmx.res.subject')} />
        <Label>{t('pmx.res.text')}</Label>
        <Input value={text} onChangeText={setText} maxLength={2000} multiline style={{ minHeight: 100, textAlignVertical: 'top' }} accessibilityLabel={t('pmx.res.text')} />
        <Meta style={{ marginTop: 8, fontSize: 12 }}>{t('pmx.res.writeHint')}</Meta>
        <Btn full icon="send" label={busy ? t('pmx.saving') : t('pmx.res.send')} disabled={busy} onPress={() => void send()} style={{ marginHorizontal: 0, marginTop: 16, minHeight: 50 }} />
      </Sheet>

      <Sheet visible={adding} onClose={() => setAdding(false)} title={t('pmx.res.add')} sub={t('pmx.res.addHint')}>
        <Label>{t('pmx.res.fullName')}</Label>
        <Input value={aName} onChangeText={setAName} maxLength={80} accessibilityLabel={t('pmx.res.fullName')} />
        {societies.length > 1 && <>
          <Label>{t('pm.log.society')}</Label>
          <Chips items={societies.map(so => [so.id, so.short] as const)} value={aSoc} onChange={setASoc} />
        </>}
        <Label>{t('pmx.res.flat')}</Label>
        <Input value={aFlat} onChangeText={setAFlat} maxLength={20} autoCapitalize="characters" placeholder={t('pmx.res.flatPh')} accessibilityLabel={t('pmx.res.flat')} />
        <Label>{t('pmx.res.role')}</Label>
        <Chips items={ROLES.map(r => [r, t(r === 'Owner' ? 'pmx.res.owner' : r === 'Tenant' ? 'pmx.res.tenant' : 'pmx.res.family')] as const)} value={aRole} onChange={setARole} />
        <Label>{t('pmx.res.phone')}</Label>
        <Input value={aPhone} onChangeText={setAPhone} keyboardType="phone-pad" maxLength={14} placeholder={t('pmx.res.phonePh')} accessibilityLabel={t('pmx.res.phone')} />
        <Btn full icon="person-add-outline" label={busy ? t('pmx.saving') : t('pmx.res.addBtn')} disabled={busy} onPress={() => void add()} style={{ marginHorizontal: 0, marginTop: 18, minHeight: 50 }} />
      </Sheet>
    </View>
  );
}

const s = StyleSheet.create({
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 16, marginBottom: 10, paddingLeft: 12, backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: C.line },
  searchIn: { flex: 1, borderWidth: 0, backgroundColor: 'transparent', marginBottom: 0 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, marginHorizontal: 16, marginBottom: 8, backgroundColor: '#fff', borderRadius: 18, borderWidth: 1, borderColor: C.line, padding: 12 },
});
