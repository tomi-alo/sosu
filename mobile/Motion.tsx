import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Animated, Pressable, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';

// sosu's one way of moving: things give a little under your finger and spring back. Keep new animations to these two.
const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

export function Springy({ style, ...props }: Omit<PressableProps, 'style'> & { style?: StyleProp<ViewStyle> }) {
  const scale = useRef(new Animated.Value(1)).current;
  const to = (value: number) => Animated.spring(scale, { toValue: value, useNativeDriver: true, speed: 30, bounciness: value === 1 ? 12 : 0 }).start();
  return <AnimatedPressable {...props} onPressIn={() => to(0.92)} onPressOut={() => to(1)} style={[style, { transform: [{ scale }] }]} />;
}

// for things that appear and go away: it stays on screen long enough to animate out
export function Pop({ show, children }: { show: boolean; children: ReactNode }) {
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
  return <Animated.View style={{ opacity: amount, transform: [{ translateY }, { scale }] }}>{children}</Animated.View>;
}
