// A Mix with no photo: the two of you, an orange circle and a blue one.
import { View } from 'react-native';

export function DefaultCover({ size, colors }: { size: number; colors: { me: string; her: string } }) {
  const across = (size * 20) / 48;
  const circle = { width: across, height: across, borderRadius: across / 2 };
  return (
    <View testID="default-cover" style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center' }}>
      <View style={[circle, { backgroundColor: colors.me }]} />
      <View style={[circle, { backgroundColor: colors.her, opacity: 0.85, marginLeft: -across / 2 }]} />
    </View>
  );
}
