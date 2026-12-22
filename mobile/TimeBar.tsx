import { useRef, useState } from 'react';
import { PanResponder, StyleSheet, Text, View } from 'react-native';
import { clock } from './CircleQueue';

type Props = {
  position: number;
  length: number;
  colour: string;
  track: string;
  text: string;
  onSeek: (seconds: number) => void;
};

export function TimeBar(props: Props) {
  const [held, setHeld] = useState<number | null>(null);
  const width = useRef(1);
  const start = useRef(0);
  const latest = useRef(props);
  latest.current = props; // the finger-follower is made once, so it reads from here
  const at = (dx: number) => Math.max(0, Math.min(1, (start.current + dx) / width.current));

  const finger = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false, // keep the touch, so dragging here never closes the player
      onPanResponderGrant: (event) => {
        start.current = event.nativeEvent.locationX;
        setHeld(at(0));
      },
      onPanResponderMove: (_, g) => setHeld(at(g.dx)),
      onPanResponderRelease: (_, g) => {
        latest.current.onSeek(Math.floor(at(g.dx) * latest.current.length)); // jump once, when you let go
        setHeld(null);
      },
      onPanResponderTerminate: () => setHeld(null),
    }),
  ).current;

  const part = held ?? Math.min(props.position / props.length, 1);
  return (
    <View>
      {/* a tall invisible area around a thin bar, so it is easy to grab */}
      <View testID="time-bar" {...finger.panHandlers} style={styles.grab} onLayout={(e) => (width.current = e.nativeEvent.layout.width)}>
        <View pointerEvents="none" style={[styles.track, { backgroundColor: props.track }]}>
          <View style={[styles.filled, { width: `${part * 100}%`, backgroundColor: props.colour }]} />
        </View>
        <View pointerEvents="none" style={[styles.knob, { left: `${part * 100}%`, backgroundColor: props.colour }, held !== null && styles.knobHeld]} />
      </View>
      <View style={styles.times}>
        <Text style={[styles.time, { color: props.text }]}>{clock(part * props.length)}</Text>
        <Text style={[styles.time, { color: props.text }]}>{clock(props.length)}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  grab: { height: 32, justifyContent: 'center' },
  track: { height: 6, borderRadius: 3, overflow: 'hidden' },
  filled: { height: 6 },
  knob: { position: 'absolute', width: 14, height: 14, borderRadius: 7, marginLeft: -7 },
  knobHeld: { transform: [{ scale: 1.5 }] },
  times: { flexDirection: 'row', justifyContent: 'space-between' },
  time: { fontSize: 12, fontVariant: ['tabular-nums'] }, // every digit the same width, so it doesn't wiggle
});
