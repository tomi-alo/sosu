import { memo, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, StyleSheet, useWindowDimensions, View } from 'react-native';

const WAVES = 6;
const REACH = 240;
const LAP = 6900;

// memo: typing redraws the sign-in page on every letter, and the waves have no need to be rebuilt with it
export const Ripple = memo(function Ripple({ first, second, strength }: { first: string; second: string; strength: number }) {
  const { width, height } = useWindowDimensions();
  const time = useRef(new Animated.Value(0)).current;
  const [still, setStill] = useState(true);

  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then(setStill);
    const listener = AccessibilityInfo.addEventListener('reduceMotionChanged', setStill);
    return () => listener.remove();
  }, []);

  useEffect(() => {
    if (still) return;
    const loop = Animated.loop(Animated.timing(time, { toValue: 1, duration: LAP, easing: Easing.linear, useNativeDriver: true }));
    loop.start();
    return () => {
      loop.stop();
      time.setValue(0);
    };
  }, [still, time]);

  const corners = [
    { colour: first, x: 0, y: 96, start: 0 },
    // half a gap behind, so the two sides don't beat together
    { colour: second, x: width, y: height - 184, start: 0.5 / WAVES },
  ];

  return (
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.water}>
      {corners.map(({ colour, x, y, start }) =>
        Array.from({ length: WAVES }, (_, i) => {
          // every wave reads the same clock at its own offset, so the gaps can never drift
          const age = Animated.modulo(Animated.add(time, start + i / WAVES), 1);
          return (
            <Animated.View
              key={`${colour}-${i}`}
              style={[
                styles.wave,
                {
                  left: x - REACH,
                  top: y - REACH,
                  borderColor: colour,
                  opacity: age.interpolate({ inputRange: [0, 0.08, 1], outputRange: [0, strength, 0] }),
                  transform: [{ scale: age.interpolate({ inputRange: [0, 1], outputRange: [0.05, 1] }) }],
                },
              ]}
            />
          );
        }),
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  water: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, overflow: 'hidden' },
  // hidden lets iOS draw the ring itself; without it every change of opacity repaints the ring on the main thread
  wave: { position: 'absolute', width: REACH * 2, height: REACH * 2, borderRadius: REACH, borderWidth: 3, overflow: 'hidden' },
});
