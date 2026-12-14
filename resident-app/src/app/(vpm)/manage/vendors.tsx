import { useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { Linking, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Chips, Label } from '@/components/Chips';
import { useUI } from '@/components/Overlay';
import { Avatar, isLate, isOpen, PageTop, Sheet } from '@/components/vpm/Kit';
import { Btn, EmptyState, FadeIn, Icon, Input, Meta, Pill, Txt } from '@/components/ui';
import { useT } from '@/i18n';
import { ApiError } from '@/lib/api';
import { showPhone } from '@/lib/phone';
import { useFocusEffect } from '@/lib/refresh';
import { addVendor, CATEGORIES, tickets, vendorList, vpmMe, type Society, type Ticket } from '@/lib/vpm';
import { gstinOk, tidyGstin } from '@/lib/gstin';
import { DAY, one, resolvedAt } from '@/lib/vpmPortfolio';
import { C } from '@/theme';

type Job = Ticket & { aid: string; society: string };
/** one vendor, maybe on the books of more than one society (each society keeps its own record) */
type Card = {
  key: string; name: string; category: string; phone: string; contact: string; gstin: string; societies: string[];
  open: Job[]; late: number; done30: number; onTime: number | null; rating: number | null; ratings: number;
};
const digits = (p: string) => p.replace(/\D/g, '');

/** Who does the work across the manager's societies: what is open with them, how often they make the deadline, and residents' stars. */
export default function VpmVendors() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { t, tx } = useT();
  const { toast } = useUI();
  const [cards, setCards] = useState<Card[] | null>(null);
  const [societies, setSocieties] = useState<Society[]>([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');
  const [jobsOf, setJobsOf] = useState<Card | null>(null);
  // adding a vendor
  const [adding, setAdding] = useState(false);
  const [vName, setVName] = useState('');
  const [vCat, setVCat] = useState<string | null>(null);
  const [vPhone, setVPhone] = useState('');
  const [vGst, setVGst] = useState('');
  const [vAlt, setVAlt] = useState('');
  const [vEmail, setVEmail] = useState('');
  const [vCompany, setVCompany] = useState('');
  const [vSoc, setVSoc] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const msg = useCallback((e: unknown) => (e instanceof ApiError ? e.message : t('live.failed')), [t]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const me = await vpmMe();
      setSocieties(me.societies);
      const parts = await Promise.all(me.societies.map(async so => {
        const [list, jobs] = await Promise.all([vendorList(so.id), tickets(so.id)]);
        return { so, list: list.filter(v => v.active), jobs: jobs.map(j => ({ ...j, aid: so.id, society: so.short })) };
      }));
      const now = Date.now();
      const byKey = new Map<string, Card & { jobs: Job[] }>();
      for (const { so, list, jobs } of parts) {
        for (const v of list) {
          // the same firm in two societies is one card: same name and number
          const key = v.name.trim().toLowerCase() + '|' + digits(v.phone ?? '');
          const mine = jobs.filter(j => (j.vendorId !== undefined ? j.vendorId === v.id : j.vendor === v.name));
          const c = byKey.get(key) ?? { key, name: v.name, category: v.category, phone: v.phone ?? '', contact: '', gstin: '', societies: [], jobs: [], open: [], late: 0, done30: 0, onTime: null, rating: null, ratings: 0 };
          c.contact ||= v.contact ?? '';
          c.gstin ||= v.gstin ?? '';
          c.societies.push(so.short);
          c.jobs.push(...mine);
          byKey.set(key, c);
        }
      }
      const out: Card[] = [...byKey.values()].map(({ jobs, ...c }) => {
        const open = jobs.filter(isOpen);
        const fixed = jobs.map(j => ({ j, at: resolvedAt(j) })).filter((x): x is { j: Job; at: number } => x.at !== null);
        // on time: of the jobs fixed in the last 90 days, how many before their response deadline
        const recent = fixed.filter(x => now - x.at <= 90 * DAY);
        const stars = jobs.map(j => j.rating).filter((n): n is number => typeof n === 'number' && n > 0);
        return {
          ...c, open, late: open.filter(isLate).length, done30: fixed.filter(x => now - x.at <= 30 * DAY).length,
          onTime: recent.length ? Math.round((recent.filter(x => x.at <= Date.parse(x.j.slaDueAt)).length / recent.length) * 100) : null,
          rating: stars.length ? stars.reduce((a, n) => a + n, 0) / stars.length : null, ratings: stars.length,
        };
      }).sort((a, b) => b.late - a.late || b.open.length - a.open.length || a.name.localeCompare(b.name));
      setCards(out);
      setErr('');
    } catch (e) { setErr(msg(e)); } finally { setLoading(false); }
  }, [msg]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  const back = () => (router.canGoBack() ? router.back() : router.navigate('/manage'));

  const openAdd = () => { setVName(''); setVCat(null); setVPhone(''); setVGst(''); setVAlt(''); setVEmail(''); setVCompany(''); setVSoc(societies.length === 1 ? societies[0]!.id : null); setAdding(true); };
  const save = async () => {
    const phone = digits(vPhone), alt = digits(vAlt), email = vEmail.trim();
    // the person is who the manager calls; the company is the firm (a vendor working on their own has none, and goes by their name)
    const person = vName.trim(), company = vCompany.trim();
    if (person.length < 2) { toast(t('pmx.ven.personReq'), 'alert-circle'); return; }
    if (!vCat) { toast(t('pmx.ven.catReq'), 'alert-circle'); return; }
    if (company && company.length < 2) { toast(t('pmx.ven.nameReq'), 'alert-circle'); return; }
    if (phone.length < 10 || phone.length > 12) { toast(t('pmx.ven.phoneReq'), 'alert-circle'); return; }
    if (alt && (alt.length < 10 || alt.length > 12)) { toast(t('pmx.ven.altBad'), 'alert-circle'); return; }
    if (alt && alt === phone) { toast(t('pmx.ven.altSame'), 'alert-circle'); return; }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) { toast(t('pmx.ven.emailBad'), 'alert-circle'); return; }
    const gstin = tidyGstin(vGst);
    if (gstin && !gstinOk(gstin)) { toast(t('pmx.ven.gstBad'), 'alert-circle'); return; }
    if (!vSoc) { toast(t('pmx.ven.socReq'), 'alert-circle'); return; }
    setBusy(true);
    try {
      await addVendor(vSoc, { name: company || person, contact: person, category: vCat, phone, altPhone: alt || undefined, email: email || undefined, gstin: gstin || undefined });
      setAdding(false);
      toast(t('pmx.ven.added', { name: company || person }), 'checkmark-circle');
      void load();
    } catch (e) { toast(msg(e), 'alert-circle'); } finally { setBusy(false); }
  };

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <PageTop title={t('pmx.ven.title')} onBack={back} />
      <ScrollView contentContainerStyle={{ paddingBottom: 24 + insets.bottom }} refreshControl={<RefreshControl refreshing={loading} onRefresh={load} tintColor={C.acc} />}>
        <Meta style={{ fontSize: 13.5, paddingHorizontal: 18, marginBottom: 12 }}>{t('pmx.ven.sub')}</Meta>
        {societies.length > 0 && <Btn icon="add" label={t('pmx.ven.add')} onPress={openAdd} style={{ marginHorizontal: 16, marginBottom: 14, minHeight: 48, borderRadius: 14 }} />}
        {!!err && !cards && <EmptyState icon="cloud-offline-outline" title={err} action={t('pmx.retry')} onAction={() => void load()} />}
        {cards && !cards.length && <EmptyState icon="construct-outline" title={t('pmx.ven.none')} body={t('pmx.ven.noneB')} />}
        {(cards ?? []).map((v, i) => (
          <FadeIn key={v.key} delay={Math.min(i, 6) * 40}>
            <View style={s.card}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <Avatar name={v.name} size={44} />
                <View style={{ flex: 1 }}>
                  <Txt w={800} style={{ fontSize: 16 }} numberOfLines={1}>{v.name}</Txt>
                  <Meta numberOfLines={1}>{tx('cat', v.category)}{societies.length > 1 ? ' · ' + v.societies.join(', ') : ''}</Meta>
                  {!!((v.contact && v.contact !== v.name) || v.gstin) && <Meta numberOfLines={1} style={{ fontSize: 12.5 }}>{[v.contact !== v.name && v.contact, v.gstin && t('pmx.ven.gstin', { g: v.gstin })].filter(Boolean).join(' · ')}</Meta>}
                </View>
              </View>
              <View style={s.stats}>
                <Stat n={String(v.open.length)} label={t('pmx.ven.openJobs')} />
                <Stat n={String(v.done30)} label={t('pmx.ven.done30')} />
                <Stat n={v.onTime === null ? '—' : `${v.onTime}%`} label={t('pmx.ven.onTime')} fg={v.onTime !== null && v.onTime < 85 ? C.warn : undefined} />
              </View>
              <View style={s.foot}>
                {v.rating !== null
                  ? <Txt style={{ color: '#E3A008', fontSize: 13 }}>{'★★★★★'.slice(0, Math.round(v.rating))}<Txt style={{ color: C.line, fontSize: 13 }}>{'★★★★★'.slice(Math.round(v.rating))}</Txt></Txt>
                  : null}
                <Meta style={{ flex: 1 }} numberOfLines={1}>{v.rating !== null ? t('pmx.ven.fromRes', { n: one(v.rating) }) : t('pmx.ven.noRatings')}</Meta>
                {v.late > 0 && <Pill tone="bad">{t('pmx.ven.pastN', { n: v.late })}</Pill>}
              </View>
              <View style={s.actions}>
                <Btn variant="ghost" icon="call-outline" label={t('pmx.ven.call')} disabled={!v.phone}
                  onPress={() => void Linking.openURL('tel:' + v.phone.replace(/[^\d+]/g, '')).catch(() => toast(showPhone(v.phone), 'call-outline'))}
                  style={{ flex: 1, minHeight: 42, borderColor: C.line }} textStyle={{ color: C.ink, fontSize: 14 }} />
                <Btn variant="ghost" icon="list-outline" label={t('pmx.ven.jobs')} onPress={() => setJobsOf(v)}
                  style={{ flex: 1, minHeight: 42, borderColor: C.line }} textStyle={{ color: C.ink, fontSize: 14 }} />
              </View>
            </View>
          </FadeIn>
        ))}
        {!!cards?.length && <Meta style={{ fontSize: 11.5, paddingHorizontal: 18, marginTop: 4 }}>{t('pmx.ven.how')}</Meta>}
      </ScrollView>

      <Sheet visible={!!jobsOf} onClose={() => setJobsOf(null)} title={jobsOf ? t('pmx.ven.jobsOf', { name: jobsOf.name }) : ''} sub={jobsOf ? tx('cat', jobsOf.category) : undefined}>
        {jobsOf && !jobsOf.open.length && <Meta style={{ paddingVertical: 16 }}>{t('pmx.ven.noJobs')}</Meta>}
        {jobsOf?.open.map(j => (
          <Pressable key={j.aid + j.ref} accessibilityRole="button" style={({ pressed }) => [s.job, pressed && { opacity: 0.7 }]}
            onPress={() => { setJobsOf(null); router.push({ pathname: '/manage/[aid]/[ref]', params: { aid: j.aid, ref: j.ref } }); }}>
            <View style={{ flex: 1 }}>
              <Txt w={700} style={{ fontSize: 14 }} numberOfLines={2}>{j.title}</Txt>
              <Meta style={{ marginTop: 2 }} numberOfLines={1}>{j.ref} · {j.society} · {tx('status', j.status)}</Meta>
            </View>
            {isLate(j) && <Pill tone="bad">{t('mgr.overdue')}</Pill>}
            <Icon name="chevron-forward" size={18} color={C.ink3} />
          </Pressable>
        ))}
      </Sheet>

      <Sheet visible={adding} onClose={() => setAdding(false)} title={t('pmx.ven.add')}>
        <Label>{t('pmx.ven.person')}</Label>
        <Input value={vName} onChangeText={setVName} maxLength={80} placeholder={t('pmx.ven.personPh')} accessibilityLabel={t('pmx.ven.person')} />
        <Label>{t('pmx.ven.trade')}</Label>
        <Chips items={CATEGORIES.map(c => [c, tx('cat', c)] as const)} value={vCat} onChange={setVCat} />
        <Label>{t('pmx.ven.name')}</Label>
        <Input value={vCompany} onChangeText={setVCompany} maxLength={80} placeholder={t('pmx.ven.namePh')} accessibilityLabel={t('pmx.ven.name')} />
        <Label>{t('pmx.ven.gst')}</Label>
        <Input value={vGst} onChangeText={g => setVGst(g.toUpperCase())} maxLength={17} autoCapitalize="characters" autoCorrect={false}
          placeholder={t('pmx.ven.gstPh')} accessibilityLabel={t('pmx.ven.gst')} />
        <Meta style={{ fontSize: 12, marginTop: 6 }}>{t('pmx.ven.gstHint')}</Meta>
        <Label>{t('pmx.ven.phone')}</Label>
        <Input value={vPhone} onChangeText={setVPhone} keyboardType="phone-pad" maxLength={16} placeholder={t('pmx.ven.phonePh')} accessibilityLabel={t('pmx.ven.phone')} />
        <Label>{t('pmx.ven.alt')}</Label>
        <Input value={vAlt} onChangeText={setVAlt} keyboardType="phone-pad" maxLength={16} placeholder={t('pmx.ven.altPh')} accessibilityLabel={t('pmx.ven.alt')} />
        <Label>{t('pmx.ven.email')}</Label>
        <Input value={vEmail} onChangeText={setVEmail} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} maxLength={120}
          placeholder={t('pmx.ven.emailPh')} accessibilityLabel={t('pmx.ven.email')} />
        {societies.length > 1 && <>
          <Label>{t('pm.log.society')}</Label>
          <Chips items={societies.map(so => [so.id, so.short] as const)} value={vSoc} onChange={setVSoc} />
        </>}
        <Btn full icon="add" label={busy ? t('pmx.saving') : t('pmx.ven.add')} disabled={busy} onPress={() => void save()} style={{ marginHorizontal: 0, marginTop: 18, minHeight: 50 }} />
      </Sheet>
    </View>
  );
}

function Stat({ n, label, fg }: { n: string; label: string; fg?: string }) {
  return (
    <View style={s.stat}>
      <Txt w={800} style={{ fontSize: 19, color: fg ?? C.ink }}>{n}</Txt>
      <Txt w={600} style={{ fontSize: 11, color: C.ink2, textAlign: 'center' }} numberOfLines={2}>{label}</Txt>
    </View>
  );
}

const s = StyleSheet.create({
  card: { marginHorizontal: 16, marginBottom: 12, backgroundColor: '#fff', borderRadius: 22, borderWidth: 1, borderColor: C.line, padding: 16,
    shadowColor: '#2A1A6E', shadowOpacity: 0.05, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 1 },
  stats: { flexDirection: 'row', gap: 8, marginTop: 14 },
  stat: { flex: 1, alignItems: 'center', paddingVertical: 10, borderRadius: 14, borderWidth: 1, borderColor: C.line, backgroundColor: C.bg },
  foot: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 12, paddingTop: 12, borderTopWidth: 1, borderTopColor: C.line },
  actions: { flexDirection: 'row', gap: 10, marginTop: 12 },
  job: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line },
});
