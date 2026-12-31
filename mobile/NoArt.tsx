// What stands in for a song with no picture.
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, View } from 'react-native';

export function NoArt({ colour, size = 20 }: { colour: string; size?: number }) {
  return (
    <View testID="no-art" style={[StyleSheet.absoluteFill, styles.middle]}>
      <Ionicons name="musical-notes" size={size} color={colour} />
    </View>
  );
}

const styles = StyleSheet.create({ middle: { alignItems: 'center', justifyContent: 'center' } });
