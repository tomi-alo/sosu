// How far into the song Spotify is. It cannot be dragged: the server has no "jump to" yet.
import { StyleSheet, Text, View } from 'react-native';
import { clock } from './CircleQueue';

type Props = { position: number; length: number; colour: string; track: string; text: string };

export function TimeBar(props: Props) {
  const part = props.length ? Math.min(props.position / props.length, 1) : 0;
  return (
    <View>
      <View testID="time-bar" style={styles.place}>
        <View style={[styles.track, { backgroundColor: props.track }]}>
          <View style={[styles.filled, { width: `${part * 100}%`, backgroundColor: props.colour }]} />
        </View>
      </View>
      <View style={styles.times}>
        <Text style={[styles.time, { color: props.text }]}>{clock(part * props.length)}</Text>
        <Text style={[styles.time, { color: props.text }]}>{clock(props.length)}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  place: { height: 32, justifyContent: 'center' },
  track: { height: 6, borderRadius: 3, overflow: 'hidden' },
  filled: { height: 6 },
  times: { flexDirection: 'row', justifyContent: 'space-between' },
  time: { fontSize: 12, fontVariant: ['tabular-nums'] }, // every digit the same width, so it doesn't wiggle
});
