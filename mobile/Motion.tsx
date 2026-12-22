import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Animated, Pressable, View, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';

// sosu's one way of moving: things give a little under your finger and spring back. Keep new animations to these two.
const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

export function Springy({ style, ...props }: Omit<PressableProps, 'style'> & { style?: StyleProp<ViewStyle> }) {
  const scale = useRef(new Animated.Value(1)).current;
  const to = (value: number) => Animated.spring(scale, { toValue: value, useNativeDriver: true, speed: 30, bounciness: value === 1 ? 12 : 0 }).start();
  return <AnimatedPressable {...props} onPressIn={() => to(0.92)} onPressOut={() => to(1)} style={[style, { transform: [{ scale }] }]} />;
}

// for things that appear and go away: it stays on screen long enough to animate out
export function Pop({ show, style, children }: { show: boolean; style?: StyleProp<ViewStyle>; children: ReactNode }) {
  const [mounted, setMounted] = useState(show);
  const amount = useRef(new Animated.Value(0)).current;
  if (show && !mounted) setMounted(true);

  useEffect(() => {
    if (show) Animated.spring(amount, { toValue: 1, useNativeDriver: true, speed: 16, bounciness: 9 }).start();
    else Animated.timing(amount, { toValue: 0, duration: 160, useNativeDriver: true }).start(({ finished }) => finished && setMounted(false));
  }, [show, amount]);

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
