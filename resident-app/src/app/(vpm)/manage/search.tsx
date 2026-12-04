import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { PageTop } from '@/components/vpm/Kit';
import { EmptyState, Icon, IconTile, Meta, Txt, type IconName } from '@/components/ui';
import { useT, type Key } from '@/i18n';
import { searchSociety, vpmMe, type SearchHit, type Society } from '@/lib/vpm';
import { C } from '@/theme';

type Hit = SearchHit & { aid: string; society: string; societyName: string };
type Group = 'societies' | 'requests' | 'flats' | 'vendors';
const ICON: Record<Group, IconName> = { societies: 'business-outline', requests: 'construct-outline', flats: 'home-outline', vendors: 'hammer-outline' };
const KIND: Partial<Record<SearchHit['kind'], Group>> = { 'Work order': 'requests', Flat: 'flats', Vendor: 'vendors' };

/** One box for everything in the manager's societies: a society, a request (by number or words), a flat or the people in it, a vendor. */
export default function VpmSearch() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { t } = useT();
  const [q, setQ] = useState('');
  const [societies, setSocieties] = useState<Society[]>([]);
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [missed, setMissed] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => { vpmMe().then(m => setSocieties(m.societies)).catch(() => {}); }, []);
  useEffect(() => {
    const k = q.trim();
    // too short: nothing is asked, and what was found before is hidden below
    if (k.length < 2 || !societies.length) return;
    let live = true;
    const timer = setTimeout(async () => {
      setBusy(true);
      const parts = await Promise.allSettled(societies.map(async so =>
        (await searchSociety(so.id, k)).filter(h => KIND[h.kind]).map(h => ({ ...h, aid: so.id, society: so.short, societyName: so.name }))));
      if (!live) return;
      setHits(parts.flatMap(p => (p.status === 'fulfilled' ? p.value : [])));
      setMissed(societies.filter((_, i) => parts[i]!.status === 'rejected').map(so => so.short));
      setBusy(false);
    }, 300);
    // typing on drops the answer still on its way
    return () => { clearTimeout(timer); live = false; };
  }, [q, societies]);

  const k = q.trim().toLowerCase();
  const typed = k.length >= 2;
  const found = typed ? hits : null, looking = typed && busy;
  const socHits = typed ? societies.filter(so => `${so.name} ${so.short}`.toLowerCase().includes(k)) : [];
  const by = (g: Group) => (found ?? []).filter(h => KIND[h.kind] === g);
  const groups: [Group, number][] = [['societies', socHits.length], ...(['requests', 'flats', 'vendors'] as const).map(g => [g, by(g).length] as [Group, number])];
  const none = !!found && !looking && groups.every(([, n]) => !n);
  const many = societies.length > 1;

  const open = (h: Hit) => {
    if (h.kind === 'Work order') router.push({ pathname: '/manage/[aid]/[ref]', params: { aid: h.aid, ref: h.label } });
    else if (h.kind === 'Flat') router.push({ pathname: '/manage/residents', params: { aid: h.aid, q: h.label } });
    else router.push('/manage/vendors');
  };

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <PageTop title={t('pmx.s.title')} onBack={() => (router.canGoBack() ? router.back() : router.navigate('/manage'))} />
      <View style={s.box}>
        <Icon name="search" size={18} color={C.ink3} />
        <TextInput value={q} onChangeText={setQ} placeholder={t('pmx.s.ph')} placeholderTextColor={C.ink3} autoFocus returnKeyType="search" maxLength={60}
          style={s.input} accessibilityLabel={t('pmx.s.title')} autoCorrect={false} />
        {!!q && <Pressable onPress={() => setQ('')} hitSlop={10} accessibilityRole="button" accessibilityLabel={t('pmx.s.clear')}><Icon name="close-circle" size={18} color={C.ink3} /></Pressable>}
      </View>
      <ScrollView contentContainerStyle={{ paddingBottom: 24 + insets.bottom }} keyboardShouldPersistTaps="handled">
        {!typed && <Meta style={s.hint}>{t('pmx.s.hint')}</Meta>}
        {looking && !found && <Meta style={s.hint}>{t('pmx.s.looking')}</Meta>}
        {none && <EmptyState icon="search-outline" title={t('pmx.s.none', { q: q.trim() })} />}
        {typed && !!missed.length && <Meta style={[s.hint, { color: C.warn }]}>{t('pmx.s.missed', { names: missed.join(', ') })}</Meta>}

        {groups.filter(([, n]) => n).map(([g]) => (
          <View key={g} style={{ marginBottom: 6 }}>
            <Txt w={800} style={s.group}>{t(('pmx.s.g.' + g) as Key).toUpperCase()}</Txt>
            {g === 'societies'
              ? socHits.map(so => (
                <Row key={so.id} icon={ICON.societies} label={so.name} sub={so.short}
                  onPress={() => router.push({ pathname: '/manage/[aid]/dashboard', params: { aid: so.id, name: so.name } })} />
              ))
              : by(g).map(h => (
                <Row key={h.aid + h.kind + h.label} icon={ICON[g]} label={h.label} sub={[h.sub, many ? h.society : ''].filter(Boolean).join(' · ')} onPress={() => open(h)} />
              ))}
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

function Row({ icon, label, sub, onPress }: { icon: IconName; label: string; sub: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => [s.row, pressed && { opacity: 0.85 }]}>
      <IconTile name={icon} size={36} radius={10} />
      <View style={{ flex: 1 }}>
        <Txt w={700} style={{ fontSize: 14.5 }} numberOfLines={1}>{label}</Txt>
        {!!sub && <Meta style={{ marginTop: 2 }} numberOfLines={1}>{sub}</Meta>}
      </View>
      <Icon name="chevron-forward" size={17} color={C.ink3} />
    </Pressable>
  );
}

const s = StyleSheet.create({
  box: { flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 16, marginBottom: 12, paddingHorizontal: 14, height: 48, borderRadius: 14, backgroundColor: '#fff', borderWidth: 1, borderColor: C.line },
  input: { flex: 1, fontSize: 15, color: C.ink, paddingVertical: 0 },
  hint: { fontSize: 13.5, paddingHorizontal: 18, marginBottom: 12 },
  group: { fontSize: 11.5, color: C.ink2, letterSpacing: 0.4, paddingHorizontal: 18, marginBottom: 8, marginTop: 4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, marginHorizontal: 16, marginBottom: 8, backgroundColor: '#fff', borderRadius: 16, borderWidth: 1, borderColor: C.line, padding: 12 },
});
