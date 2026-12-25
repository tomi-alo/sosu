import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { Animated, Image, PanResponder, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { GestureDetector, ScrollView, usePanGesture } from 'react-native-gesture-handler';
import Reanimated, { cancelAnimation, useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

export type QueueSong = { key: string; id: string; title: string; artist: string; mine: boolean; queuedByMe: boolean; locked?: boolean; unconfirmed?: boolean };

type Colors = { background: string; card: string; text: string; soft: string; me: string; her: string; meText: string; herText: string };

type Props = {
  queue: QueueSong[];
  onMove: (key: string, order: QueueSong[]) => void;
  onRemove: (key: string) => void;
  covers: Record<string, string>;
  ringSongs: { id: string }[];
  myName: string;
  herName: string;
  colors: Colors;
  lengths: Record<string, number>;
  playing: { id: string; title: string }; // shown in the middle when the queue is empty
};

const RING = 20;
const ROW = 72;

export function clock(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
}

export function CircleQueue({ queue, onMove, onRemove, covers, ringSongs, myName, herName, colors, lengths, playing }: Props) {
  const screen = useWindowDimensions();
  const size = Math.min(screen.width - 96, screen.height * 0.32); // smaller, to leave room for the list
  const dot = size * 0.16;
  const big = size * 0.45; // the middle cover, with breathing room for its ring
  const radius = size * 0.28 + dot / 2; // measured from the middle, so the gap stays put if the covers change size

  const step = (2 * Math.PI) / RING;
  const [notch, setNotch] = useState(0);
  const length = Math.max(queue.length, 1);
  const index = ((notch % length) + length) % length; // which queued song the middle shows (wraps around)
  const song = queue[index];
  const centre = song ?? playing; // never leave the middle blank

  const wheel = useRef<ComponentRef<typeof View>>(null); // used to find where the middle of the circle is on the screen
  // the turning lives on the phone's animation thread, so a busy app cannot make the wheel stutter
  const angle = useSharedValue(0);
  const cx = useSharedValue(0);
  const cy = useSharedValue(0);
  const last = useSharedValue(0);
  const time = useSharedValue(0);
  const speed = useSharedValue(0);
  const felt = useSharedValue(0);

  // the app only hears about it when another song reaches the middle
  const reach = (at: number) => {
    Haptics.selectionAsync();
    setNotch(at);
  };

  // the phone decides this one, so it takes the finger before the page can start scrolling
  const circle = usePanGesture({
    testID: 'circle-spin',
    minDistance: 0,
    onBegin: (e) => {
      'worklet';
      cancelAnimation(angle); // a finger stops the wheel where it is
      last.value = Math.atan2(e.absoluteX - cx.value, cy.value - e.absoluteY);
      time.value = Date.now();
      speed.value = 0;
    },
    onUpdate: (e) => {
      'worklet';
      const now = Math.atan2(e.absoluteX - cx.value, cy.value - e.absoluteY);
      let change = now - last.value;
      if (change > Math.PI) change -= 2 * Math.PI; // crossing the bottom shouldn't count as a full turn back
      if (change < -Math.PI) change += 2 * Math.PI;
      speed.value = change / Math.max(Date.now() - time.value, 1);
      angle.value += change;
      last.value = now;
      time.value = Date.now();
      const reached = Math.round(angle.value / step);
      if (reached !== felt.value) {
        felt.value = reached;
        scheduleOnRN(reach, reached);
      }
    },
    onFinalize: () => {
      'worklet';
      const throwOn = Date.now() - time.value < 80 ? speed.value * 160 : 0;
      const target = Math.round((angle.value + throwOn) / step);
      angle.value = withSpring(target * step, { damping: 18, stiffness: 90 });
      if (target !== felt.value) {
        felt.value = target;
        scheduleOnRN(setNotch, target);
      }
    },
  });
  const turned = useAnimatedStyle(() => ({ transform: [{ rotate: `${angle.value}rad` }] }));

  // find the middle once the circle is on screen
  const measure = () => wheel.current?.measureInWindow((x, y, width, height) => {
    cx.value = x + width / 2;
    cy.value = y + height / 2;
  });

  const [drag, setDrag] = useState<{ key: string; to: number } | null>(null);
  // the order as it would be if you let go now
  function preview(key: string, to: number) {
    const held = queue.find((item) => item.key === key);
    if (!held) return queue; // it started playing while you held it
    const others = queue.filter((item) => item.key !== key);
    const locked = others.filter((item) => item.locked).length; // what Spotify already has stays on top
    others.splice(Math.max(to, locked), 0, held);
    return others;
  }
  const shown = drag ? preview(drag.key, drag.to) : queue;
  const movable = (key: string) => queue.some((item) => item.key === key && !item.locked);
  // Spotify can take the song while you hold it, and then its handle goes away without ever letting go
  useEffect(() => {
    if (drag && !movable(drag.key)) setDrag(null);
  }, [queue, drag]);
  const slotAt = (y: number) => Math.max(0, Math.min(queue.length - 1, Math.round(y / ROW)));

  return (
    <ScrollView testID="queue-scroll" scrollEnabled={!drag} alwaysBounceVertical showsVerticalScrollIndicator={false}>
      <GestureDetector gesture={circle}>
      <View>
      <View
        ref={wheel}
        onLayout={measure}
        onTouchStart={measure}
        accessibilityLabel="Spin to browse the queue"
        style={{ width: size, height: size, alignSelf: 'center' }}>
            {/* only this layer turns, like a record */}
            <Reanimated.View style={[StyleSheet.absoluteFill, turned]}>
              {Array.from({ length: RING }, (_, i) => {
                const uri = ringSongs.length ? covers[ringSongs[i % ringSongs.length].id] : undefined;
                const place = {
                  position: 'absolute' as const,
                  width: dot,
                  height: dot,
                  borderRadius: dot / 2,
                  left: size / 2 + radius * Math.sin(i * step) - dot / 2,
                  top: size / 2 - radius * Math.cos(i * step) - dot / 2,
                  backgroundColor: colors.card,
                  borderWidth: 2,
                  borderColor: colors.background,
                };
                return <View key={i} style={[place, styles.clip]}>{uri && <Image source={{ uri }} style={styles.fill} />}</View>;
              })}
            </Reanimated.View>
            <View style={[styles.floating, { width: big, height: big, borderRadius: big / 2, left: (size - big) / 2, top: (size - big) / 2, backgroundColor: colors.card }]}>
              <View style={[styles.clip, styles.fill, { borderRadius: big / 2 }]}>
                {covers[centre.id] && <Image testID="circle-centre-art" source={{ uri: covers[centre.id] }} style={styles.fill} />}
              </View>
              {}
              {song && <View pointerEvents="none" style={[styles.marker, { borderRadius: big / 2 + 7, borderColor: song.mine ? colors.me : colors.her }]} />}
            </View>
          </View>
      </View>
      </GestureDetector>

      {}
      {song && <Text testID="circle-place" style={[styles.place, { color: song.mine ? colors.meText : colors.herText }]}>{index === 0 ? 'Next' : `#${index + 1}`}</Text>}
      <Text testID="circle-caption" style={[styles.caption, { color: colors.text }]} numberOfLines={1}>
        {song ? song.title : `${playing.title} is playing, nothing queued`}
      </Text>

      <Text style={[styles.heading, { color: colors.text }]}>Up next</Text>
        <View style={{ height: queue.length * ROW }}>
          {queue.map((item) => (
            <Row
              key={item.key}
              song={item}
              index={shown.findIndex((other) => other.key === item.key)}
              held={drag?.key === item.key}
              cover={covers[item.id]}
              length={lengths[item.id]}
              owner={item.mine ? myName : herName}
              queuedBy={item.queuedByMe ? myName : herName}
              colors={colors}
              onMove={(y) => setDrag({ key: item.key, to: slotAt(y) })}
              onDrop={(y) => {
                if (movable(item.key)) onMove(item.key, preview(item.key, slotAt(y)));
                setDrag(null);
              }}
              onRemove={() => onRemove(item.key)}
            />
          ))}
        </View>
        <Text style={[styles.end, { color: colors.soft }]}>End of queue</Text>
    </ScrollView>
  );
}

type RowProps = {
  song: QueueSong;
  index: number;
  held: boolean;
  cover?: string;
  length?: number;
  owner: string;
  queuedBy: string;
  colors: Colors;
  onMove: (y: number) => void;
  onDrop: (y: number) => void;
  onRemove: () => void;
};

function Row(props: RowProps) {
  const { song, index, held, cover, length, owner, queuedBy, colors, onRemove } = props;
  const y = useRef(new Animated.Value(index * ROW)).current;
  const start = useRef(0);
  const latest = useRef(props); // the finger-follower is made once, so it reads the newest values from here
  latest.current = props;

  useEffect(() => {
    if (!held) Animated.spring(y, { toValue: index * ROW, useNativeDriver: true, speed: 20, bounciness: 0 }).start();
  }, [index, held, y]);

  const finger = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true, // the ≡ handle takes the touch
      onPanResponderTerminationRequest: () => false, // and keeps it, so the list doesn't scroll instead
      onPanResponderGrant: () => {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        start.current = latest.current.index * ROW;
        latest.current.onMove(start.current);
      },
      onPanResponderMove: (_, g) => {
        y.setValue(start.current + g.dy);
        latest.current.onMove(start.current + g.dy);
      },
      onPanResponderRelease: (_, g) => {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        latest.current.onDrop(start.current + g.dy);
      },
      onPanResponderTerminate: (_, g) => latest.current.onDrop(start.current + g.dy),
    }),
  ).current;

  return (
    <Animated.View style={[styles.row, { transform: [{ translateY: y }] }, held && [styles.held, { backgroundColor: colors.card }]]}>
      <View style={[styles.art, { backgroundColor: colors.card }]}>{cover && <Image source={{ uri: cover }} style={styles.fill} />}</View>
      <View style={{ flex: 1 }}>
        <Text style={[styles.songTitle, { color: colors.text }]} numberOfLines={1}>{song.title}</Text>
        <Text style={[styles.small, { color: colors.soft }]} numberOfLines={1}>{song.artist}{length ? ` · ${clock(length)}` : ''}</Text>
        <Text style={[styles.tiny, { color: colors.soft }]} numberOfLines={1}>{song.unconfirmed ? 'may not have queued' : `queued by ${queuedBy}`}</Text>
      </View>
      <Text accessibilityLabel={`${owner}'s song`}>{song.mine ? '🧡' : '🩵'}</Text>
      {/* Spotify already has a locked song, so it cannot be taken back */}
      {(!song.locked || song.unconfirmed) && (
        <Pressable style={styles.tap} onPress={onRemove} accessibilityLabel="Remove">
          <Ionicons name="close" size={18} color={colors.soft} />
        </Pressable>
      )}
      {!song.locked && (
        <View {...finger.panHandlers} style={styles.tap} accessibilityLabel="Drag to reorder">
          <Ionicons name="reorder-three" size={26} color={colors.soft} />
        </View>
      )}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  caption: { textAlign: 'center', fontSize: 16, fontWeight: '600', marginTop: 2 },
  heading: { fontSize: 20, fontWeight: '600', marginTop: 16, marginBottom: 8 },
  floating: { position: 'absolute', shadowColor: '#000', shadowOpacity: 0.55, shadowRadius: 20, shadowOffset: { width: 0, height: 12 } }, // lifts the middle cover above the ring
  clip: { overflow: 'hidden' },
  marker: { position: 'absolute', top: -7, right: -7, bottom: -7, left: -7, borderWidth: 2 },
  place: { textAlign: 'center', fontSize: 13, fontWeight: '600', marginTop: 12 },
  fill: { width: '100%', height: '100%' },
  small: { fontSize: 14 },
  tiny: { fontSize: 9 },
  end: { textAlign: 'center', fontSize: 13, paddingVertical: 16 },
  row: { position: 'absolute', left: 0, right: 0, top: 0, height: ROW, flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 12 },
  held: { zIndex: 1, shadowColor: '#000', shadowOpacity: 0.3, shadowRadius: 12, shadowOffset: { width: 0, height: 8 } },
  art: { width: 52, height: 52, borderRadius: 4, overflow: 'hidden' },
  songTitle: { fontSize: 16 },
  tap: { width: 36, height: 44, alignItems: 'center', justifyContent: 'center' },
});
