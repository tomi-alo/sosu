import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Animated, Pressable, View, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';
import { RADIUS } from './sizes';
import { useReduceMotion } from './useReduceMotion';

// sosu's way of moving: things give a little under your finger, and new things spring into place.
const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

export function Springy({ style, ...props }: Omit<PressableProps, 'style'> & { style?: StyleProp<ViewStyle> }) {
  const scale = useRef(new Animated.Value(1)).current;
  const to = (value: number) => Animated.spring(scale, { toValue: value, useNativeDriver: true, speed: 30, bounciness: value === 1 ? 12 : 0 }).start();
  return <AnimatedPressable {...props} onPressIn={() => to(0.92)} onPressOut={() => to(1)} style={[style, { transform: [{ scale }] }]} />;
}

// for the big things you scroll past: they only dim, and only once your finger has rested there
export function Still({ style, ...props }: Omit<PressableProps, 'style'> & { style?: StyleProp<ViewStyle> }) {
  return <Pressable {...props} unstable_pressDelay={120} style={({ pressed }) => [style, pressed && { opacity: 0.6 }]} />;
}

// for things that appear and go away: it stays on screen long enough to animate out
export function Pop({ show, style, onGone, children }: { show: boolean; style?: StyleProp<ViewStyle>; onGone?: () => void; children: ReactNode }) {
  const still = useReduceMotion();
  const [mounted, setMounted] = useState(show);
  const amount = useRef(new Animated.Value(0)).current;
  if (show && !mounted) setMounted(true);

  useEffect(() => {
    const gone = () => {
      setMounted(false);
      onGone?.();
    };
    if (still) {
      amount.setValue(show ? 1 : 0);
      if (!show && mounted) gone();
    } else if (show) Animated.spring(amount, { toValue: 1, useNativeDriver: true, speed: 16, bounciness: 9 }).start();
    else if (mounted) Animated.timing(amount, { toValue: 0, duration: 160, useNativeDriver: true }).start(({ finished }) => finished && gone());
  }, [show, amount, still]);

  if (!mounted) return null;
  const scale = amount.interpolate({ inputRange: [0, 1], outputRange: [0.94, 1] });
  const translateY = amount.interpolate({ inputRange: [0, 1], outputRange: [-10, 0] });
  return <Animated.View style={[style, { opacity: amount, transform: [{ translateY }, { scale }] }]}>{children}</Animated.View>;
}

// three little bars that bounce while a song plays, and sit still when it is paused
export function NowPlaying({ paused, colour }: { paused: boolean; colour: string }) {
  const bars = useRef([0.4, 1, 0.6].map((height) => new Animated.Value(height))).current;

  useEffect(() => {
    if (paused) return;
    const loops = bars.map((bar, i) =>
      Animated.loop(
        Animated.sequence([
          Animated.timing(bar, { toValue: 1, duration: 260 + i * 90, useNativeDriver: true }),
          Animated.timing(bar, { toValue: 0.25, duration: 300 + i * 70, useNativeDriver: true }),
        ]),
      ),
    );
    loops.forEach((loop) => loop.start());
    return () => loops.forEach((loop) => loop.stop());
  }, [paused, bars]);

  return (
    <View accessible accessibilityLabel={paused ? 'Paused' : 'Playing'} style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 3, height: 18 }}>
      {bars.map((bar, i) => (
        <Animated.View key={i} style={{ width: 4, height: 18, borderRadius: 2, backgroundColor: colour, transformOrigin: 'bottom', transform: [{ scaleY: bar }] }} />
      ))}
    </View>
  );
}

// something new arriving on screen, from the right, from below, or growing where it is
export function Appear({ from = 'below', delay = 0, style, children }: { from?: 'right' | 'below' | 'small'; delay?: number; style?: StyleProp<ViewStyle>; children: ReactNode }) {
  const amount = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.spring(amount, { toValue: 1, delay, useNativeDriver: true, speed: 14, bounciness: from === 'small' ? 14 : 4 }).start();
  }, []);

  const between = (start: number, end: number) => amount.interpolate({ inputRange: [0, 1], outputRange: [start, end] });
  const move = from === 'right' ? { translateX: between(48, 0) } : from === 'below' ? { translateY: between(16, 0) } : { scale: between(0.6, 1) };
  return <Animated.View style={[style, { opacity: amount, transform: [move] }]}>{children}</Animated.View>;
}

// a list that is being changed for another: dim while it is worked out, then it settles in
export function Swap({ of, busy, children }: { of: unknown; busy: boolean; children: ReactNode }) {
  const still = useReduceMotion();
  const amount = useRef(new Animated.Value(1)).current;
  const shown = useRef(of);
  const dimmed = useRef(false); // a tap taken back before the list followed still has to be undimmed

  // before the screen is painted, or the new list shows at full strength for a moment first
  useLayoutEffect(() => {
    if (busy) {
      dimmed.current = true;
      if (!still) amount.setValue(0.2);
      return;
    }
    if (shown.current === of && !dimmed.current) return; // the list it opened with does not need announcing
    shown.current = of;
    dimmed.current = false;
    if (still) return amount.setValue(1);
    amount.setValue(0.2);
    Animated.timing(amount, { toValue: 1, duration: 260, useNativeDriver: true }).start();
  }, [of, busy, still, amount]);

  const translateY = amount.interpolate({ inputRange: [0.2, 1], outputRange: [10, 0] });
  return <Animated.View style={{ opacity: amount, transform: [{ translateY }] }}>{children}</Animated.View>;
}

// the shape of the songs that are on their way, breathing while we wait
export function Loading({ colour, rows = 4 }: { colour: string; rows?: number }) {
  const glow = useRef(new Animated.Value(0.35)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(glow, { toValue: 1, duration: 600, useNativeDriver: true }),
        Animated.timing(glow, { toValue: 0.35, duration: 600, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [glow]);

  const block = { backgroundColor: colour, borderRadius: RADIUS.small };
  return (
    <Animated.View testID="loading" accessibilityLabel="Loading" style={{ opacity: glow }}>
      {Array.from({ length: rows }, (_, i) => (
        <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, height: 64 }}>
          <View style={[block, { width: 48, height: 48 }]} />
          <View style={{ flex: 1, gap: 8 }}>
            <View style={[block, { height: 14, width: `${70 - (i % 3) * 12}%` }]} />
            <View style={[block, { height: 10, width: `${40 - (i % 2) * 10}%` }]} />
          </View>
        </View>
      ))}
    </Animated.View>
  );
}
