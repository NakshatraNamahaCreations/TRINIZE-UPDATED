import { StyleSheet, View } from 'react-native';
import { Txt } from '@/components/ui';
import { showPlate } from '@/lib/parking';

/** a car number drawn as a white number plate, so it reads like the one on the car */
export function Plate({ number, big }: { number: string; big?: boolean }) {
  return (
    <View style={[s.plate, big && { paddingVertical: 6, paddingHorizontal: 12 }]}>
      <Txt w={800} style={{ fontSize: big ? 20 : 17, letterSpacing: 1.5, color: '#111' }} numberOfLines={1}>{showPlate(number)}</Txt>
    </View>
  );
}

const s = StyleSheet.create({
  plate: { alignSelf: 'flex-start', backgroundColor: '#fff', borderWidth: 2, borderColor: '#111', borderRadius: 6, paddingVertical: 3, paddingHorizontal: 10 },
});
