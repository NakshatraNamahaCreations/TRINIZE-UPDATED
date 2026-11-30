import { useState } from 'react';
import { FlatList, Modal, Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from '@/components/Icon';
import { Txt } from '@/components/Txt';
import { useT } from '@/i18n';
import { COUNTRIES, countryOf } from '@/lib/phone';
import { C } from '@/theme';

/** The country code in front of a phone number: "🇮🇳 +91 ▾"; a tap opens the list of countries. */
export function CountryCode({ value, onChange, style }: { value: string; onChange: (cc: string) => void; style?: StyleProp<ViewStyle> }) {
  const { t } = useT();
  const insets = useSafeAreaInsets();
  const [open, setOpen] = useState(false);
  const c = countryOf(value);
  return (
    <>
      <Pressable onPress={() => setOpen(true)} accessibilityRole="button" accessibilityLabel={t('phone.country', { name: c.name, cc: c.cc })} hitSlop={6}
        style={({ pressed }) => [s.chip, style, pressed && { opacity: 0.7 }]}>
        <Txt style={{ fontSize: 16 }}>{c.flag}</Txt>
        <Txt w={700} style={{ fontSize: 15 }}>+{c.cc}</Txt>
        <Icon name="chevron-down" size={14} color={C.ink3} />
      </Pressable>
      <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)} statusBarTranslucent>
        <View style={s.veil}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setOpen(false)} accessibilityLabel={t('common.close')} />
          <View style={[s.sheet, { paddingBottom: 12 + insets.bottom }]}>
            <Txt w={800} style={{ fontSize: 16, marginBottom: 8 }}>{t('phone.pick')}</Txt>
            <FlatList data={COUNTRIES} keyExtractor={x => x.cc + x.name} style={{ maxHeight: 420 }}
              renderItem={({ item }) => {
                const on = item.cc === value;
                return (
                  <Pressable onPress={() => { onChange(item.cc); setOpen(false); }} accessibilityRole="radio" accessibilityState={{ selected: on }}
                    style={({ pressed }) => [s.row, on && { backgroundColor: C.accBg }, pressed && { opacity: 0.75 }]}>
                    <Txt style={{ fontSize: 18 }}>{item.flag}</Txt>
                    <Txt w={on ? 700 : 500} style={{ flex: 1, fontSize: 14 }}>{item.name}</Txt>
                    <Txt w={700} style={{ fontSize: 14, color: C.ink2 }}>+{item.cc}</Txt>
                    {on && <Icon name="checkmark" size={17} color={C.acc} />}
                  </Pressable>
                );
              }} />
          </View>
        </View>
      </Modal>
    </>
  );
}

const s = StyleSheet.create({
  chip: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  veil: { flex: 1, backgroundColor: 'rgba(6,10,18,.45)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: '#fff', borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingTop: 18, paddingHorizontal: 14 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, paddingHorizontal: 10, borderRadius: 12 },
});
