import { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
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
  const spot = useRef(0); // where the finger is now, from 0 to 1
  const move = (x: number) => {
    spot.current = Math.max(0, Math.min(1, x / width.current));
    setHeld(spot.current);
  };

  // it takes the finger the moment you touch it, so dragging here never closes the player
  const drag = usePanGesture({
    testID: 'time-bar-drag',
    runOnJS: true,
    minDistance: 0,
    onBegin: (e) => {
      start.current = e.x;
      move(e.x);
    },
    onUpdate: (e) => move(start.current + e.translationX),
    onFinalize: () => {
      props.onSeek(Math.floor(spot.current * props.length)); // jump once, when you let go
      setHeld(null);
    },
  });

  const part = held ?? Math.min(props.position / props.length, 1);
  return (
    <View>
      {/* a tall invisible area around a thin bar, so it is easy to grab */}
      <GestureDetector gesture={drag}>
      <View testID="time-bar" style={styles.grab} onLayout={(e) => (width.current = e.nativeEvent.layout.width)}>
        <View pointerEvents="none" style={[styles.track, { backgroundColor: props.track }]}>
          <View style={[styles.filled, { width: `${part * 100}%`, backgroundColor: props.colour }]} />
        </View>
        <View pointerEvents="none" style={[styles.knob, { left: `${part * 100}%`, backgroundColor: props.colour }, held !== null && styles.knobHeld]} />
      </View>
      </GestureDetector>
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
