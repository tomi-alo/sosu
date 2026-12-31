// The small note at the bottom: "Added to the queue". Everything that queues a song says so here.
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, Text, View } from 'react-native';
import type { dark } from './colors';
import { Pop } from './Motion';

// low: no mini player under it
export function QueuePill({ show, words, tint, low, colors }: { show: boolean; words: string; tint: string; low: boolean; colors: typeof dark }) {
  return (
    // it spans the screen's width, so it must not take the touches meant for the songs under it
    <View testID="queued-note" pointerEvents="none" style={[styles.place, low && styles.low]}>
      <Pop show={show}>
        <View style={[styles.pill, { backgroundColor: colors.card }]} accessibilityLiveRegion="polite">
          <Ionicons name="checkmark-circle" size={18} color={tint} />
          <Text style={[styles.words, { color: colors.text }]}>{words}</Text>
        </View>
      </Pop>
    </View>
  );
}

const styles = StyleSheet.create({
  place: { position: 'absolute', left: 0, right: 0, bottom: 184, alignItems: 'center' },
  low: { bottom: 112 },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 40, paddingHorizontal: 16, borderRadius: 20 },
  words: { fontSize: 15 },
});
