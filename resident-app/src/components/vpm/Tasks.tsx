import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Chips, Label } from '@/components/Chips';
import { Tag } from '@/components/vpm/Kit';
import { Btn, Input, Meta, Txt } from '@/components/ui';
import { useT, type Key } from '@/i18n';
import { addDays, dayMonth, MON, weekdayOf } from '@/lib/manager';
import type { Note, TaskPriority } from '@/lib/vpm';
import { C } from '@/theme';

/* The manager's tasks: each may have a day it is due, a priority and the request it is about. Grouped the way a
   day is worked through — overdue, today, coming up, and some time. */

type T = ReturnType<typeof useT>['t'];
export type TaskGroup = 'overdue' | 'today' | 'soon' | 'later';
export const GROUPS: TaskGroup[] = ['overdue', 'today', 'soon', 'later'];
const PRI_RANK: Record<TaskPriority, number> = { High: 0, Normal: 1, Low: 2 };

export const groupOf = (n: Pick<Note, 'due'>, today: string): TaskGroup =>
  !n.due ? 'later' : n.due < today ? 'overdue' : n.due === today ? 'today' : 'soon';

/** overdue first, then today, then by the day due, the important ones first within a day; undated last, newest first */
export function sortTasks<N extends Note>(list: N[], today: string): N[] {
  const g = (n: N) => GROUPS.indexOf(groupOf(n, today));
  return [...list].sort((a, b) => g(a) - g(b) || (a.due ?? '').localeCompare(b.due ?? '')
    || PRI_RANK[a.priority ?? 'Normal'] - PRI_RANK[b.priority ?? 'Normal'] || Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

/** 'Today', 'Tomorrow', 'Tue 9 Dec', 'Overdue · 3 Dec' */
export function dueLabel(due: string, today: string, t: T) {
  const day = `${t(('vpm.dy.' + weekdayOf(due)) as Key)} ${dayMonth(due)}`;
  if (due < today) return t('pmx.task.overdue', { day: dayMonth(due) });
  if (due === today) return t('vpm.today');
  if (due === addDays(today, 1)) return t('pm.tomorrow');
  return day;
}

/** the line under a task: society, when it is due, its priority and the request it is about */
export function TaskMeta({ n, society, today, onRef }: { n: Note; society?: string; today: string; onRef?: (ref: string) => void }) {
  const { t } = useT();
  const late = !!n.due && n.due < today;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6, marginTop: 4 }}>
      {!!society && <Meta>{society}</Meta>}
      {!!n.due && <Tag icon={late ? 'alert-circle-outline' : 'calendar-outline'} label={dueLabel(n.due, today, t)} fg={late ? C.bad : C.ink2} bg={late ? C.badBg : C.dimBg} />}
      {n.priority === 'High' && <Tag icon="flag" label={t('pmx.task.high')} fg={C.bad} bg={C.badBg} />}
      {n.priority === 'Low' && <Tag label={t('pmx.task.low')} fg={C.ink2} bg={C.dimBg} />}
      {!!n.issueRef && (
        <Pressable onPress={() => onRef?.(n.issueRef!)} disabled={!onRef} hitSlop={6} accessibilityRole="link">
          <Tag icon="link-outline" label={n.issueRef} fg={C.acc} bg={C.accBg} />
        </Pressable>
      )}
    </View>
  );
}

/** a month at a time, from this month on: past days can't be picked. Days are 'YYYY-MM-DD', like everything else here. */
function MonthPicker({ today, value, onPick }: { today: string; value: string | null; onPick: (day: string) => void }) {
  const { t } = useT();
  const first = (day: string) => day.slice(0, 8) + '01';
  const [month, setMonth] = useState(first(value && value >= today ? value : today));
  const y = Number(month.slice(0, 4)), m = Number(month.slice(5, 7));
  const shift = (n: number) => { const d = new Date(Date.UTC(y, m - 1 + n, 1)); setMonth(d.toISOString().slice(0, 10)); };
  const length = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const lead = weekdayOf(month);
  const cells: (string | null)[] = [...Array<null>(lead).fill(null), ...Array.from({ length }, (_, i) => addDays(month, i))];
  while (cells.length % 7) cells.push(null);
  const canBack = month > first(today);
  return (
    <View style={cal.box}>
      <View style={cal.head}>
        <Pressable onPress={() => shift(-1)} disabled={!canBack} hitSlop={8} accessibilityRole="button" accessibilityLabel={t('pmx.task.prevMonth')} style={{ opacity: canBack ? 1 : 0.3 }}>
          <Ionicons name="chevron-back" size={20} color={C.ink} />
        </Pressable>
        <Txt w={700} style={{ fontSize: 14, color: C.ink }}>{`${MON[m - 1]} ${y}`}</Txt>
        <Pressable onPress={() => shift(1)} hitSlop={8} accessibilityRole="button" accessibilityLabel={t('pmx.task.nextMonth')}>
          <Ionicons name="chevron-forward" size={20} color={C.ink} />
        </Pressable>
      </View>
      <View style={cal.row}>
        {[0, 1, 2, 3, 4, 5, 6].map(w => <Txt key={w} w={700} style={cal.dow}>{t(('vpm.dy.' + w) as Key)}</Txt>)}
      </View>
      <View style={cal.grid}>
        {cells.map((d, i) => {
          if (!d) return <View key={'x' + i} style={cal.cell} />;
          const past = d < today, on = d === value, now = d === today;
          return (
            <Pressable key={d} disabled={past} onPress={() => onPick(d)} style={cal.cell} accessibilityRole="button"
              accessibilityState={{ selected: on, disabled: past }} accessibilityLabel={`${t(('vpm.dy.' + weekdayOf(d)) as Key)} ${dayMonth(d)}`}>
              <View style={[cal.day, now && cal.today, on && cal.on]}>
                <Txt w={on || now ? 700 : 500} style={{ fontSize: 13.5, color: on ? '#fff' : C.ink, opacity: past ? 0.3 : 1 }}>{Number(d.slice(8, 10))}</Txt>
              </View>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const cal = StyleSheet.create({
  box: { marginTop: 10, borderWidth: 1, borderColor: C.line, borderRadius: 14, padding: 10, backgroundColor: '#fff' },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 4, marginBottom: 8 },
  row: { flexDirection: 'row' },
  dow: { width: `${100 / 7}%`, textAlign: 'center', fontSize: 11.5, color: C.ink2, marginBottom: 4 },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  cell: { width: `${100 / 7}%`, alignItems: 'center', paddingVertical: 2 },
  day: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  today: { borderWidth: 1, borderColor: C.acc },
  on: { backgroundColor: C.acc },
});

export type TaskDraft ={ text: string; due: string | null; priority: TaskPriority; issueRef: string };
export const emptyTask = (): TaskDraft => ({ text: '', due: null, priority: 'Normal', issueRef: '' });
/** "ISS-1043", or null when nothing (or nothing like a request number) was typed */
export const cleanRef = (r: string) => { const m = /^\s*(?:iss-?)?(\d{1,9})\s*$/i.exec(r); return m ? 'ISS-' + m[1] : null; };

/** the fields of a task, for adding one or changing it */
export function TaskFields({ value, onChange, today, societies, society, onSociety, submit, onSubmit, busy }: {
  value: TaskDraft; onChange: (v: TaskDraft) => void; today: string;
  societies?: { id: string; short: string }[]; society?: string | null; onSociety?: (id: string) => void;
  submit: string; onSubmit: () => void; busy?: boolean;
}) {
  const { t } = useT();
  const days = Array.from({ length: 7 }, (_, i) => addDays(today, i));
  const dueItems: (readonly [string, string])[] = [['none', t('pmx.task.noDue')], ...days.map(d => [d, d === today ? t('vpm.today') : d === addDays(today, 1) ? t('pm.tomorrow') : `${t(('vpm.dy.' + weekdayOf(d)) as Key)} ${dayMonth(d)}`] as const)];
  // a day further out, picked before, stays on the list so it can be seen and kept
  if (value.due && !days.includes(value.due)) dueItems.push([value.due, dueLabel(value.due, today, t)]);
  // any other day: a month calendar
  const [picking, setPicking] = useState(false);
  dueItems.push(['pick', (picking ? '▴ ' : '▾ ') + t('pmx.task.pick')]);
  return (
    <>
      <Input value={value.text} onChangeText={text => onChange({ ...value, text })} placeholder={t('pm.p.taskPh')} maxLength={300} multiline
        style={{ minHeight: 70, textAlignVertical: 'top' }} accessibilityLabel={t('pm.p.addTask')} />
      {!!societies && societies.length > 1 && onSociety && <>
        <Label>{t('pm.log.society')}</Label>
        <Chips items={societies.map(so => [so.id, so.short] as const)} value={society ?? null} onChange={onSociety} />
      </>}
      <Label>{t('pmx.task.due')}</Label>
      <Chips items={dueItems} value={value.due ?? 'none'} onChange={d => {
        if (d === 'pick') { setPicking(p => !p); return; }
        setPicking(false);
        onChange({ ...value, due: d === 'none' ? null : d });
      }} />
      {picking && <MonthPicker today={today} value={value.due} onPick={due => { setPicking(false); onChange({ ...value, due }); }} />}
      <Label>{t('pmx.task.priority')}</Label>
      <Chips items={(['Low', 'Normal', 'High'] as const).map(p => [p, t(p === 'High' ? 'pmx.task.high' : p === 'Low' ? 'pmx.task.low' : 'pmx.task.normal')] as const)}
        value={value.priority} onChange={priority => onChange({ ...value, priority })} />
      <Label>{t('pmx.task.ref')}</Label>
      <Input value={value.issueRef} onChangeText={issueRef => onChange({ ...value, issueRef })} placeholder="ISS-1043" autoCapitalize="characters" maxLength={14} accessibilityLabel={t('pmx.task.ref')} />
      <Txt style={{ fontSize: 12, color: C.ink2, marginTop: 6 }}>{t('pmx.task.refHint')}</Txt>
      <Btn full icon="checkmark" label={submit} disabled={busy} onPress={onSubmit} style={{ marginHorizontal: 0, marginTop: 16, minHeight: 50 }} />
    </>
  );
}
