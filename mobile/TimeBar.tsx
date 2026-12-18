import { useRef, useState } from 'react';
import { PanResponder, StyleSheet, Text, View } from 'react-native';
import { clock } from './CircleQueue'; // turns seconds into "3:24"

type Props = {
  position: number; // seconds into the song
  length: number; // the song's length in seconds
  colour: string; // the filled part
  track: string; // the empty part
  text: string;
  onSeek: (seconds: number) => void; // jump here
};

export function TimeBar(props: Props) {
  const [held, setHeld] = useState<number | null>(null); // where your finger is (0 to 1), while dragging
  const width = useRef(1); // how wide the bar is on screen
  const start = useRef(0); // where the touch began, in points from the left
  const latest = useRef(props);
  latest.current = props; // the finger-follower is made once, so it reads from here
  const at = (dx: number) => Math.max(0, Math.min(1, (start.current + dx) / width.current)); // finger -> 0..1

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
  knob: { position: 'absolute', width: 14, height: 14, borderRadius: 7, marginLeft: -7 }, // centred on the end of the fill
  knobHeld: { transform: [{ scale: 1.5 }] }, // grows while you drag it
  times: { flexDirection: 'row', justifyContent: 'space-between' },
  time: { fontSize: 12, fontVariant: ['tabular-nums'] }, // every digit the same width, so it doesn't wiggle
});
