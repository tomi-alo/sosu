import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useEffect, useState } from 'react';
import { Image, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { GestureDetector, ScrollView, usePanGesture } from 'react-native-gesture-handler';
import Reanimated, {
  cancelAnimation,
  measure,
  scrollTo,
  useAnimatedReaction,
  useAnimatedRef,
  useAnimatedStyle,
  useFrameCallback,
  useScrollOffset,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { RADIUS, FLOATING } from './sizes';
import { NoArt } from './NoArt';
import { SwipeToQueue } from './SwipeToQueue';
import { useReduceMotion } from './useReduceMotion';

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
const SLOP = 8; // a finger wobbles this much without meaning to drag
const EDGE = 90; // holding a song this close to the top or bottom of the list scrolls it
const FASTEST = 14; // points a frame
const SETTLE = { damping: 30, stiffness: 300 };
const Scroller = Reanimated.createAnimatedComponent(ScrollView);

// how far to scroll this frame: faster the deeper into the edge the finger is, and still the same past it
export function edgeSpeed(finger: number, top: number, height: number) {
  'worklet';
  const up = top + EDGE - finger;
  const down = finger - (top + height - EDGE);
  if (up > 0) return -FASTEST * Math.min(up / EDGE, 1);
  if (down > 0) return FASTEST * Math.min(down / EDGE, 1);
  return 0;
}

export function clock(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
}

export function CircleQueue({ queue, onMove, onRemove, covers, ringSongs, myName, herName, colors, lengths, playing }: Props) {
  const screen = useWindowDimensions();
  const still = useReduceMotion();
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

  // the turning lives on the phone's animation thread, so a busy app cannot make the wheel stutter
  const angle = useSharedValue(0);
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
      last.value = Math.atan2(e.x - size / 2, size / 2 - e.y); // measured inside the wheel, wherever the page has moved it
      time.value = Date.now();
      speed.value = 0;
    },
    onUpdate: (e) => {
      'worklet';
      const now = Math.atan2(e.x - size / 2, size / 2 - e.y);
      let change = now - last.value;
      if (change > Math.PI) change -= 2 * Math.PI; // crossing the bottom shouldn't count as a full turn back
      if (change < -Math.PI) change += 2 * Math.PI;
      speed.value = change / Math.max(Date.now() - time.value, 8); // two reports in the same instant are not a throw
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

  // the order if you let go on slot `to`
  function preview(key: string, to: number) {
    const item = queue.find((other) => other.key === key);
    if (!item) return queue; // it started playing while you held it
    const others = queue.filter((other) => other.key !== key);
    const taken = others.filter((other) => other.locked).length; // what Spotify already has stays on top
    others.splice(Math.max(to, taken), 0, item);
    return others;
  }
  const movable = (key: string) => queue.some((item) => item.key === key && !item.locked);
  const locked = queue.filter((item) => item.locked).length;
  const count = queue.length;
  const tick = () => Haptics.selectionAsync();

  // While you hold a song, everything about it lives on the animation thread, like the wheel.
  const [held, setHeld] = useState<string | null>(null);
  const [drops, setDrops] = useState(0); // tells every row to go back where the list says it belongs
  const holding = useSharedValue('');
  const from = useSharedValue(0); // where the held song is in the list now
  const grabbed = useSharedValue(0); // where your finger took it, which the list moving does not change
  const moved = useSharedValue(false);
  const dragged = useSharedValue(false); // the finger itself has moved; only then may the list scroll
  const to = useSharedValue(0);
  const heldY = useSharedValue(0);
  const finger = useSharedValue(0);
  const fingerStart = useSharedValue(0);
  const scrollStart = useSharedValue(0);
  const scroller = useAnimatedRef<any>();
  const offset = useScrollOffset(scroller);
  const listTop = useSharedValue(0); // where "Up next" rows begin inside the scrolling page
  const viewHeight = useSharedValue(0);
  const contentHeight = useSharedValue(0);

  // the held row follows the finger AND the scrolling under it
  const follow = () => {
    'worklet';
    const distance = finger.value - fingerStart.value + (offset.value - scrollStart.value);
    const y = Math.max(locked * ROW, Math.min(grabbed.value * ROW + distance, (count - 1) * ROW));
    heldY.value = y;
    const slot = Math.round(y / ROW);
    if (slot !== to.value) {
      to.value = slot;
      moved.value = true;
      scheduleOnRN(tick);
    }
  };

  useFrameCallback(() => {
    'worklet';
    if (!holding.value || !dragged.value) return;
    const box = measure(scroller);
    if (!box) return;
    let speed = edgeSpeed(finger.value, box.pageY, box.height);
    if (!speed) return;
    // going up stops at the top of the list, so a held song does not drag you back to the wheel
    const lowest = Math.min(offset.value, listTop.value + locked * ROW);
    const highest = Math.max(contentHeight.value - viewHeight.value, 0);
    const next = Math.max(lowest, Math.min(offset.value + speed, highest));
    if (next === offset.value) return;
    scrollTo(scroller, 0, next, false);
    follow();
  });

  const lift = (key: string) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setHeld(key);
  };
  const letGo = () => {
    holding.value = '';
    setHeld(null);
    setDrops((n) => n + 1);
  };
  const drop = (key: string, slot: number) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    // a finger that never left its row moved nothing, even if the list moved under it
    if (slot >= 0 && movable(key) && slot !== queue.findIndex((item) => item.key === key)) onMove(key, preview(key, slot));
    letGo();
  };
  // Spotify can take the song while you hold it, and then its handle goes away without ever letting go
  useEffect(() => {
    if (held && !movable(held)) letGo();
  }, [queue, held]);

  const drag = { holding, from, grabbed, moved, dragged, to, heldY, finger, fingerStart, scrollStart, offset, follow, lift, drop };

  return (
    <Scroller
      ref={scroller}
      testID="queue-scroll"
      style={styles.scroller}
      contentContainerStyle={styles.scrolled}
      scrollEnabled={!held}
      alwaysBounceVertical
      showsVerticalScrollIndicator={false}
      scrollEventThrottle={16}
      onLayout={(e) => (viewHeight.value = e.nativeEvent.layout.height)}
      onContentSizeChange={(_, height) => (contentHeight.value = height)}>
      <GestureDetector gesture={circle}>
      <View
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
                {covers[centre.id] ? <Image testID="circle-centre-art" source={{ uri: covers[centre.id] }} style={styles.fill} /> : <NoArt colour={colors.soft} size={40} />}
              </View>
              {}
              {song && <View pointerEvents="none" style={[styles.marker, { borderRadius: big / 2 + 7, borderColor: song.mine ? colors.me : colors.her }]} />}
            </View>
          </View>
      </GestureDetector>

      {}
      {song && <Text testID="circle-place" style={[styles.place, { color: song.mine ? colors.meText : colors.herText }]}>{index === 0 ? 'Next' : `#${index + 1}`}</Text>}
      <Text testID="circle-caption" style={[styles.caption, { color: colors.text }]} numberOfLines={1}>
        {song ? song.title : `${playing.title} is playing, nothing queued`}
      </Text>

      <Text style={[styles.heading, { color: colors.text }]}>Up next</Text>
        <View style={{ height: queue.length * ROW }} onLayout={(e) => (listTop.value = e.nativeEvent.layout.y)}>
          {queue.map((item, place) => (
            <Row
              key={item.key}
              song={item}
              index={place}
              held={held === item.key}
              dragging={held !== null}
              still={still}
              drops={drops}
              drag={drag}
              cover={covers[item.id]}
              length={lengths[item.id]}
              owner={item.mine ? myName : herName}
              queuedBy={item.queuedByMe ? myName : herName}
              colors={colors}
              onRemove={() => onRemove(item.key)}
            />
          ))}
        </View>
        <Text style={[styles.end, { color: colors.soft }]}>End of queue</Text>
    </Scroller>
  );
}

type Shared<T> = { value: T };
type Drag = {
  holding: Shared<string>;
  from: Shared<number>;
  grabbed: Shared<number>;
  moved: Shared<boolean>;
  dragged: Shared<boolean>;
  to: Shared<number>;
  heldY: Shared<number>;
  finger: Shared<number>;
  fingerStart: Shared<number>;
  scrollStart: Shared<number>;
  offset: Shared<number>;
  follow: () => void;
  lift: (key: string) => void;
  drop: (key: string, slot: number) => void;
};

type RowProps = {
  song: QueueSong;
  index: number;
  held: boolean;
  dragging: boolean; // this song or another
  still: boolean; // Reduce Motion is on
  drops: number;
  drag: Drag;
  cover?: string;
  length?: number;
  owner: string;
  queuedBy: string;
  colors: Colors;
  onRemove: () => void;
};

function Row(props: RowProps) {
  const { song, index, held, dragging, still, drops, drag, cover, length, owner, queuedBy, colors, onRemove } = props;
  const { holding, from, grabbed, moved, dragged, to, heldY, finger, fingerStart, scrollStart, offset, follow, lift, drop } = drag;
  const y = useSharedValue(index * ROW);
  const key = song.key;

  useEffect(() => {
    if (!held) y.value = withSpring(index * ROW, SETTLE);
    else from.value = index; // a song started while you hold this one
  }, [index, held, drops]);

  // the held row sits under the finger
  useAnimatedReaction(
    () => (holding.value === key ? heldY.value : null),
    (at) => {
      if (at !== null) y.value = at;
    },
  );
  // every other row steps out of its way
  useAnimatedReaction(
    () => {
      if (!holding.value || holding.value === key) return null;
      if (index > from.value && index <= to.value) return (index - 1) * ROW;
      if (index < from.value && index >= to.value) return (index + 1) * ROW;
      return index * ROW;
    },
    (at, before) => {
      if (at !== null && at !== before) y.value = withSpring(at, SETTLE);
    },
  );

  // the handle takes the finger at once, before the list can scroll
  const grip = usePanGesture({
    testID: `drag-${key}`,
    minDistance: 0,
    onBegin: (e) => {
      'worklet';
      from.value = index;
      grabbed.value = index;
      moved.value = false;
      dragged.value = false;
      to.value = index;
      heldY.value = index * ROW;
      finger.value = e.absoluteY;
      fingerStart.value = e.absoluteY;
      scrollStart.value = offset.value;
      holding.value = key;
      scheduleOnRN(lift, key);
    },
    onUpdate: (e) => {
      'worklet';
      finger.value = e.absoluteY;
      if (Math.abs(e.absoluteY - fingerStart.value) > SLOP) dragged.value = true;
      follow();
    },
    onFinalize: () => {
      'worklet';
      if (holding.value !== key) return; // it was taken from under your finger
      holding.value = '';
      scheduleOnRN(drop, key, moved.value ? to.value : -1);
    },
  });
  const placed = useAnimatedStyle(() => ({ transform: [{ translateY: y.value }] }));
  const removable = !song.locked || !!song.unconfirmed; // Spotify already has a locked song, so it cannot be taken back

  return (
    <Reanimated.View style={[styles.row, placed, held && [styles.held, { backgroundColor: colors.card }]]}>
      <SwipeToQueue id={`queued-${key}`} leaves={!still} off={dragging || !removable} onRemove={onRemove}>
        <View style={styles.line}>
          <View style={[styles.art, { backgroundColor: colors.card }]}>{cover ? <Image source={{ uri: cover }} style={styles.fill} /> : <NoArt colour={colors.soft} />}</View>
          <View
            testID={`queued-${song.title}`}
            style={{ flex: 1 }}
            accessible
            accessibilityActions={removable ? [{ name: 'remove', label: 'Remove' }] : undefined}
            onAccessibilityAction={onRemove}>
            <Text style={[styles.songTitle, { color: colors.text }]} numberOfLines={1}>{song.title}</Text>
            <Text style={[styles.small, { color: colors.soft }]} numberOfLines={1}>{song.artist}{length ? ` · ${clock(length)}` : ''}</Text>
            <Text style={[styles.tiny, { color: colors.soft }]} numberOfLines={1}>{song.unconfirmed ? 'may not have queued' : `queued by ${queuedBy}`}</Text>
          </View>
          <Text accessibilityLabel={`${owner}'s song`}>{song.mine ? '🧡' : '🩵'}</Text>
          {song.locked ? (
            <View style={styles.tap} />
          ) : (
            <GestureDetector gesture={grip}>
              <View style={styles.tap} accessibilityLabel="Drag to reorder">
                <Ionicons name="reorder-three" size={24} color={colors.soft} />
              </View>
            </GestureDetector>
          )}
        </View>
      </SwipeToQueue>
    </Reanimated.View>
  );
}

const styles = StyleSheet.create({
  caption: { textAlign: 'center', fontSize: 16, fontWeight: '600', marginTop: 4 },
  heading: { fontSize: 20, fontWeight: '600', marginTop: 16, marginBottom: 8 },
  floating: { position: 'absolute', shadowColor: '#000', shadowOpacity: 0.55, shadowRadius: 20, shadowOffset: { width: 0, height: 12 } }, // lifts the middle cover above the ring
  clip: { overflow: 'hidden' },
  marker: { position: 'absolute', top: -7, right: -7, bottom: -7, left: -7, borderWidth: 2 },
  place: { textAlign: 'center', fontSize: 13, fontWeight: '600', marginTop: 12 },
  fill: { width: '100%', height: '100%' },
  small: { fontSize: 14, marginTop: 4 },
  tiny: { fontSize: 9, marginTop: 4 },
  end: { textAlign: 'center', fontSize: 13, paddingVertical: 16 },
  scroller: { marginHorizontal: -24 }, // so the card under a held song can reach past the words with its shadow
  scrolled: { paddingHorizontal: 24, paddingBottom: 32 },
  row: { position: 'absolute', left: -12, right: -12, paddingHorizontal: 12, top: 0, height: ROW, borderRadius: RADIUS.medium },
  line: { height: ROW, flexDirection: 'row', alignItems: 'center', gap: 8 },
  held: { zIndex: 1, ...FLOATING },
  art: { width: 48, height: 48, borderRadius: RADIUS.small, overflow: 'hidden' },
  songTitle: { fontSize: 16 },
  tap: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
});
