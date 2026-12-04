import { useEffect, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useT, type Key } from '@/i18n';
import { ApiError } from '@/lib/api';
import { fetchPostPeople, type PostPeople as People } from '@/lib/live2';
import { C } from '@/theme';
import { Icon, type IconName } from './Icon';
import { Txt } from './Txt';

/** the reactions, in the order the post shows them, and the comments after them */
const TABS: { key: string; icon: IconName; label: Key }[] = [
  { key: '💜', icon: 'heart', label: 'people.heart' },
  { key: '👍', icon: 'thumbs-up', label: 'people.thumbs' },
  { key: '🎉', icon: 'sparkles', label: 'people.party' },
  { key: 'comments', icon: 'chatbubble', label: 'people.comments' },
];
const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]!.toUpperCase()).join('') || '?';

/**
 * Who reacted to a post and who commented: a sheet with one tab per reaction and one for comments.
 * `start` picks the tab it opens on (the reaction the resident long-pressed, or the first one with anyone in it).
 */
export function PostPeople({ postRef, start, onClose }: { postRef: string | null; start?: string; onClose: () => void }) {
  const { t } = useT();
  const insets = useSafeAreaInsets();
  const [data, setData] = useState<{ ref: string; people: People } | null>(null);
  const [error, setError] = useState('');
  const [chosen, setChosen] = useState<string | null>(null);
  const people = data && data.ref === postRef ? data.people : null;

  useEffect(() => {
    if (!postRef) return;
    let alive = true;
    fetchPostPeople(postRef)
      .then(p => { if (alive) { setData({ ref: postRef, people: p }); setError(''); } })
      .catch(e => { if (alive) setError(e instanceof ApiError ? e.message : t('live.failed')); });
    return () => { alive = false; };
  }, [postRef, t]);

  const count = (k: string) => (!people ? 0 : k === 'comments' ? people.comments.length : people.reactions.filter(r => r.kind === k).length);
  const firstFull = TABS.find(x => count(x.key) > 0)?.key ?? '💜';
  const tab = chosen ?? start ?? firstFull;
  const rows = !people ? [] : tab === 'comments'
    ? people.comments.map(c => ({ name: c.name, unit: c.unit, you: c.you, note: c.count === 1 ? t('people.commented.one') : t('people.commented', { n: c.count }) }))
    : people.reactions.filter(r => r.kind === tab).map(r => ({ name: r.name, unit: r.unit, you: r.you, note: '' }));
  const close = () => { setChosen(null); onClose(); };

  return (
    <Modal visible={!!postRef} transparent animationType="slide" onRequestClose={close} statusBarTranslucent>
      <View style={s.veil}>
        <Pressable style={StyleSheet.absoluteFill} onPress={close} accessibilityLabel={t('common.close')} />
        <View style={[s.sheet, { paddingBottom: 14 + insets.bottom }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 12 }}>
            <Txt w={800} style={{ fontSize: 16, flex: 1 }}>{t('people.title')}</Txt>
            <Pressable onPress={close} hitSlop={10} accessibilityRole="button" accessibilityLabel={t('common.close')}><Icon name="close" size={20} color={C.ink2} /></Pressable>
          </View>
          <View style={s.tabs}>
            {TABS.map(x => {
              const on = x.key === tab;
              return (
                <Pressable key={x.key} onPress={() => setChosen(x.key)} accessibilityRole="tab" accessibilityState={{ selected: on }} accessibilityLabel={`${t(x.label)} ${count(x.key)}`} style={[s.tab, on && s.tabOn]}>
                  <Icon name={x.icon} size={14} color={on ? '#fff' : C.ink2} />
                  <Txt w={700} style={{ fontSize: 12.5, color: on ? '#fff' : C.ink2 }}>{count(x.key)}</Txt>
                </Pressable>
              );
            })}
          </View>
          <Txt w={700} style={{ fontSize: 12, color: C.ink3, marginTop: 12, marginBottom: 4 }}>{t(TABS.find(x => x.key === tab)!.label)}</Txt>
          {error ? <Txt style={{ color: C.bad, fontSize: 13, paddingVertical: 14 }}>{error}</Txt>
            : !people ? <ActivityIndicator color={C.acc} style={{ paddingVertical: 24 }} />
              : !rows.length ? <Txt style={{ color: C.ink3, fontSize: 13, paddingVertical: 14 }}>{t('people.none')}</Txt>
                : (
                  <ScrollView style={{ maxHeight: 360 }}>
                    {rows.map((p, i) => (
                      <View key={p.name + i} style={[s.row, i === rows.length - 1 && { borderBottomWidth: 0 }]}>
                        <View style={s.av}><Txt w={800} style={{ color: C.acc, fontSize: 12.5 }}>{initials(p.name)}</Txt></View>
                        <View style={{ flex: 1 }}>
                          <Txt w={700} style={{ fontSize: 14 }}>{p.name}{p.you ? ` · ${t('common.you')}` : ''}</Txt>
                          {(!!p.unit || !!p.note) && <Txt style={{ fontSize: 12, color: C.ink3 }}>{[p.unit, p.note].filter(Boolean).join(' · ')}</Txt>}
                        </View>
                      </View>
                    ))}
                  </ScrollView>
                )}
        </View>
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  veil: { flex: 1, backgroundColor: 'rgba(6,10,18,.45)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: '#fff', borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingTop: 18, paddingHorizontal: 16 },
  tabs: { flexDirection: 'row', gap: 8 },
  tab: { flexDirection: 'row', alignItems: 'center', gap: 5, borderWidth: 1, borderColor: C.line, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7, minHeight: 34 },
  tabOn: { backgroundColor: C.acc, borderColor: C.acc },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: C.line },
  av: { width: 34, height: 34, borderRadius: 17, backgroundColor: C.accBg, alignItems: 'center', justifyContent: 'center' },
});
