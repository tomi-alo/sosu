import * as Haptics from 'expo-haptics';
import { useEffect, useRef, type ReactNode } from 'react';
import { Animated, StyleSheet, useWindowDimensions, View, type StyleProp, type ViewStyle } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Reanimated, { useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { RADIUS } from './sizes';

const FAR = 60; // drag this far and letting go changes the song
const FLICK = 700; // or flick this fast, however short
const LAND = { damping: 30, stiffness: 300, overshootClamping: true }; // a swipe that did not count goes straight back
const SPRING_IN = { damping: 18, stiffness: 220 }; // the next card arrives with a little bounce

const click = () => void Haptics.selectionAsync();

// drag the bottom player sideways: left is next, right is previous. It flies off the way you threw it.
export function MiniSwipe({ onNext, onPrevious, children }: { onNext: () => void; onPrevious: () => void; children: ReactNode }) {
  const { width } = useWindowDimensions();
  const x = useSharedValue(0);
  const ready = useSharedValue(false);

  function gone(way: -1 | 1) {
    (way < 0 ? onNext : onPrevious)();
    // one frame, so the empty card has been drawn before it comes in from the other side
    requestAnimationFrame(() => {
      x.value = -way * width;
      x.value = withSpring(0, SPRING_IN);
    });
  }

  // on the phone's animation thread, so it stays under the finger
  const swipe = usePanGesture({
    testID: 'mini-swipe',
    activeOffsetX: [-12, 12],
    failOffsetY: [-14, 14],
    onUpdate: (e) => {
      'worklet';
      x.value = e.translationX;
      const far = Math.abs(e.translationX) >= FAR;
      if (far && !ready.value) scheduleOnRN(click);
      ready.value = far;
    },
    onDeactivate: (e) => {
      'worklet';
      ready.value = false;
      const flicked = Math.abs(e.velocityX) >= FLICK && e.velocityX * e.translationX > 0;
      if (e.canceled || (Math.abs(e.translationX) < FAR && !flicked)) {
        x.value = withSpring(0, LAND);
        return;
      }
      const way = e.translationX < 0 ? -1 : 1;
      x.value = withTiming(way * width, { duration: 140 }, (done) => {
        'worklet';
        if (done) scheduleOnRN(gone, way);
      });
    },
  });

  const slid = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));

  return (
    <GestureDetector gesture={swipe}>
      <Reanimated.View style={slid}>{children}</Reanimated.View>
    </GestureDetector>
  );
}

// a new song, or the empty card that stands in for it, fades up where it is
export function FadeIn({ style, children }: { style?: StyleProp<ViewStyle>; children: ReactNode }) {
  const amount = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(amount, { toValue: 1, duration: 200, useNativeDriver: true }).start();
  }, [amount]);
  return <Animated.View style={[style, { opacity: amount }]}>{children}</Animated.View>;
}

// where the next song will be, before we know which it is. It never guesses.
export function EmptyCard({ colour }: { colour: string }) {
  const block = { backgroundColor: colour };
  return (
    <>
      <View testID="mini-empty" style={[styles.art, block]} />
      <View style={styles.words}>
        <View style={[styles.line, block, { width: 120 }]} />
        <View style={[styles.line, block, { width: 70 }]} />
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  art: { width: 48, height: 48, borderRadius: RADIUS.small },
  words: { gap: 8 },
  line: { height: 11, borderRadius: RADIUS.small },
});
