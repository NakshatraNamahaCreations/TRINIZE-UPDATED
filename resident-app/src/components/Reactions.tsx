import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useT } from '@/i18n';
import { LIVE } from '@/lib/api';
import type { Discussion } from '@/store/data';
import { useStore } from '@/store/store';
import { C } from '@/theme';
import { Icon, type IconName } from './Icon';
import { PostPeople } from './PostPeople';
import { Txt } from './Txt';

/** stored reaction key → [outline, filled] icon */
const REACTIONS: [string, IconName, IconName][] = [
  ['💜', 'heart-outline', 'heart'], ['👍', 'thumbs-up-outline', 'thumbs-up'], ['🎉', 'sparkles-outline', 'sparkles'],
];

function baseCount(d: Discussion, e: string) {
  return e === '👍' ? d.likes : e === '💜' ? Math.round(d.likes * 0.6) : Math.round(d.likes * 0.3);
}

/**
 * Weightless reactions on a published post — shared by the feed and the post screen. A tap reacts; a long press,
 * or "See who reacted", shows who reacted with each one and who commented.
 */
export function Reactions({ d }: { d: Discussion }) {
  const { actions } = useStore();
  const { t } = useT();
  const [people, setPeople] = useState<{ start?: string } | null>(null);
  const count = (e: string, on: boolean) => (d.reacts ? d.reacts[e] ?? 0 : baseCount(d, e) + (on ? 1 : 0));
  const anyone = REACTIONS.some(([e]) => count(e, d.myReact === e) > 0) || d.comments > 0;
  return (
    <>
      <View style={s.reacts}>
        {REACTIONS.map(([e, off, onIc]) => {
          const on = d.myReact === e;
          return (
            <Pressable key={e} onPress={() => actions.react(d.id, e)} onLongPress={LIVE ? () => setPeople({ start: e }) : undefined} delayLongPress={350}
              hitSlop={{ top: 8, bottom: 8, left: 3, right: 3 }} accessibilityRole="button" accessibilityState={{ selected: on }} style={[s.react, on && s.reactOn]}>
              <Icon name={on ? onIc : off} size={14} color={on ? C.acc : C.ink3} />
              <Txt w={700} style={{ fontSize: 12, color: on ? C.acc : C.ink2 }}>{count(e, on)}</Txt>
            </Pressable>
          );
        })}
        {LIVE && anyone && (
          <Pressable onPress={() => setPeople({})} hitSlop={8} accessibilityRole="button" style={s.who}>
            <Txt w={700} style={{ fontSize: 12, color: C.acc }}>{t('people.see')}</Txt>
          </Pressable>
        )}
      </View>
      <PostPeople postRef={people ? d.id : null} start={people?.start} onClose={() => setPeople(null)} />
    </>
  );
}

const s = StyleSheet.create({
  reacts: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 9, flexWrap: 'wrap' },
  react: { flexDirection: 'row', alignItems: 'center', gap: 5, borderWidth: 1, borderColor: C.line, backgroundColor: '#fff', borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7, minHeight: 34 },
  reactOn: { backgroundColor: C.accBg, borderColor: C.accBorder },
  who: { marginLeft: 'auto', paddingVertical: 6, paddingHorizontal: 4 },
});
