import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useState, type ReactNode } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Reanimated, { useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { INK, RED } from './colors';
import { RADIUS } from './sizes';

const FAR = 72; // how far counts, either way
const MOST = 120;
const LAND = { damping: 30, stiffness: 300, overshootClamping: true }; // back into place, with no bounce past it

const click = () => void Haptics.selectionAsync();

// with no onQueue there is nothing to the right. leaves: nothing is asked first, so the row goes the way it was thrown
type Props = { id: string; onQueue?: () => void; onRemove: () => void; off?: boolean; leaves?: boolean; colour?: string; children: ReactNode };

// drag a song right and let go to queue it (the colour is whoever is queueing), or left to remove it
export function SwipeToQueue({ id, onQueue, onRemove, off = false, leaves = false, colour, children }: Props) {
  const { width } = useWindowDimensions();
  const most = onQueue ? MOST : 0;
  const x = useSharedValue(0);
  const ready = useSharedValue(false);
  // most songs are never dragged left, so their red strip is not made until one is
  const redAsked = useSharedValue(false);
  const [red, setRed] = useState(false);

  // these run on the phone's animation thread, so the row stays under the finger
  const swipe = usePanGesture({
    testID: `swipe-${id}`,
    enabled: !off,
    activeOffsetX: [-14, 14], // a sideways drag takes the finger, so it never counts as a tap on the song
    failOffsetY: [-10, 10], // up and down belongs to the list
    onUpdate: (e) => {
      'worklet';
      x.value = Math.max(-MOST, Math.min(e.translationX, most));
      if (e.translationX < 0 && !redAsked.value) {
        redAsked.value = true;
        scheduleOnRN(setRed, true);
      }
      const far = Math.abs(x.value) >= FAR;
      if (far && !ready.value) scheduleOnRN(click); // you can feel when letting go will count
      ready.value = far;
    },
    onDeactivate: (e) => {
      'worklet';
      ready.value = false;
      const removes = !e.canceled && e.translationX <= -FAR;
      if (removes && leaves) {
        x.value = withTiming(-width, { duration: 160 }, (done) => {
          'worklet';
          if (done) scheduleOnRN(onRemove);
        });
        return;
      }
      if (onQueue && !e.canceled && e.translationX >= FAR) scheduleOnRN(onQueue);
      if (removes) scheduleOnRN(onRemove);
      x.value = withSpring(0, LAND);
    },
  });

  // Only transforms and opacity change: a changing width would lay the row out again on every frame.
  // Each strip slides in behind a fixed window, and its icon slides the other way so it stays put.
  const queueIn = useAnimatedStyle(() => ({ transform: [{ translateX: Math.max(x.value, 0) - MOST }], opacity: x.value >= FAR ? 1 : 0.55 }));
  const queueIcon = useAnimatedStyle(() => ({ transform: [{ translateX: MOST - Math.max(x.value, 0) }] }));
  const removeIn = useAnimatedStyle(() => ({
    transform: [{ translateX: Math.max(MOST + Math.min(x.value, 0), 0) }],
    opacity: x.value < -MOST ? 1 - (-x.value - MOST) / (width - MOST) : x.value <= -FAR ? 1 : 0.55, // fades as the row flies off
  }));
  const removeIcon = useAnimatedStyle(() => ({ transform: [{ translateX: Math.min(-MOST - Math.min(x.value, 0), 0) }] }));
  const slid = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));

  return (
    <GestureDetector gesture={swipe}>
      <View>
        {onQueue && (
          <View pointerEvents="none" style={[styles.window, styles.left]}>
            <Reanimated.View testID={`swipe-colour-${id}`} style={[styles.strip, { backgroundColor: colour }, queueIn]}>
              <Reanimated.View style={queueIcon}>
                <Ionicons name="list" size={24} color={INK} style={styles.icon} />
              </Reanimated.View>
            </Reanimated.View>
          </View>
        )}
        {red && (
          <View pointerEvents="none" style={[styles.window, styles.right]}>
            <Reanimated.View testID={`swipe-remove-${id}`} style={[styles.strip, styles.red, removeIn]}>
              <Reanimated.View style={removeIcon}>
                <Ionicons name="remove" size={24} color="#fff" style={styles.icon} />
              </Reanimated.View>
            </Reanimated.View>
          </View>
        )}
        <Reanimated.View style={slid}>{children}</Reanimated.View>
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  window: { position: 'absolute', top: 6, bottom: 6, width: MOST, borderRadius: RADIUS.medium, overflow: 'hidden' },
  left: { left: 0 },
  right: { right: 0 },
  strip: { width: MOST, height: '100%', borderRadius: RADIUS.medium, justifyContent: 'center', overflow: 'hidden' }, // or its icon, held still, shows through the row
  red: { backgroundColor: RED, alignItems: 'flex-end' },
  icon: { marginHorizontal: 16, width: 24 },
});
