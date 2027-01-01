import * as Haptics from 'expo-haptics';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Animated, StyleSheet, useWindowDimensions, View, type StyleProp, type ViewStyle } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Reanimated, { useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { RADIUS } from './sizes';
import { useReduceMotion } from './useReduceMotion';

const FAR = 60; // drag this far and letting go changes the song
const FLICK = 700; // or flick this fast, however short
const LAND = { damping: 30, stiffness: 300, overshootClamping: true }; // a swipe that did not count goes straight back
const SPRING_IN = { damping: 18, stiffness: 220 }; // the next card arrives with a little bounce
const SMALL_SPRING_IN = { ...SPRING_IN, mass: 1 }; // nobody touched anything, so it bounces less. Left out, the mass is 4
const OUT = { duration: 140 };

const click = () => void Haptics.selectionAsync();

// Drag the bottom player sideways: left is next, right is previous. It flies off the way you threw it.
// A song that ends by itself leaves the same way, and stays on screen until it has.
export function MiniSwipe<T extends { id: string }>({ song, heard, waiting, onNext, onPrevious, children }: {
  song: T;
  heard: string | null; // the song the server last named. A tap in the list changes the screen without it, and does not slide
  waiting: boolean; // after a skip, until the next song is known
  onNext: () => void;
  onPrevious: () => void;
  children: (shown: T, slid: boolean) => ReactNode; // slid: it arrives by sliding, so it needs no fade
}) {
  const { width } = useWindowDimensions();
  const x = useSharedValue(0);
  const ready = useSharedValue(false);
  const finger = useSharedValue(false);
  const thrown = useSharedValue(false); // let go far enough, and not yet counted as a skip
  const still = useReduceMotion();
  const [leaving, setLeaving] = useState<T | null>(null);
  const [slidIn, setSlidIn] = useState<string | null>(null);
  const [arrivals, setArrivals] = useState(0);
  const [was, setWas] = useState({ id: song.id, heard, waiting });
  const last = useRef(song);
  if (was.id !== song.id || was.heard !== heard || was.waiting !== waiting) {
    setWas({ id: song.id, heard, waiting });
    if (waiting || was.id !== song.id) setSlidIn(null);
    const byItself = !!was.id && !!song.id && was.id !== song.id && was.heard !== heard && !was.waiting && !waiting;
    if (!byItself && (waiting || was.id !== song.id)) setLeaving(null);
    else if (byItself && !still && !leaving) setLeaving(last.current);
  }
  // after the draw: one that React throws away must not count as the song on screen
  useLayoutEffect(() => {
    last.current = song;
  });

  // the slide was cut short by a finger: the new song is simply there
  function left(all: boolean) {
    setLeaving(null);
    if (!all) return;
    setSlidIn(last.current.id);
    setArrivals((n) => n + 1);
  }
  useEffect(() => {
    if (!leaving) return;
    if (finger.value || thrown.value) return setLeaving(null);
    x.value = withTiming(-width, OUT, (done) => {
      'worklet';
      scheduleOnRN(left, !!done);
    });
  }, [leaving]);
  useEffect(() => {
    if (!arrivals) return;
    // one frame, so the new song has been drawn before it comes in
    requestAnimationFrame(() => {
      if (finger.value || thrown.value) return;
      x.value = width;
      x.value = withSpring(0, SMALL_SPRING_IN);
    });
  }, [arrivals]);

  function gone(way: -1 | 1) {
    (way < 0 ? onNext : onPrevious)();
    thrown.value = false;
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
    onActivate: () => {
      'worklet';
      finger.value = true;
    },
    onFinalize: () => {
      'worklet';
      finger.value = false;
    },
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
      thrown.value = true;
      x.value = withTiming(way * width, OUT, (done) => {
        'worklet';
        if (done) scheduleOnRN(gone, way);
        else thrown.value = false;
      });
    },
  });

  const slid = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));

  return (
    <GestureDetector gesture={swipe}>
      <Reanimated.View style={slid}>{children(leaving ?? song, slidIn === song.id)}</Reanimated.View>
    </GestureDetector>
  );
}

// a new song, or the empty card that stands in for it, fades up where it is
export function FadeIn({ style, there = false, children }: { style?: StyleProp<ViewStyle>; there?: boolean; children: ReactNode }) {
  const amount = useRef(new Animated.Value(there ? 1 : 0)).current;
  useEffect(() => {
    if (there) return;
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
