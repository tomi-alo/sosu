// How far into the song you are. Drag along it and let go to jump there.
import { useState } from 'react';
import { StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import { scheduleOnRN } from 'react-native-worklets';
import { clock } from './CircleQueue';

type Props = { position: number; length: number; colour: string; track: string; text: string; onSeek?: (seconds: number) => void };

export function TimeBar(props: Props) {
  const screen = useWindowDimensions().width;
  const [width, setWidth] = useState(screen - 48); // until the phone has measured it
  const [held, setHeld] = useState<number | null>(null); // where your finger is, in seconds

  const move = (x: number) => setHeld(Math.round(Math.max(0, Math.min(x / width, 1)) * props.length));
  const drop = (x: number, canceled: boolean) => {
    setHeld(null);
    // the very end would skip to the next song
    if (!canceled) props.onSeek?.(Math.max(0, Math.min(Math.round((x / width) * props.length), props.length - 1)));
  };
  const drag = usePanGesture({
    testID: 'seek',
    enabled: !!props.onSeek,
    activeOffsetX: [-4, 4],
    failOffsetY: [-12, 12], // up and down belongs to the player
    onUpdate: (e) => {
      'worklet';
      scheduleOnRN(move, e.x);
    },
    onDeactivate: (e) => {
      'worklet';
      scheduleOnRN(drop, e.x, e.canceled);
    },
  });

  const at = held ?? props.position;
  const part = props.length ? Math.min(at / props.length, 1) : 0;
  return (
    <View>
      <GestureDetector gesture={drag}>
        <View testID="time-bar" style={styles.place} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
          <View style={[styles.track, { backgroundColor: props.track }]}>
            <View style={[styles.filled, { width: `${part * 100}%`, backgroundColor: props.colour }]} />
          </View>
          {held !== null && <View style={[styles.knob, { left: `${part * 100}%`, backgroundColor: props.colour }]} />}
        </View>
      </GestureDetector>
      <View style={styles.times}>
        <Text testID="time-now" style={[styles.time, { color: props.text }]}>{clock(part * props.length)}</Text>
        <Text style={[styles.time, { color: props.text }]}>{clock(props.length)}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  place: { height: 32, justifyContent: 'center' },
  track: { height: 6, borderRadius: 3, overflow: 'hidden' },
  filled: { height: 6 },
  knob: { position: 'absolute', width: 16, height: 16, borderRadius: 8, marginLeft: -8 },
  times: { flexDirection: 'row', justifyContent: 'space-between' },
  time: { fontSize: 12, fontVariant: ['tabular-nums'] }, // every digit the same width, so it doesn't wiggle
});
