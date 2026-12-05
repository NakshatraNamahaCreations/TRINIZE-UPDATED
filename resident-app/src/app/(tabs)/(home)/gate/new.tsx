import { useRouter } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Chips, Label } from '@/components/Chips';
import { useUI } from '@/components/Overlay';
import { Btn, Header, Icon, Input, Meta, Screen, Txt } from '@/components/ui';
import { useT } from '@/i18n';
import { ApiError } from '@/lib/api';
import { createPass, PARTNERS, type VisitorType } from '@/lib/gate';
import { C } from '@/theme';

type PassType = Exclude<VisitorType, 'Emergency'>;
const TYPES: PassType[] = ['Guest', 'Cab', 'Delivery', 'Vendor', 'Staff'];
/** the last "Delivery from" choice: a company not in the list, typed in */
const OTHER = 'Other';

/** which day: 0 = today, 1 = tomorrow … 13, or the whole week ahead */
type Day = number | 'week';
const DAYS = 14, STEP = 30, LAST = 23 * 60 + 30; // times move in half hours, up to 11:30 PM

/** midnight at the start of the day `offset` days from today */
const dayStart = (offset: number) => { const d = new Date(); d.setDate(d.getDate() + offset); d.setHours(0, 0, 0, 0); return d; };
/** the next half hour from now, in minutes after midnight ("4:10 PM" → 4:30 PM) */
const nextSlot = () => { const n = new Date(); return Math.min(LAST, Math.ceil((n.getHours() * 60 + n.getMinutes() + 1) / STEP) * STEP); };
const clock = (min: number) => { const h = Math.floor(min / 60), m = min % 60; return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
const dateLabel = (d: Date) => d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });

/** the pass's window: the chosen day (all of it, or between two times), or from now to the end of the week ahead */
function windowOf(day: Day, timed: boolean, fromMin: number, toMin: number): [Date, Date] {
  const now = new Date();
  if (day === 'week') { const end = dayStart(6); end.setHours(23, 59, 0, 0); return [now, end]; }
  const base = dayStart(day);
  if (!timed) { const until = new Date(base); until.setHours(23, 59, 0, 0); return [day === 0 ? now : base, until]; }
  return [new Date(base.getTime() + fromMin * 60_000), new Date(base.getTime() + toMin * 60_000)];
}

/** Pre-approve someone: they get a pass that opens the gate without the guard having to ask. */
export default function NewPass() {
  const router = useRouter();
  const { t, tx } = useT();
  const { toast } = useUI();
  const [type, setType] = useState<PassType>('Guest');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [vehicle, setVehicle] = useState('');
  const [people, setPeople] = useState(1);
  const [partner, setPartner] = useState<string | null>(null);
  const [otherCompany, setOtherCompany] = useState('');
  const [day, setDay] = useState<Day>(0);
  const [timed, setTimed] = useState(false);
  const [from, setFrom] = useState(() => Math.max(10 * 60, nextSlot()));
  const [to, setTo] = useState(() => Math.min(LAST, Math.max(10 * 60, nextSlot()) + 2 * 60));
  // today can't start in the past, and the visit always ends after it starts
  const fromMin = day === 0 ? Math.max(from, nextSlot()) : from;
  const toMin = Math.min(LAST, Math.max(to, fromMin + STEP));
  const [validFrom, validUntil] = windowOf(day, timed, fromMin, toMin);
  const when = day === 'week' ? `${dateLabel(validFrom)} – ${dateLabel(validUntil)}`
    : `${dateLabel(dayStart(day))} · ${timed ? `${clock(fromMin)} – ${clock(toMin)}` : t('gate.new.anyTime')}`;
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);

  const delivery = type === 'Delivery';
  // the name and mobile number are needed for every visitor, so the guard always knows who is coming and can call them
  const who = name.trim();
  const phoneOk = /^[6-9]\d{9}$/.test(phone);
  // a delivery says which company: one of the usual ones, or "Other" with the company typed in
  const other = partner === OTHER;
  const company = other ? otherCompany.trim() : partner ?? '';
  const companyOk = !delivery || (other ? company.length >= 2 : !!partner);
  const ok = who.length >= 2 && phoneOk && companyOk;

  const submit = async () => {
    setTried(true);
    if (!ok || busy) return;
    setBusy(true);
    try {
      const v = await createPass({ visitorType: type, name: who, phone, vehicle: vehicle.trim() || undefined, people, partner: delivery ? company : undefined,
        validFrom: validFrom.toISOString(), validUntil: validUntil.toISOString() });
      router.replace(`/gate/${v.id}`);
    } catch (e) {
      toast(e instanceof ApiError ? e.message : t('live.failed'), 'alert-circle');
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
      <Screen header={<Header back="/gate" title={t('gate.preapprove')} />}>
        <View style={{ paddingHorizontal: 14 }}>
          <Meta style={{ marginTop: 12 }}>{t('gate.new.intro')}</Meta>
          <Label>{t('gate.new.who')}</Label>
          <Chips items={TYPES.map(k => [k, tx('vtype', k)] as const)} value={type} onChange={setType} />

          {delivery && <>
            <Label>{t('gate.new.partner')}</Label>
            <Chips items={[...PARTNERS.map(p => [p, p] as const), [OTHER, t('gate.new.other')] as const]} value={partner} onChange={setPartner} />
            {other && (
              <Input value={otherCompany} onChangeText={setOtherCompany} placeholder={t('gate.new.companyPh')} maxLength={40} accessibilityLabel={t('gate.new.company')} style={{ marginTop: 8 }} />
            )}
            {tried && !companyOk && <Txt style={{ fontSize: 12, color: C.bad, marginTop: 4 }}>{t(other ? 'gate.new.needCompany' : 'gate.new.needPartner')}</Txt>}
          </>}

          <Label>{t('gate.new.name')}</Label>
          <Input value={name} onChangeText={setName} placeholder={delivery ? t('gate.new.namePhDelivery') : t('gate.new.namePh')} maxLength={80} accessibilityLabel={t('gate.new.name')} />
          {tried && who.length < 2 && <Txt style={{ fontSize: 12, color: C.bad, marginTop: 4 }}>{t('gate.new.needName')}</Txt>}

          <Label>{t('gate.new.phone')}</Label>
          <Input value={phone} onChangeText={v => setPhone(v.replace(/\D/g, '').slice(0, 10))} keyboardType="number-pad" placeholder={t('gate.new.phonePh')} accessibilityLabel={t('gate.new.phone')} />
          {tried && !phoneOk && <Txt style={{ fontSize: 12, color: C.bad, marginTop: 4 }}>{t(phone.length ? 'gate.new.badPhone' : 'gate.new.needPhone')}</Txt>}

          {!delivery && <>
            <Label>{t('gate.new.people')}</Label>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
              <Pressable onPress={() => setPeople(n => Math.max(1, n - 1))} accessibilityLabel={t('gate.new.fewer')} hitSlop={8} style={stepBtn}><Icon name="remove" size={18} color={C.acc} /></Pressable>
              <Txt w={800} style={{ fontSize: 17, minWidth: 24, textAlign: 'center' }}>{people}</Txt>
              <Pressable onPress={() => setPeople(n => Math.min(20, n + 1))} accessibilityLabel={t('gate.new.more')} hitSlop={8} style={stepBtn}><Icon name="add" size={18} color={C.acc} /></Pressable>
            </View>
            <Label>{t('gate.new.vehicle')}</Label>
            <Input value={vehicle} onChangeText={setVehicle} autoCapitalize="characters" placeholder="KA 01 AB 1234" maxLength={16} accessibilityLabel={t('gate.new.vehicle')} />
          </>}

          <Label>{t('gate.new.date')}</Label>
          {/* the next two weeks, one pill per day; the last pill keeps the "any day this week" pass */}
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -14 }} contentContainerStyle={{ gap: 7, paddingHorizontal: 14 }}>
            {[...Array.from({ length: DAYS }, (_, i): Day => i), 'week' as Day].map(d => {
              const on = d === day;
              const top = d === 'week' ? t('gate.new.week') : d === 0 ? t('gate.new.today') : d === 1 ? t('gate.new.tomorrow') : dayStart(d).toLocaleDateString('en-IN', { weekday: 'short' });
              const sub = d === 'week' ? '' : dayStart(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
              return (
                <Pressable key={String(d)} onPress={() => setDay(d)} accessibilityRole="radio" accessibilityState={{ selected: on }} accessibilityLabel={sub ? `${top} ${sub}` : top}
                  style={[w.pill, on && w.on, d === 'week' && { justifyContent: 'center' }]}>
                  <Txt w={700} style={{ fontSize: 12.5, color: on ? '#fff' : C.ink }}>{top}</Txt>
                  {!!sub && <Txt style={{ fontSize: 11, color: on ? 'rgba(255,255,255,.85)' : C.ink3, marginTop: 1 }}>{sub}</Txt>}
                </Pressable>
              );
            })}
          </ScrollView>

          {day !== 'week' && <>
            <Label>{t('gate.new.time')}</Label>
            <Chips items={[['any', t('gate.new.anyTime')], ['set', t('gate.new.setTime')]] as const} value={timed ? 'set' : 'any'} onChange={k => setTimed(k === 'set')} />
            {timed && (
              <View style={{ flexDirection: 'row', gap: 10, marginTop: 10 }}>
                <TimeBox label={t('gate.new.from')} value={fromMin} min={day === 0 ? nextSlot() : 0} max={LAST - STEP} onChange={setFrom} earlier={t('gate.new.earlier')} later={t('gate.new.later')} />
                <TimeBox label={t('gate.new.to')} value={toMin} min={fromMin + STEP} max={LAST} onChange={setTo} earlier={t('gate.new.earlier')} later={t('gate.new.later')} />
              </View>
            )}
          </>}

          {/* exactly when the pass works, so there's no guessing at the gate */}
          <View style={w.summary}>
            <Icon name="time-outline" size={16} color={C.acc} style={{ marginTop: 1 }} />
            <View style={{ flex: 1 }}>
              <Txt w={700} style={{ fontSize: 12.5, color: C.ink }}>{t('gate.new.validFor', { when })}</Txt>
              {/* "30 minutes before" only means something when a time is set; for "Any time" it contradicted itself (test report B26) */}
              <Txt style={{ fontSize: 12, color: C.ink2, marginTop: 2 }}>{t(timed ? 'gate.new.early' : 'gate.new.allDay')}</Txt>
            </View>
          </View>

          <Btn full icon="qr-code-outline" label={busy ? t('gate.new.making') : t('gate.new.make')} onPress={submit} disabled={busy} style={{ marginTop: 20 }} />
        </View>
      </Screen>
    </KeyboardAvoidingView>
  );
}

/** a time with − / + buttons that move it half an hour, never past `min` or `max` */
function TimeBox({ label, value, min, max, onChange, earlier, later }: { label: string; value: number; min: number; max: number; onChange: (m: number) => void; earlier: string; later: string }) {
  const down = value - STEP >= min, up = value + STEP <= max;
  return (
    <View style={w.time}>
      <Txt w={700} style={{ fontSize: 11.5, color: C.ink3 }}>{label}</Txt>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 6 }}>
        <Pressable onPress={() => down && onChange(value - STEP)} disabled={!down} accessibilityRole="button" accessibilityLabel={`${label} ${earlier}`} hitSlop={8} style={[stepBtn, w.small, !down && { opacity: 0.35 }]}><Icon name="remove" size={16} color={C.acc} /></Pressable>
        <Txt w={800} style={{ fontSize: 15 }}>{clock(value)}</Txt>
        <Pressable onPress={() => up && onChange(value + STEP)} disabled={!up} accessibilityRole="button" accessibilityLabel={`${label} ${later}`} hitSlop={8} style={[stepBtn, w.small, !up && { opacity: 0.35 }]}><Icon name="add" size={16} color={C.acc} /></Pressable>
      </View>
    </View>
  );
}

const w = StyleSheet.create({
  pill: { minWidth: 64, paddingVertical: 8, paddingHorizontal: 12, borderRadius: 14, backgroundColor: '#fff', borderWidth: 1, borderColor: C.line, alignItems: 'center' },
  on: { backgroundColor: C.acc, borderColor: C.acc },
  time: { flex: 1, backgroundColor: '#fff', borderWidth: 1, borderColor: C.line, borderRadius: 14, padding: 10 },
  small: { width: 34, height: 34, borderRadius: 10 },
  summary: { flexDirection: 'row', gap: 8, alignItems: 'flex-start', marginTop: 14, backgroundColor: C.accBg, borderRadius: 12, padding: 11 },
});

const stepBtn = { width: 40, height: 40, borderRadius: 12, borderWidth: 1, borderColor: C.accBorder, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' } as const;
