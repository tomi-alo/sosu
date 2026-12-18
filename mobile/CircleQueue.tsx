import { Ionicons } from '@expo/vector-icons'; // ready-made icons
import * as Haptics from 'expo-haptics'; // the little taps you feel
import { useEffect, useRef, useState, type ComponentRef } from 'react'; // useRef = a value that survives redraws
import { Animated, Image, PanResponder, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native'; // Animated = smooth movement

export type QueueSong = { key: string; id: string; title: string; artist: string; mine: boolean }; // key = unique per queue spot

type Colors = { background: string; card: string; text: string; soft: string; me: string; her: string };

type Props = {
  queue: QueueSong[]; // what plays next, in order
  setQueue: (next: QueueSong[]) => void; // save a new order
  covers: Record<string, string>; // song id -> picture address
  ringSongs: { id: string }[]; // songs whose covers make up the circle
  myName: string;
  herName: string;
  colors: Colors;
  lengths: Record<string, number>; // song id -> length in seconds
  playing: { id: string; title: string }; // shown in the middle when the queue is empty
};

const RING = 14; // how many covers make the circle
const ROW = 72; // height of one row in the list

export function clock(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`; // 204 -> "3:24"
}

export function CircleQueue({ queue, setQueue, covers, ringSongs, myName, herName, colors, lengths, playing }: Props) {
  const screen = useWindowDimensions();
  const size = Math.min(screen.width - 96, screen.height * 0.32); // smaller, to leave room for the list
  const dot = size * 0.22; // one small cover
  const big = size * 0.45; // the middle cover, with breathing room for its ring
  const radius = size / 2 - dot / 2; // middle of the circle to each small cover

  const step = (2 * Math.PI) / RING; // the angle from one cover to the next
  const [notch, setNotch] = useState(0); // how many steps the circle has been turned
  const length = Math.max(queue.length, 1);
  const index = ((notch % length) + length) % length; // which queued song the middle shows (wraps around)
  const song = queue[index];
  const centre = song ?? playing; // never leave the middle blank

  const felt = useRef(0); // the last cover you felt a tick for
  const turn = useRef(new Animated.Value(0)).current; // the circle's angle right now
  const wheel = useRef<ComponentRef<typeof View>>(null); // used to find where the middle of the circle is on the screen
  const spin = useRef({ cx: 0, cy: 0, angle: 0, last: 0, time: 0, speed: 0 }); // notes about the current spin

  // the angle of your finger around the middle of the circle
  const angleAt = (x: number, y: number) => Math.atan2(x - spin.current.cx, spin.current.cy - y);

  const finger = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (_, g) => {
        turn.stopAnimation((value) => (spin.current.angle = value)); // catch it if it is still spinning
        spin.current.last = angleAt(g.x0, g.y0);
        spin.current.time = Date.now();
        spin.current.speed = 0;
      },
      onPanResponderMove: (_, g) => {
        const now = angleAt(g.moveX, g.moveY);
        let change = now - spin.current.last;
        if (change > Math.PI) change -= 2 * Math.PI; // crossing the bottom shouldn't count as a full turn back
        if (change < -Math.PI) change += 2 * Math.PI;
        const time = Date.now();
        spin.current.speed = change / Math.max(time - spin.current.time, 1);
        spin.current.angle += change;
        spin.current.last = now;
        spin.current.time = time;
        turn.setValue(spin.current.angle); // follow the finger
        const reached = Math.round(spin.current.angle / step);
        if (reached !== felt.current) Haptics.selectionAsync(); // one tick for each cover that passes
        felt.current = reached;
        setNotch(reached);
      },
      onPanResponderRelease: (_, g) => {
        const throwOn = Date.now() - spin.current.time < 80 ? spin.current.speed * 160 : 0; // flicked? carry on a bit
        const target = Math.round((spin.current.angle + throwOn) / step); // land exactly on a cover
        spin.current.angle = target * step;
        felt.current = target;
        setNotch(target);
        Animated.spring(turn, { toValue: target * step, useNativeDriver: true, speed: 6, bounciness: 3 }).start();
      },
    }),
  ).current;

  // find the middle once the circle is on screen
  const measure = () => wheel.current?.measureInWindow((x, y, width, height) => {
    spin.current.cx = x + width / 2;
    spin.current.cy = y + height / 2;
  });

  const [drag, setDrag] = useState<{ key: string; to: number } | null>(null); // which row is held, and where it would land
  // the order as it would be if you let go now
  function preview(key: string, to: number) {
    const others = queue.filter((item) => item.key !== key);
    others.splice(to, 0, queue.find((item) => item.key === key)!);
    return others;
  }
  const shown = drag ? preview(drag.key, drag.to) : queue;
  const slotAt = (y: number) => Math.max(0, Math.min(queue.length - 1, Math.round(y / ROW)));

  const degrees = turn.interpolate({ inputRange: [-Math.PI, Math.PI], outputRange: ['-180deg', '180deg'] });

  return (
    <View style={styles.page}>
      <View
        ref={wheel}
        onLayout={measure}
        onTouchStart={measure}
        {...finger.panHandlers}
        accessibilityLabel="Spin to browse the queue"
        style={{ width: size, height: size, alignSelf: 'center' }}>
            {/* only this layer turns, like a record */}
            <Animated.View style={[StyleSheet.absoluteFill, { transform: [{ rotate: degrees }] }]}>
              {Array.from({ length: RING }, (_, i) => {
                const uri = covers[ringSongs[i % ringSongs.length].id];
                const place = {
                  position: 'absolute' as const,
                  width: dot,
                  height: dot,
                  borderRadius: dot / 2,
                  left: size / 2 + radius * Math.sin(i * step) - dot / 2,
                  top: size / 2 - radius * Math.cos(i * step) - dot / 2,
                  backgroundColor: colors.card,
                  borderWidth: 2,
                  borderColor: colors.background, // thin gap where covers overlap
                };
                return <View key={i} style={[place, styles.clip]}>{uri && <Image source={{ uri }} style={styles.fill} />}</View>;
              })}
            </Animated.View>
            <View style={[styles.floating, { width: big, height: big, borderRadius: big / 2, left: (size - big) / 2, top: (size - big) / 2, backgroundColor: colors.card }]}>
              <View style={[styles.clip, styles.fill, { borderRadius: big / 2 }]}>
                {covers[centre.id] && <Image testID="circle-centre-art" source={{ uri: covers[centre.id] }} style={styles.fill} />}
              </View>
              {/* a thin ring in the picker's colour marks the queued song */}
              {song && <View pointerEvents="none" style={[styles.marker, { borderRadius: big / 2 + 7, borderColor: song.mine ? colors.me : colors.her }]} />}
            </View>
          </View>

      {/* which song the middle is showing, and where it is in line */}
      {song && <Text testID="circle-place" style={[styles.place, { color: song.mine ? colors.me : colors.her }]}>{index === 0 ? 'Next' : `#${index + 1}`}</Text>}
      <Text testID="circle-caption" style={[styles.caption, { color: colors.text }]} numberOfLines={1}>
        {song ? song.title : `${playing.title} is playing, nothing queued`}
      </Text>

      <Text style={[styles.heading, { color: colors.text }]}>Up next</Text>
      <ScrollView scrollEnabled={!drag}>
        <View style={{ height: queue.length * ROW }}>
          {queue.map((item) => (
            <Row
              key={item.key}
              song={item}
              index={shown.findIndex((other) => other.key === item.key)}
              held={drag?.key === item.key}
              cover={covers[item.id]}
              length={lengths[item.id]}
              who={item.mine ? myName : herName}
              colors={colors}
              onMove={(y) => setDrag({ key: item.key, to: slotAt(y) })}
              onDrop={(y) => {
                setQueue(preview(item.key, slotAt(y)));
                setDrag(null);
              }}
              onRemove={() => setQueue(queue.filter((other) => other.key !== item.key))}
            />
          ))}
        </View>
      </ScrollView>
    </View>
  );
}

type RowProps = {
  song: QueueSong;
  index: number; // where this row should sit
  held: boolean;
  cover?: string;
  length?: number;
  who: string;
  colors: Colors;
  onMove: (y: number) => void;
  onDrop: (y: number) => void;
  onRemove: () => void;
};

function Row(props: RowProps) {
  const { song, index, held, cover, length, who, colors, onRemove } = props;
  const y = useRef(new Animated.Value(index * ROW)).current; // how far down the row is drawn
  const start = useRef(0); // where it was when you grabbed it
  const latest = useRef(props); // the finger-follower is made once, so it reads the newest values from here
  latest.current = props;

  // not held? glide to your place
  useEffect(() => {
    if (!held) Animated.spring(y, { toValue: index * ROW, useNativeDriver: true, speed: 20, bounciness: 0 }).start();
  }, [index, held, y]);

  const finger = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true, // the ≡ handle takes the touch
      onPanResponderTerminationRequest: () => false, // and keeps it, so the list doesn't scroll instead
      onPanResponderGrant: () => {
        start.current = latest.current.index * ROW;
        latest.current.onMove(start.current);
      },
      onPanResponderMove: (_, g) => {
        y.setValue(start.current + g.dy); // follow the finger exactly
        latest.current.onMove(start.current + g.dy);
      },
      onPanResponderRelease: (_, g) => latest.current.onDrop(start.current + g.dy),
      onPanResponderTerminate: (_, g) => latest.current.onDrop(start.current + g.dy),
    }),
  ).current;

  return (
    <Animated.View style={[styles.row, { transform: [{ translateY: y }] }, held && [styles.held, { backgroundColor: colors.card }]]}>
      <View style={[styles.art, { backgroundColor: colors.card }]}>{cover && <Image source={{ uri: cover }} style={styles.fill} />}</View>
      <View style={{ flex: 1 }}>
        <Text style={[styles.songTitle, { color: colors.text }]} numberOfLines={1}>{song.title}</Text>
        <Text style={[styles.small, { color: colors.soft }]} numberOfLines={1}>{song.artist}{length ? ` · ${clock(length)}` : ''}</Text>
      </View>
      <Text accessibilityLabel={`queued by ${who}`}>{song.mine ? '🧡' : '🩵'}</Text>
      <Pressable style={styles.tap} onPress={onRemove} accessibilityLabel="Remove">
        <Ionicons name="close" size={18} color={colors.soft} />
      </Pressable>
      <View {...finger.panHandlers} style={styles.tap} accessibilityLabel="Drag to reorder">
        <Ionicons name="reorder-three" size={26} color={colors.soft} />
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  caption: { textAlign: 'center', fontSize: 16, fontWeight: '600', marginTop: 2 },
  heading: { fontSize: 20, fontWeight: '600', marginTop: 16, marginBottom: 8 },
  floating: { position: 'absolute', shadowColor: '#000', shadowOpacity: 0.55, shadowRadius: 20, shadowOffset: { width: 0, height: 12 } }, // lifts the middle cover above the ring
  clip: { overflow: 'hidden' },
  marker: { position: 'absolute', top: -7, right: -7, bottom: -7, left: -7, borderWidth: 2 }, // thin, with a small gap around the cover
  place: { textAlign: 'center', fontSize: 13, fontWeight: '600', marginTop: 12 },
  fill: { width: '100%', height: '100%' },
  small: { fontSize: 14 },
  row: { position: 'absolute', left: 0, right: 0, top: 0, height: ROW, flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 12 },
  held: { zIndex: 1, shadowColor: '#000', shadowOpacity: 0.3, shadowRadius: 12, shadowOffset: { width: 0, height: 8 } }, // lifted above the others
  art: { width: 52, height: 52, borderRadius: 4, overflow: 'hidden' },
  songTitle: { fontSize: 16 },
  tap: { width: 36, height: 44, alignItems: 'center', justifyContent: 'center' },
});
