// A Mix with nothing in it: three notes in your two colours, and the way to fill it.
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, StyleSheet, Text, View } from 'react-native';
import type { dark } from './colors';
import { Springy } from './Motion';

const BOB_MS = 1000; // one way
const LAG_MS = 300; // each note starts after the one before

function Note({ mark, colour, place }: { mark: string; colour: string; place: number }) {
  const [still, setStill] = useState(true);
  const bob = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then(setStill);
    const listener = AccessibilityInfo.addEventListener('reduceMotionChanged', setStill);
    return () => listener?.remove();
  }, []);
  useEffect(() => {
    if (still) return;
    const go = (toValue: number) => Animated.timing(bob, { toValue, duration: BOB_MS, easing: Easing.inOut(Easing.sin), useNativeDriver: true });
    const run = Animated.sequence([Animated.delay(place * LAG_MS), Animated.loop(Animated.sequence([go(1), go(0)]))]);
    run.start();
    return () => run.stop();
  }, [still, bob, place]);
  const moving = {
    transform: [
      { translateY: bob.interpolate({ inputRange: [0, 1], outputRange: [2, -10] }) },
      { rotate: bob.interpolate({ inputRange: [0, 1], outputRange: ['-5deg', '6deg'] }) },
    ],
  };
  return <Animated.Text style={[styles.note, { color: colour }, !still && moving]}>{mark}</Animated.Text>;
}

export function NoSongs({ colors, onAdd }: { colors: typeof dark; onAdd: () => void }) {
  return (
    <View style={styles.place}>
      <View testID="no-songs-notes" style={styles.notes} accessibilityElementsHidden>
        <Note mark="♪" colour={colors.me} place={0} />
        <Note mark="♫" colour={colors.soft} place={1} />
        <Note mark="♪" colour={colors.her} place={2} />
      </View>
      <Text style={[styles.title, { color: colors.text }]}>No songs yet</Text>
      <Springy style={[styles.button, { backgroundColor: colors.card }]} onPress={onAdd}>
        <Text style={[styles.words, { color: colors.text }]}>Add your playlists</Text>
      </Springy>
    </View>
  );
}

const styles = StyleSheet.create({
  place: { alignItems: 'center', paddingTop: 16 },
  notes: { height: 48, flexDirection: 'row', gap: 24, alignItems: 'flex-end' },
  note: { fontSize: 32 },
  title: { marginTop: 12, fontSize: 17, fontWeight: '600' },
  button: { marginTop: 12, height: 44, borderRadius: 22, paddingHorizontal: 20, justifyContent: 'center' },
  words: { fontSize: 15, fontWeight: '600' },
});
