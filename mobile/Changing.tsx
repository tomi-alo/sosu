import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AccessibilityInfo, Animated, Easing, type StyleProp, type ViewStyle } from 'react-native';

// One motion per change of song: while we wait to hear which song comes next, the old one only dims and
// shrinks. Once it is known there is a single slide, old one out and new one in.
export function SongSwap<T extends { id: string }>({ song, waiting, way, style, children }: {
  song: T;
  waiting: boolean;
  way: 1 | -1; // 1 leaves to the left, as for "next"
  style?: StyleProp<ViewStyle>;
  children: (shown: T) => ReactNode;
}) {
  const [heldId, setHeldId] = useState(song.id);
  const last = useRef(song); // what is on screen, kept while it leaves
  if (heldId === song.id) last.current = song;
  const shown = last.current;
  const next = useRef(song);
  next.current = song;
  const side = useRef(new Animated.Value(0)).current;
  const rest = useRef(new Animated.Value(0)).current;
  const [still, setStill] = useState(false);

  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then(setStill);
  }, []);

  const dimmed = waiting || heldId !== song.id;
  useEffect(() => {
    Animated.timing(rest, { toValue: dimmed ? 1 : 0, duration: 180, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [dimmed, rest]);

  // run again for every change on either side, so a song that changes back mid-slide is never left showing
  useEffect(() => {
    if (heldId === song.id) {
      Animated.timing(side, { toValue: 0, duration: 300, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
      return;
    }
    Animated.timing(side, { toValue: -way, duration: 160, easing: Easing.in(Easing.cubic), useNativeDriver: true }).start(({ finished }) => {
      if (!finished) return;
      side.setValue(way); // comes in from the other side
      setHeldId(next.current.id);
    });
  }, [song.id, heldId]);

  const opacity = Animated.multiply(
    side.interpolate({ inputRange: [-1, 0, 1], outputRange: [0, 1, 0] }),
    rest.interpolate({ inputRange: [0, 1], outputRange: [1, 0.45] }),
  );
  const transform = still ? [] : [
    { translateX: side.interpolate({ inputRange: [-1, 1], outputRange: [-90, 90] }) },
    { scale: rest.interpolate({ inputRange: [0, 1], outputRange: [1, 0.94] }) },
  ];
  return (
    <Animated.View testID={waiting ? 'changing' : undefined} style={[style, { opacity, transform }]}>
      {children(shown)}
    </Animated.View>
  );
}
