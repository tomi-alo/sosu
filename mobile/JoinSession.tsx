// Someone else's session that you are not in: first a sheet that offers it, then a bar that stays until it ends.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AccessibilityInfo, Animated, Easing, StyleSheet, Text, View } from 'react-native';
import type { dark } from './colors';
import { Springy } from './Motion';
import { CONTROL, RADIUS } from './sizes';

const BEAT_MS = 2400;

// a slow breath with a ring spreading from it, in the colour of whoever is on aux
export function Breathing({ ring, times, children }: { ring: string; times?: number; children: ReactNode }) { // no times = until it goes
  const [still, setStill] = useState(true);
  const beat = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then(setStill);
    const listener = AccessibilityInfo.addEventListener('reduceMotionChanged', setStill);
    return () => listener?.remove();
  }, []);
  useEffect(() => {
    if (still) return;
    const loop = Animated.loop(Animated.timing(beat, { toValue: 1, duration: BEAT_MS, easing: Easing.linear, useNativeDriver: true }), { iterations: times ?? -1 });
    loop.start();
    return () => loop.stop();
  }, [still, beat, times]);
  const along = (range: number[], values: number[]) => beat.interpolate({ inputRange: range, outputRange: values });
  return (
    <View>
      {!still && (
        <Animated.View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, styles.ring, { borderColor: ring, opacity: along([0, 0.7, 1], [0.6, 0, 0]), transform: [{ scaleX: along([0, 0.7, 1], [1, 1.08, 1.08]) }, { scaleY: along([0, 0.7, 1], [1, 1.45, 1.45]) }] }]}
        />
      )}
      <Animated.View style={{ transform: [{ scale: still ? 1 : along([0, 0.5, 1], [1, 1.025, 1]) }] }}>{children}</Animated.View>
    </View>
  );
}

type Props = { name: string; tint: string; colors: typeof dark; onJoin: () => void };

export function JoinSheet({ name, tint, colors, onJoin, onNotNow }: Props & { onNotNow: () => void }) {
  return (
    <View style={[styles.sheet, { backgroundColor: colors.panel, borderColor: colors.line }]} accessibilityViewIsModal>
      <View style={styles.who}>
        <View style={[styles.face, { borderColor: tint, backgroundColor: colors.line }]}>
          <Text style={[styles.strong, { color: colors.text }]}>{name.charAt(0).toUpperCase()}</Text>
        </View>
        <View style={styles.words}>
          <Text style={[styles.strong, { color: colors.text }]}>{name} started a session</Text>
          <Text style={[styles.soft, { color: colors.soft }]}>Playing on {name}&apos;s phone</Text>
        </View>
      </View>
      <Breathing ring={tint}>
        <Springy style={[styles.button, { backgroundColor: colors.aux }]} onPress={onJoin} accessibilityLabel="Join session">
          <View style={[styles.dot, { backgroundColor: tint }]} />
          <Text style={[styles.strong, { color: colors.onAux }]}>Join session</Text>
        </Springy>
      </Breathing>
      <Springy style={styles.notNow} onPress={onNotNow}>
        <Text style={[styles.soft, { color: colors.soft }]}>Not now</Text>
      </Springy>
    </View>
  );
}

export function LiveBar({ name, tint, colors, onJoin }: Props) {
  return (
    <View style={styles.barPlace}>
      {/* enough to catch your eye; an hour of pulsing would only be noise */}
      <Breathing ring={tint} times={3}>
        <View style={[styles.bar, { backgroundColor: colors.panel, borderColor: tint }]}>
          <View style={[styles.dot, { backgroundColor: tint }]} />
          <Text style={[styles.words, styles.barText, { color: colors.text }]} numberOfLines={1}>{name}&apos;s session is live</Text>
          <Springy style={[styles.join, { backgroundColor: colors.aux }]} onPress={onJoin} accessibilityLabel="Join the session">
            <Text style={[styles.barText, { color: colors.onAux }]}>Join</Text>
          </Springy>
        </View>
      </Breathing>
    </View>
  );
}

const styles = StyleSheet.create({
  ring: { borderWidth: 2, borderRadius: RADIUS.large },
  sheet: { position: 'absolute', left: 0, right: 0, bottom: 0, padding: 20, paddingBottom: 40, borderTopWidth: 1, borderTopLeftRadius: RADIUS.sheet, borderTopRightRadius: RADIUS.sheet, gap: 12 },
  who: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 4 },
  face: { width: 48, height: 48, borderRadius: 24, borderWidth: 3, alignItems: 'center', justifyContent: 'center' },
  words: { flex: 1 },
  strong: { fontSize: 17, fontWeight: '600' },
  soft: { fontSize: 14 },
  button: { height: CONTROL.main, borderRadius: RADIUS.large, flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center' },
  dot: { width: 10, height: 10, borderRadius: 5 },
  notNow: { height: CONTROL.quiet, alignItems: 'center', justifyContent: 'center' },
  barPlace: { position: 'absolute', left: 20, right: 20, bottom: 40 },
  bar: { height: CONTROL.main, borderRadius: RADIUS.large, borderWidth: 1, paddingLeft: 16, paddingRight: 8, flexDirection: 'row', alignItems: 'center', gap: 8 },
  barText: { fontSize: 15, fontWeight: '600' },
  join: { height: 44, borderRadius: RADIUS.medium, paddingHorizontal: 20, alignItems: 'center', justifyContent: 'center' },
});
