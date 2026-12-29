// What shows when every Mix is gone: the two of you where the cover was, and one button where "I'm on aux" sits.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AccessibilityInfo, Animated, Easing, Image, StyleSheet, Text, View } from 'react-native';
import type { dark } from './colors';
import { Breathing } from './JoinSession';
import { Springy } from './Motion';
import { CONTROL, RADIUS } from './sizes';

const SWAY_MS = 1600; // one way

type Person = { name: string; photo: string | null; ring: string };

// the two faces drift toward each other and apart
function Drift({ from, children }: { from: number; children: ReactNode }) {
  const [still, setStill] = useState(true);
  const sway = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then(setStill);
    const listener = AccessibilityInfo.addEventListener('reduceMotionChanged', setStill);
    return () => listener?.remove();
  }, []);
  useEffect(() => {
    if (still) return;
    const go = (toValue: number) => Animated.timing(sway, { toValue, duration: SWAY_MS, easing: Easing.inOut(Easing.sin), useNativeDriver: true });
    const loop = Animated.loop(Animated.sequence([go(1), go(0)]));
    loop.start();
    return () => loop.stop();
  }, [still, sway]);
  return <Animated.View style={{ transform: [{ translateX: still ? 0 : sway.interpolate({ inputRange: [0, 1], outputRange: [from, -from * 0.6] }) }] }}>{children}</Animated.View>;
}

export function NoMixes({ people, colors }: { people: Person[]; colors: typeof dark }) {
  return (
    <View>
      <View style={[styles.card, { backgroundColor: colors.card }]}>
        {people.map((person, place) => (
          <Drift key={place} from={place ? 6 : -6}>
            <View style={[styles.face, { borderColor: person.ring, backgroundColor: colors.line }, place > 0 && styles.overlap]} accessible accessibilityLabel={`${person.name}'s photo`}>
              {person.photo ? (
                <Image source={{ uri: person.photo }} style={styles.photo} />
              ) : (
                <Text style={[styles.letter, { color: colors.text }]}>{person.name.charAt(0).toUpperCase()}</Text>
              )}
            </View>
          </Drift>
        ))}
      </View>
      <Text style={[styles.title, { color: colors.text }]}>No Mixes yet</Text>
      <Text style={[styles.line, { color: colors.soft }]}>Make one and put both your songs in it.</Text>
    </View>
  );
}

export function MakeMix({ people, colors, onPress }: { people: Person[]; colors: typeof dark; onPress: () => void }) {
  return (
    <View style={styles.buttonPlace}>
      <Breathing ring={colors.aux}>
        <Springy style={[styles.button, { backgroundColor: colors.aux }]} onPress={onPress} accessibilityLabel="Make a Mix">
          <View style={[styles.dot, { backgroundColor: people[0].ring }]} />
          <Text style={[styles.buttonWords, { color: colors.onAux }]}>Make a Mix</Text>
          <View style={[styles.dot, { backgroundColor: people[1].ring }]} />
        </Springy>
      </Breathing>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { marginTop: 24, width: '100%', aspectRatio: 4 / 3, borderRadius: RADIUS.large, flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  face: { width: 96, height: 96, borderRadius: 48, borderWidth: 3, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  overlap: { marginLeft: -18 },
  photo: { width: '100%', height: '100%' },
  letter: { fontSize: 32, fontWeight: '600' },
  title: { marginTop: 16, fontSize: 24, fontWeight: '600' },
  line: { marginTop: 8, fontSize: 14 },
  buttonPlace: { position: 'absolute', left: 20, right: 20, bottom: 40 },
  button: { height: CONTROL.main, borderRadius: RADIUS.large, flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center' },
  buttonWords: { fontSize: 17, fontWeight: '600' },
  dot: { width: 10, height: 10, borderRadius: 5 },
});
