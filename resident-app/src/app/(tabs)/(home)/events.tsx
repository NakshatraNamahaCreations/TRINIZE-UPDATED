import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useUI } from '@/components/Overlay';
import { SyncNotice, useLoaded } from '@/components/SyncNotice';
import { Btn, Card, EmptyState, Header, IconTile, Meta, Pill, Row, Screen, Sect, Segmented, stagger, Txt } from '@/components/ui';
import { useT } from '@/i18n';
import { CalendarForm } from '@/lib/native';
import { useFocusJump } from '@/lib/useFocusJump';
import { SOCIETY, type CommunityEvent, type PastEvent, type Suggestion } from '@/store/data';
import { useStore } from '@/store/store';
import { C } from '@/theme';

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/**
 * The day an idea was suggested for, from its "when" text ("Thu 26 Nov · 6:00 PM"), or null when that can't be read.
 * The text has no year: it is the first such day on or after the day it was sent (or, for an older server that doesn't
 * say when, this year's — last year's if that is more than half a year ahead).
 */
function suggestedDay(sg: Suggestion): Date | null {
  const m = /\b(\d{1,2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)/i.exec(sg.when);
  if (!m) return null;
  const month = MON.findIndex(x => x.toLowerCase() === m[2]!.slice(0, 3).toLowerCase()), date = Number(m[1]);
  const sent = sg.createdAt ? new Date(sg.createdAt) : null;
  const from = sent ?? new Date();
  let d = new Date(from.getFullYear(), month, date);
  if (sent && d.getTime() < sent.getTime() - 86_400_000) d = new Date(from.getFullYear() + 1, month, date);
  if (!sent && d.getTime() - Date.now() > 183 * 86_400_000) d = new Date(from.getFullYear() - 1, month, date);
  return d;
}

export default function Events() {
  const { state, actions } = useStore();
  const loaded = useLoaded('events');
  const { toast, openSheet } = useUI();
  const { t, tx } = useT();
  // an event notification opens this list on its event (?focus=E-52)
  const { focus } = useLocalSearchParams<{ focus?: string }>();
  const { scrollRef, place } = useFocusJump(focus);
  const [tab, setTab] = useState<'up' | 'past'>('up');
  // an event moves to Past once it has ended, so nothing stale sits under Upcoming
  const [now] = useState(() => Date.now());
  const ended = (e: CommunityEvent) => new Date(e.at).getTime() + e.mins * 60_000 < now;
  const upcoming = state.events.filter(e => !ended(e)).sort((a, b) => a.at.localeCompare(b.at));
  // an idea for a date that has gone by leaves Upcoming, like an event that has ended (test report B09: "Holi event – Thu
  // 26 Nov" still read "Awaiting committee" in December)
  const sugPast = (sg: Suggestion) => { const d = suggestedDay(sg); return !!d && d.getTime() + 86_400_000 <= now; };
  const ideasUp = state.suggestions.filter(sg => !sugPast(sg));
  const ideasPast = state.suggestions.filter(sugPast);
  const idea = (sg: Suggestion) => {
    const [tone, label] = sg.status === 'approved' ? ['good', t('events.sugApproved')] as const : sg.status === 'declined' ? ['dim', t('events.sugDeclined')] as const
      : sugPast(sg) ? ['dim', t('events.sugExpired')] as const : ['warn', t('events.pending')] as const;
    return (
      <Card key={sg.id} style={{ borderStyle: 'dashed', borderColor: C.accBorder }}>
        <Row><Pill tone={tone}>{label}</Pill></Row>
        <Txt w={700} style={{ fontSize: 13.5, marginTop: 4 }}>{sg.title}</Txt>
        <Meta style={{ marginTop: 2 }}>{sg.when} · {sg.where}</Meta>
        {!!sg.note && <Txt style={{ fontSize: 12, color: C.ink2, marginTop: 4, lineHeight: 17 }}>{sg.note}</Txt>}
      </Card>
    );
  };
  const past: PastEvent[] = [
    ...state.events.filter(ended).reverse().map(e => ({ id: e.id, title: e.title, when: e.when, where: e.where, attended: e.going, icon: e.icon })),
    ...state.pastEvents,
  ];

  // the system "new event" form — the resident confirms and picks the calendar there
  const addToCalendar = async (e: CommunityEvent) => {
    if (!CalendarForm) { toast(t('events.calUnavailable'), 'calendar'); return; }
    const start = new Date(e.at);
    try {
      const res = await CalendarForm.createEventInCalendarAsync({
        title: e.title,
        startDate: start,
        endDate: new Date(start.getTime() + e.mins * 60_000),
        location: e.where + ', ' + SOCIETY.name,
        notes: e.desc,
      });
      // only iOS reports a real save; Android's form returns "done" for saved and discarded alike,
      // so there we only say where the event went
      if (res.action === 'saved') toast(t('events.calOpened'), 'calendar');
      else if (res.action !== 'canceled' && res.action !== 'deleted') toast(t('events.calHanded'), 'calendar');
    } catch {
      toast(t('events.calUnavailable'), 'calendar');
    }
  };

  return (
    <Screen scrollRef={scrollRef} header={<Header title={t('events.title')} back="/" bell />}>
      <SyncNotice part="events" />
      <Segmented items={[['up', t('events.up')], ['past', t('events.past')]]} value={tab} onChange={setTab} />
      {tab === 'past' ? (
        <>
        {past.length ? past.map((e, i) => (
          <Card key={e.id} delay={stagger(i)}>
            <View style={{ flexDirection: 'row', gap: 11 }}>
              <IconTile name={e.icon} size={42} bg={C.dimBg} fg={C.ink2} />
              <View style={{ flex: 1 }}>
                <Txt w={700} style={{ fontSize: 13.5 }}>{e.title}</Txt>
                <Meta style={{ marginTop: 2 }}>{e.when} · {e.where}</Meta>
                <Row style={{ marginTop: 8 }}><Pill tone="dim">{t('events.past')}</Pill><Meta>{t('events.attended', { n: e.attended })}</Meta></Row>
              </View>
            </View>
          </Card>
        )) : loaded && !ideasPast.length && <EmptyState icon="calendar-outline" title={t('events.noPast')} />}
        {ideasPast.length > 0 && <Sect title={t('events.yourIdeas')} />}
        {ideasPast.map(idea)}
        </>
      ) : (
        <>
          {!upcoming.length && loaded && <EmptyState icon="calendar-outline" title={t('events.noUp')} />}
          {upcoming.map((e, i) => {
            const left = e.cap - e.going;
            const full = left <= 0;
            return (
              <View key={e.id} onLayout={place(e.id)}>
                <Card delay={stagger(i)} style={focus === e.id && s.focused}>
                  <View style={{ flexDirection: 'row', gap: 11 }}>
                    <IconTile name={e.icon} size={42} bg={full ? C.badBg : C.accBg} fg={full ? C.bad : C.acc} />
                    <View style={{ flex: 1 }}>
                      <Txt w={700} style={{ fontSize: 13.5 }}>{e.title}</Txt>
                      <Meta style={{ marginTop: 2 }}>{e.when} · {e.where}</Meta>
                      <Txt style={{ fontSize: 12, color: C.ink2, marginTop: 4, lineHeight: 17 }}>{e.desc}</Txt>
                      <Row style={{ marginTop: 8 }}>
                        <Pill tone={full ? 'bad' : left <= 5 ? 'warn' : 'good'}>{full ? t('events.full') : t('events.left', { left, cap: e.cap })}</Pill>
                        <Meta>{t('events.going', { n: e.going })}</Meta>
                        {e.mine && <Pill tone="acc">{t('events.you', { status: tx('rsvp', e.mine) })}</Pill>}
                      </Row>
                      <Row style={{ marginTop: 10, gap: 8 }}>
                        {e.mine
                          ? <Btn variant="ghost" label={t('events.change')} onPress={() => actions.unrsvp(e.id)} />
                          : <Btn icon={full ? 'hourglass-outline' : 'checkmark'} label={full ? t('events.waitlist') : t('events.rsvp')} onPress={() => actions.rsvp(e.id)} />}
                        <Btn variant="ghost" icon="calendar-outline" label={t('events.calendar')} onPress={() => addToCalendar(e)} />
                      </Row>
                    </View>
                  </View>
                </Card>
              </View>
            );
          })}

          {ideasUp.length > 0 && <Sect title={t('events.yourIdeas')} />}
          {ideasUp.map(idea)}
          <Btn full variant="ghost" icon="bulb-outline" label={t('events.suggest')} onPress={() => openSheet('suggest')} />
        </>
      )}
    </Screen>
  );
}

const s = StyleSheet.create({
  focused: { borderColor: C.acc, borderWidth: 1.5 },
});
