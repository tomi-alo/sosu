import { useEffect, useRef, type ReactNode } from 'react';
import { AccessibilityInfo, Animated, Easing, StyleSheet } from 'react-native';

export function Door({ open, onGone, children }: { open: boolean; onGone: () => void; children: ReactNode }) {
  const gone = useRef(new Animated.Value(0)).current;
  const grow = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!open) return;
    AccessibilityInfo.isReduceMotionEnabled().then((still) => {
      const to = (value: Animated.Value) => Animated.timing(value, { toValue: 1, duration: 700, easing: Easing.out(Easing.cubic), useNativeDriver: true });
      Animated.parallel(still ? [to(gone)] : [to(gone), to(grow)]).start(({ finished }) => finished && onGone());
    });
  }, [open]);

  return (
    <Animated.View
      // nothing on a page that is leaving should catch a tap meant for Car Mix
      pointerEvents={open ? 'none' : 'auto'}
      accessibilityElementsHidden={open}
      importantForAccessibility={open ? 'no-hide-descendants' : 'auto'}
      style={[styles.door, { opacity: gone.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }), transform: [{ scale: grow.interpolate({ inputRange: [0, 1], outputRange: [1, 1.25] }) }] }]}
    >
      {children}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  door: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
});
