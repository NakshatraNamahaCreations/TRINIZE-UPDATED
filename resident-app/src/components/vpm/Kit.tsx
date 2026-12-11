import { useRouter } from 'expo-router';
import type { ReactNode } from 'react';
import { KeyboardAvoidingView, Modal, Pressable, ScrollView, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ModalToast } from '@/components/Overlay';
import { FadeIn, Icon, Meta, Txt, type IconName } from '@/components/ui';
import { useT, type Key } from '@/i18n';
import { useHub } from '@/lib/vpmHub';
import { groupAlerts, type Society, type Status, type Tat } from '@/lib/vpm';
import { TatBadge, tatWords } from './Tat';
import { C } from '@/theme';

/* The property manager's app, as one kit: the tab headers, a bottom sheet, avatars, the request card and the
   words a request's state is said in — so the five tabs and the screens they open look and read the same. */

type T = ReturnType<typeof useT>['t'];

/** an icon for the kind of job */
export const CATEGORY_ICON: Record<string, IconName> = {
  Electrical: 'flash-outline', Plumbing: 'water-outline', Lifts: 'swap-vertical-outline', Sanitation: 'trash-outline', HVAC: 'snow-outline',
  'Pest control': 'bug-outline', Appliance: 'hardware-chip-outline', Security: 'shield-checkmark-outline', 'General maintenance': 'construct-outline',
};

export const initials = (n: string) => n.split(/\s+/).filter(w => /^[A-Za-zऀ-෿]/.test(w)).slice(0, 2).map(w => w[0]!.toUpperCase()).join('') || '?';
/** a soft colour per person, the same every time for the same name */
const TINTS: [string, string][] = [['#E8F3DF', '#3F6B1F'], ['#FDEBDD', '#9A4A12'], ['#EFEAFE', '#6D28D9'], ['#E3F3FC', '#0369A1'], ['#FCE7F3', '#BE185D'], ['#F5EEDC', '#8A6116']];
const tintOf = (name: string) => TINTS[[...name].reduce((a, ch) => a + ch.charCodeAt(0), 0) % TINTS.length]!;

export function Avatar({ name, size = 40 }: { name: string; size?: number }) {
  const [bg, fg] = tintOf(name);
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }}>
      <Txt w={800} style={{ color: fg, fontSize: size * 0.36 }}>{initials(name)}</Txt>
    </View>
  );
}

/** A tab's own header: its big title, the bell (with a dot for unread alerts) and the manager's initials (their profile). */
export function TabTop({ title }: { title: string }) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { t } = useT();
  const { me, alerts } = useHub();
  const unread = groupAlerts(alerts).filter(a => !a.read).length; // repeated reminders count once (test report B17)
  return (
    <View style={[s.top, { paddingTop: insets.top + 12 }]}>
      <Txt w={800} style={s.topTitle} numberOfLines={1} accessibilityRole="header">{title}</Txt>
      <Pressable onPress={() => router.push('/manage/search')} hitSlop={8} accessibilityRole="button" accessibilityLabel={t('pmx.s.open')}
        style={({ pressed }) => [s.bell, pressed && { opacity: 0.7 }]}>
        <Icon name="search" size={20} color={C.ink} />
      </Pressable>
      <Pressable onPress={() => router.push('/manage/notifications')} hitSlop={8} accessibilityRole="button"
        accessibilityLabel={unread ? t('pm.bellN', { n: unread }) : t('header.notifications')} style={({ pressed }) => [s.bell, pressed && { opacity: 0.7 }]}>
        <Icon name="notifications-outline" size={21} color={C.ink} />
        {unread > 0 && <View style={s.bellDot} />}
      </Pressable>
      <Pressable onPress={() => router.push('/manage/profile')} hitSlop={8} accessibilityRole="button" accessibilityLabel={t('mgr.p.open')}>
        <Avatar name={me?.user.name ?? ''} size={36} />
      </Pressable>
    </View>
  );
}

/** An inner page's header: back, a centred title, and something small on the right (a number, a date). */
export function PageTop({ title, right, onBack, children }: { title: string; right?: string; onBack: () => void; children?: ReactNode }) {
  const insets = useSafeAreaInsets();
  const { t } = useT();
  return (
    <View style={[s.page, { paddingTop: insets.top + 8 }]}>
      <Pressable onPress={onBack} hitSlop={12} accessibilityRole="button" accessibilityLabel={t('common.back')} style={s.back}>
        <Icon name="chevron-back" size={24} color={C.ink} />
      </Pressable>
      {children ?? <Txt w={800} style={s.pageTitle} numberOfLines={1} accessibilityRole="header">{title}</Txt>}
      <View style={s.pageRight}>{!!right && <Txt w={700} style={{ fontSize: 13, color: C.ink3 }} numberOfLines={1}>{right}</Txt>}</View>
    </View>
  );
}

/** A card that slides up from the bottom, for a short form or a choice. */
export function Sheet({ visible, onClose, title, sub, children }: { visible: boolean; onClose: () => void; title: string; sub?: string; children: ReactNode }) {
  const insets = useSafeAreaInsets();
  const { t } = useT();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
        <View style={s.veil}>
          <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel={t('common.close')} />
          <View style={[s.sheet, { paddingBottom: 16 + insets.bottom }]} accessibilityViewIsModal>
            <View style={s.handle} />
            <View style={s.sheetHead}>
              <Txt w={800} style={{ fontSize: 19, flex: 1 }} accessibilityRole="header">{title}</Txt>
              <Pressable onPress={onClose} hitSlop={12} accessibilityRole="button" accessibilityLabel={t('common.close')}><Icon name="close" size={24} color={C.ink} /></Pressable>
            </View>
            {!!sub && <Meta style={{ marginTop: 4, fontSize: 13 }}>{sub}</Meta>}
            <ScrollView style={{ marginTop: 10 }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>{children}</ScrollView>
          </View>
        </View>
      </KeyboardAvoidingView>
      <ModalToast />
    </Modal>
  );
}

/** A big tick box for a task. */
export function Check({ on, onPress, label }: { on: boolean; onPress: () => void; label: string }) {
  return (
    <Pressable onPress={onPress} hitSlop={8} accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={label}
      style={[s.check, on && { backgroundColor: C.acc, borderColor: C.acc }]}>
      {on && <Icon name="checkmark" size={16} color="#fff" />}
    </Pressable>
  );
}

/** A white card: the kit's one surface. */
export const Panel = ({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) => <View style={[s.panel, style]}>{children}</View>;

/** "Needs you now" and section titles: big, with an optional link on the right */
export function Head({ title, right, onRight, count }: { title: string; right?: string; onRight?: () => void; count?: number }) {
  return (
    <View style={s.head}>
      <Txt w={800} style={{ fontSize: 17.5, flex: 1 }} accessibilityRole="header">{title}</Txt>
      {count !== undefined && <View style={s.count}><Txt w={800} style={{ fontSize: 12, color: C.ink2 }}>{count}</Txt></View>}
      {!!right && <Pressable onPress={onRight} hitSlop={10} accessibilityRole="button"><Txt w={700} style={{ fontSize: 14, color: C.acc }}>{right}</Txt></Pressable>}
    </View>
  );
}

/* ---------- the words for time ---------- */
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** '9:04 AM' */
export const clockOf = (d: Date) => `${d.getHours() % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')} ${d.getHours() < 12 ? 'AM' : 'PM'}`;
/** '15 min ago', '2 h ago', 'Yesterday, 6:30 PM', '2 days ago', '19 Nov' */
export function ago(iso: string, t: T) {
  const d = new Date(iso), m = Math.max(0, Math.round((Date.now() - d.getTime()) / 60000));
  if (m < 1) return t('pm.t.now');
  if (m < 60) return t('pm.t.minAgo', { n: m });
  // whole 24-hour days, the same count the resident app shows: calendar days plus one made one request "raised 6 days
  // ago" for the resident and "7 days" for the manager at the same moment (test report B16)
  if (m < 1440) return t('pm.t.hAgo', { n: Math.floor(m / 60) });
  const days = Math.floor(m / 1440);
  if (days === 1) return t('pm.t.yesterday', { time: clockOf(d) });
  return days <= 6 ? t('pm.t.daysAgo', { n: days }) : `${d.getDate()} ${MON[d.getMonth()]}`;
}
/** how long something has been open: '40 min', '15 h', '3 days' */
export function span(iso: string, t: T) {
  const m = Math.max(1, Math.round((Date.now() - Date.parse(iso)) / 60000));
  if (m < 60) return t('pm.t.min', { n: m });
  if (m < 48 * 60) return t('pm.t.h', { n: Math.round(m / 60) });
  return t('pm.t.days', { n: Math.floor(m / 1440) });
}

/** how a society is doing, from its own numbers: late requests and open emergencies first */
export function health(so: Pick<Society, 'emergencies' | 'overdue' | 'fresh'>): { key: Key; icon: IconName; fg: string; bg: string; rank: number } {
  if (so.emergencies > 0 || so.overdue >= 2) return { key: 'pm.soc.atRisk', icon: 'warning-outline', fg: C.bad, bg: C.badBg, rank: 0 };
  if (so.overdue === 1 || so.fresh >= 3) return { key: 'pm.soc.watch', icon: 'eye-outline', fg: '#9A6700', bg: '#FDF3DC', rank: 1 };
  return { key: 'pm.soc.onTrack', icon: 'checkmark-circle-outline', fg: C.good, bg: C.goodBg, rank: 2 };
}

/* ---------- a request's state, in plain words ---------- */
type Req = { status: Status; slaDueAt: string; createdAt?: string; priority: string; timeline?: { status: Status; at: string }[] };
const DONE: Status[] = ['Resolved', 'Closed'];
export const isOpen = (r: { status: Status }) => !DONE.includes(r.status);
/** past its response time, the same rule as the server's "overdue" */
export const isLate = (r: Req) => isOpen(r) && r.status !== 'On Hold' && Date.parse(r.slaDueAt) < Date.now();
/** what needs the manager first: an emergency, not picked up yet, or past its response time */
export const actNow = (r: Req) => isOpen(r) && (r.priority === 'Emergency' || r.status === 'Submitted' || isLate(r));

/**
 * A request's status in the same words the resident sees (test report B12: one request read "Assigned" to the resident,
 * "On visit plan" in this list and "With vendor" on its own page). Being on a visit plan is said beside the status,
 * never in its place.
 */
export function statusWord(r: Req, onVisit = false): { key: Key; fg: string; extra?: Key } {
  const extra: Key | undefined = onVisit && isOpen(r) ? 'pm.w.onVisit' : undefined;
  const key = ('status.' + r.status) as Key;
  switch (r.status) {
    case 'Resolved': case 'Closed': return { key, fg: C.good };
    case 'Submitted': return { key, fg: C.acc, extra };
    case 'Assigned': return { key, fg: '#9A6700', extra };
    case 'On Hold': return { key, fg: C.ink2, extra };
    default: return { key, fg: C.warn, extra };
  }
}
/** the line under a request: past its target, due soon, or how long it has been open */
export function slaLine(r: Req, t: T): { text: string; fg: string; alarm: boolean } {
  if (!isOpen(r)) {
    const at = [...(r.timeline ?? [])].reverse().find(e => DONE.includes(e.status))?.at;
    return { text: at ? t('pm.sla.fixed', { when: ago(at, t) }) : t('pm.w.fixed'), fg: C.good, alarm: false };
  }
  const open = r.createdAt ? span(r.createdAt, t) : null;
  if (isLate(r)) return { text: open ? t('pm.sla.lateFor', { open }) : t('pm.sla.late'), fg: C.bad, alarm: true };
  const left = Math.round((Date.parse(r.slaDueAt) - Date.now()) / 60000);
  if (r.status !== 'On Hold' && left <= 60) return { text: t('pm.sla.dueIn', { n: Math.max(1, left) }), fg: C.warn, alarm: true };
  return { text: open ? t('pm.sla.open', { open }) : '', fg: C.ink3, alarm: false };
}

/** One request in a list: what kind of job, the title, where, its state, and its time line. */
export function ReqCard({ category, title, where, word, sla, onPress, index = 0, status, tat }: {
  category: string; title: string; where: string; word?: { key: Key; fg: string; extra?: Key }; sla: { text: string; fg: string; alarm: boolean }; onPress: () => void; index?: number;
  /** the complaint TAT badge (components/vpm/Tat.tsx): shown when both are given and the server sent `tat` */
  status?: Status; tat?: Tat | null;
}) {
  const { t } = useT();
  const late = sla.fg === C.bad;
  return (
    <FadeIn delay={Math.min(index, 8) * 40}>
      <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`${title}. ${where}. ${word ? t(word.key) + '. ' + (word.extra ? t(word.extra) + '. ' : '') : ''}${sla.text}${status && tat ? '. ' + tatWords(tat, status, t) : ''}`}
        style={({ pressed }) => [s.req, pressed && { opacity: 0.85, transform: [{ scale: 0.99 }] }]}>
        <View style={[s.reqIc, late ? { backgroundColor: C.badBg, borderColor: '#F7CFCB' } : null]}>
          <Icon name={CATEGORY_ICON[category] ?? 'construct-outline'} size={21} color={late ? C.bad : C.acc} />
        </View>
        <View style={{ flex: 1 }}>
          <Txt w={800} style={{ fontSize: 15, lineHeight: 20 }} numberOfLines={2}>{title}</Txt>
          <Meta style={{ marginTop: 2, fontSize: 13 }} numberOfLines={1}>{where}</Meta>
          {!!word && <Txt w={700} style={{ fontSize: 13, color: word.fg, marginTop: 4 }}>{t(word.key)}{word.extra ? <Txt w={700} style={{ fontSize: 13, color: C.acc }}>{' · ' + t(word.extra)}</Txt> : null}</Txt>}
          {!!sla.text && (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 3 }}>
              {sla.alarm && <Icon name="alarm-outline" size={13} color={sla.fg} />}
              <Txt w={700} style={{ fontSize: 12.5, color: sla.fg }}>{sla.text}</Txt>
            </View>
          )}
          {!!status && <TatBadge tat={tat} status={status} style={{ marginTop: 5 }} />}
        </View>
        <Icon name="chevron-forward" size={18} color={C.ink3} />
      </Pressable>
    </FadeIn>
  );
}

/** A small round-cornered tag: "At risk", "On site now", "Urgent". */
export function Tag({ icon, label, fg, bg }: { icon?: IconName; label: string; fg: string; bg: string }) {
  return (
    <View style={[s.tag, { backgroundColor: bg }]}>
      {icon && <Icon name={icon} size={13} color={fg} />}
      <Txt w={700} style={{ fontSize: 12.5, color: fg }}>{label}</Txt>
    </View>
  );
}

/** A labelled choice in a sheet: a radio card */
export function Option({ on, title, sub, badge, onPress }: { on: boolean; title: string; sub?: string; badge?: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="radio" accessibilityState={{ selected: on }} style={[s.opt, on && s.optOn]}>
      <View style={[s.radio, on && { borderColor: C.acc }]}>{on && <View style={s.radioIn} />}</View>
      <View style={{ flex: 1 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <Txt w={700} style={{ fontSize: 15 }}>{title}</Txt>
          {!!badge && <View style={s.badge}><Txt w={700} style={{ fontSize: 11, color: C.acc }}>{badge}</Txt></View>}
        </View>
        {!!sub && <Meta style={{ marginTop: 2, fontSize: 12.5 }}>{sub}</Meta>}
      </View>
    </Pressable>
  );
}

export const kit = StyleSheet.create({
  /** the space under the last card, above the tab bar */
  end: { height: 28 },
  label: { fontSize: 14, marginTop: 14, marginBottom: 8 },
});

const s = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 18, paddingBottom: 12, backgroundColor: C.bg },
  topTitle: { flex: 1, fontSize: 24, letterSpacing: -0.3 },
  bell: { width: 44, height: 44, borderRadius: 14, backgroundColor: '#fff', borderWidth: 1, borderColor: C.line, alignItems: 'center', justifyContent: 'center' },
  bellDot: { position: 'absolute', top: 9, right: 10, width: 9, height: 9, borderRadius: 5, backgroundColor: C.red, borderWidth: 1.5, borderColor: '#fff' },
  page: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingBottom: 10, backgroundColor: C.bg },
  back: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  pageTitle: { flex: 1, fontSize: 17, textAlign: 'center' },
  pageRight: { minWidth: 40, alignItems: 'flex-end', paddingRight: 6 },
  veil: { flex: 1, backgroundColor: 'rgba(16,12,40,.45)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: '#fff', borderTopLeftRadius: 26, borderTopRightRadius: 26, paddingHorizontal: 18, paddingTop: 8, maxHeight: '88%' },
  handle: { alignSelf: 'center', width: 40, height: 5, borderRadius: 3, backgroundColor: C.line, marginBottom: 12 },
  sheetHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  check: { width: 28, height: 28, borderRadius: 8, borderWidth: 2, borderColor: C.accBorder, alignItems: 'center', justifyContent: 'center', backgroundColor: '#fff' },
  panel: { marginHorizontal: 16, marginBottom: 12, backgroundColor: '#fff', borderRadius: 20, borderWidth: 1, borderColor: C.line, padding: 16,
    shadowColor: '#2A1A6E', shadowOpacity: 0.05, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 1 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 18, marginTop: 14, marginBottom: 10 },
  count: { minWidth: 26, height: 22, borderRadius: 11, paddingHorizontal: 7, backgroundColor: C.dimBg, alignItems: 'center', justifyContent: 'center' },
  req: { flexDirection: 'row', alignItems: 'center', gap: 14, marginHorizontal: 16, marginBottom: 10, backgroundColor: '#fff', borderRadius: 20, borderWidth: 1, borderColor: C.line, padding: 14,
    shadowColor: '#2A1A6E', shadowOpacity: 0.05, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 1 },
  reqIc: { width: 46, height: 46, borderRadius: 14, backgroundColor: C.accBg, borderWidth: 1, borderColor: C.accBorder, alignItems: 'center', justifyContent: 'center' },
  tag: { flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 10, paddingHorizontal: 9, paddingVertical: 5, alignSelf: 'flex-start' },
  opt: { flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1.5, borderColor: C.line, borderRadius: 16, padding: 14, marginBottom: 10, backgroundColor: '#fff' },
  optOn: { borderColor: C.acc, backgroundColor: '#F8F5FF' },
  radio: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: C.ink3, alignItems: 'center', justifyContent: 'center' },
  radioIn: { width: 11, height: 11, borderRadius: 6, backgroundColor: C.acc },
  badge: { backgroundColor: C.accBg, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2 },
});
