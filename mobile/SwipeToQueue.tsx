import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Reanimated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

const FAR = 72; // how far right counts as "queue it"
const MOST = 120;
const INK = '#161513'; // reads well on orange and blue
const LAND = { damping: 30, stiffness: 300, overshootClamping: true }; // back into place, with no bounce past it

const click = () => void Haptics.selectionAsync();

// drag a song to the right and let go to queue it. The colour is whoever is queueing.
export function SwipeToQueue({ id, onQueue, colour, children }: { id: string; onQueue: () => void; colour: string; children: ReactNode }) {
  const x = useSharedValue(0);
  const ready = useSharedValue(false);

  // these run on the phone's animation thread, so the row stays under the finger
  const swipe = usePanGesture({
    testID: `swipe-${id}`,
    // both ways, though only right queues: taking a left drag too stops it counting as a tap on the song
    activeOffsetX: [-14, 14],
    failOffsetY: [-10, 10], // up and down belongs to the list
    onUpdate: (e) => {
      'worklet';
      x.value = Math.max(0, Math.min(e.translationX, MOST));
      const far = e.translationX >= FAR;
      if (far && !ready.value) scheduleOnRN(click); // you can feel when letting go will count
      ready.value = far;
    },
    onDeactivate: (e) => {
      'worklet';
      if (!e.canceled && e.translationX >= FAR) scheduleOnRN(onQueue);
      ready.value = false;
      x.value = withSpring(0, LAND);
    },
  });

  const opened = useAnimatedStyle(() => ({ width: x.value, opacity: x.value >= FAR ? 1 : 0.55 }));
  const slid = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));

  return (
    <GestureDetector gesture={swipe}>
      <View>
        <Reanimated.View testID={`swipe-colour-${id}`} pointerEvents="none" style={[styles.strip, { backgroundColor: colour }, opened]}>
          <Ionicons name="list" size={24} color={INK} style={styles.icon} />
        </Reanimated.View>
        <Reanimated.View style={slid}>{children}</Reanimated.View>
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  strip: { position: 'absolute', left: 0, top: 6, bottom: 6, borderRadius: 8, overflow: 'hidden', justifyContent: 'center' },
  icon: { marginLeft: 16, width: 24 },
});
