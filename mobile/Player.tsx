import { Ionicons } from '@expo/vector-icons';
import { useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Image, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { GestureDetector, GestureHandlerRootView, usePanGesture } from 'react-native-gesture-handler';
import Reanimated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { CircleQueue, clock, type QueueSong } from './CircleQueue';
import { TimeBar } from './TimeBar';
import { SongSwap } from './Changing';
import { Springy } from './Motion';
import { INK } from './colors';
import { CONTROL, RADIUS } from './sizes';
import { NoArt } from './NoArt';

export type Song = { id: string; title: string; artist: string; mine: boolean };

type Colors = { background: string; card: string; text: string; soft: string; line: string; me: string; her: string; meText: string; herText: string };

type Props = {
  playing: Song;
  paused: boolean;
  queue: QueueSong[];
  onMove: (key: string, order: QueueSong[]) => void;
  onRemove: (key: string) => void;
  covers: Record<string, string>;
  ringSongs: { id: string }[];
  mixName: string;
  myName: string;
  herName: string;
  colors: Colors;
  position: number;
  lengths: Record<string, number>;
  onPause: () => void;
  onNext: () => void;
  onPrevious: () => void;
  changing?: boolean;
  way?: 1 | -1;
  onSeek: (seconds: number) => void;
  onClose: () => void;
  startView?: 'player' | 'queue';
};

// no overshoot: the sheets should land, not wobble
const LAND = { damping: 32, stiffness: 260, overshootClamping: true };
const FLICK = 800; // points a second: this fast counts even if it was short

export function Player(props: Props) {
  const { playing, paused, queue, covers, myName, herName, colors } = props;
  const [view, setView] = useState<'player' | 'queue'>(props.startView ?? 'player');
  const screen = useWindowDimensions();
  const art = Math.min(screen.width - 104, Math.max(140, screen.height - 520));
  const accent = playing.mine ? colors.me : colors.her;
  const heart = playing.mine ? '🧡' : '🩵';
  const height = screen.height;
  const { onClose } = props; // the animation thread copies what it uses, so hand it just this

  // the queue is a second sheet waiting just below the screen, so it can come up under your finger
  const pull = useSharedValue(0); // how far the whole player has been pulled down
  const sheet = useSharedValue(view === 'queue' ? 0 : height);
  const pulled = useAnimatedStyle(() => ({ transform: [{ translateY: pull.value }] }));
  const raised = useAnimatedStyle(() => ({ transform: [{ translateY: sheet.value }] }));

  function openQueue() {
    setView('queue');
    sheet.value = withSpring(0, LAND);
  }

  // these run on the phone's animation thread, so the screen keeps up with the finger
  const playerSwipe = usePanGesture({
    testID: 'player-swipe',
    activeOffsetY: [-12, 12],
    failOffsetX: [-24, 24],
    onUpdate: (e) => {
      'worklet';
      pull.value = Math.max(e.translationY, 0);
      sheet.value = height + Math.min(e.translationY, 0);
    },
    onDeactivate: (e) => {
      'worklet';
      const speed = { ...LAND, velocity: e.velocityY };
      const down = !e.canceled && e.translationY > 0 && (e.translationY > 120 || e.velocityY > FLICK);
      const up = !e.canceled && e.translationY < 0 && (e.translationY < -80 || e.velocityY < -FLICK);
      if (down) {
        pull.value = withSpring(height, speed, () => scheduleOnRN(onClose));
        return;
      }
      pull.value = withSpring(0, speed);
      sheet.value = withSpring(up ? 0 : height, speed);
      if (up) scheduleOnRN(setView, 'queue');
    },
  });

  // only the top of the queue can be dragged: lower down belongs to scrolling
  const queueSwipe = usePanGesture({
    testID: 'queue-swipe',
    activeOffsetY: 12,
    onUpdate: (e) => {
      'worklet';
      sheet.value = Math.max(e.translationY, 0);
    },
    onDeactivate: (e) => {
      'worklet';
      const back = !e.canceled && (e.translationY > 120 || e.velocityY > FLICK);
      sheet.value = withSpring(back ? height : 0, { ...LAND, velocity: e.velocityY });
      if (back) scheduleOnRN(setView, 'player');
    },
  });

  // the arrow you pressed leans the way it goes, and springs back
  const lean = useRef({ previous: new Animated.Value(0), next: new Animated.Value(0) }).current;
  function skip(to: 'previous' | 'next') {
    AccessibilityInfo.isReduceMotionEnabled().then((still) => {
      if (still) return;
      Animated.sequence([
        Animated.timing(lean[to], { toValue: to === 'next' ? 8 : -8, duration: 90, useNativeDriver: true }),
        Animated.spring(lean[to], { toValue: 0, useNativeDriver: true, speed: 20, bounciness: 12 }),
      ]).start();
    });
    if (to === 'next') props.onNext();
    else props.onPrevious();
  }

  const cover = (id: string) => (covers[id] ? <Image source={{ uri: covers[id] }} style={styles.fill} /> : <NoArt colour={colors.soft} />);

  // the sheet you can't see must not be tappable or read aloud
  const hidden = (yes: boolean) => ({
    accessibilityElementsHidden: yes,
    importantForAccessibility: yes ? ('no-hide-descendants' as const) : ('auto' as const),
    pointerEvents: yes ? ('none' as const) : ('auto' as const),
  });

  return (
    <GestureHandlerRootView style={styles.root}>
      <Reanimated.View
        onAccessibilityEscape={props.onClose} // VoiceOver's "go back" gesture
        style={[styles.root, { backgroundColor: colors.background }, pulled]}>
        <GestureDetector gesture={playerSwipe}>
          <View style={styles.screen} {...hidden(view !== 'player')}>
            <View style={[styles.handle, { backgroundColor: colors.line }]} />
            <View style={styles.top}>
              <View style={styles.tap} />
              <Text style={[styles.small, styles.mixTitle, { color: colors.soft }]} numberOfLines={1}>{props.mixName}</Text>
              <View style={styles.tap} />
            </View>

            <View style={styles.body}>
            <View style={styles.middle}>
              <SongSwap song={playing} waiting={!!props.changing} way={props.way ?? 1} style={styles.group}>
              {(shown) => (
              <>
            {/* who picked it, in their heart colour. a long name shrinks to stay on one line */}
            <Text testID="player-picker" style={[styles.headline, { color: shown.mine ? colors.me : colors.her }]} numberOfLines={1} adjustsFontSizeToFit>
              {shown.mine ? myName : herName}
            </Text>

            <View style={{ height: art + 24, marginTop: 16 }}>
              {queue[0] && <View style={[styles.peek, { backgroundColor: colors.card }]}>{cover(queue[0].id)}</View>}
              <View style={[styles.backing, { width: art, height: art, backgroundColor: shown.mine ? colors.me : colors.her }]} />
              <View style={[styles.big, { width: art, height: art }]}>
                <View style={[styles.clip, { backgroundColor: colors.card }]}>{cover(shown.id)}</View>
              </View>
            </View>

            <Text testID="player-title" style={[styles.title, { color: colors.text }]} numberOfLines={1}>{shown.title}</Text>
            <Text style={[styles.artist, { color: colors.soft }]} numberOfLines={1}>{shown.artist}</Text>

              </>
              )}
              </SongSwap>

              {/* a new song is a new bar, so a finger still down cannot jump the next one */}
              <TimeBar key={playing.id} position={props.position} length={props.lengths[playing.id] ?? 200} colour={accent} track={colors.line} text={colors.soft} onSeek={props.lengths[playing.id] ? props.onSeek : undefined} />

            <View style={styles.controls}>
              <Springy style={styles.skip} onPress={() => skip('previous')} accessibilityLabel="Previous">
                <Animated.View style={{ transform: [{ translateX: lean.previous }] }}>
                  <Ionicons name="play-skip-back" size={32} color={colors.text} />
                </Animated.View>
              </Springy>
              <Springy style={[styles.pause, { backgroundColor: accent }]} onPress={props.onPause} accessibilityLabel={paused ? 'Play' : 'Pause'}>
                <Ionicons name={paused ? 'play' : 'pause'} size={34} color={INK} />
              </Springy>
              <Springy style={styles.skip} onPress={() => skip('next')} accessibilityLabel="Next">
                <Animated.View style={{ transform: [{ translateX: lean.next }] }}>
                  <Ionicons name="play-skip-forward" size={32} color={colors.text} />
                </Animated.View>
              </Springy>
            </View>

            </View>

            <Springy style={[styles.upNext, { backgroundColor: colors.card }]} onPress={openQueue}>
              <Text style={[styles.artist, { color: colors.text, flex: 1 }]} numberOfLines={1}>
                {queue[0] ? `Up next: ${queue[0].title} ${queue[0].mine ? '🧡' : '🩵'}` : 'Queue is empty'}
              </Text>
              <Ionicons name="chevron-up" size={20} color={colors.soft} />
            </Springy>
            </View>
          </View>
        </GestureDetector>

        <Reanimated.View style={[StyleSheet.absoluteFill, styles.screen, styles.toTheEnd, { backgroundColor: colors.background }, raised]} {...hidden(view !== 'queue')}>
          <GestureDetector gesture={queueSwipe}>
            <View style={styles.header}>
            <View style={[styles.handle, { backgroundColor: colors.line }]} />
            <View style={styles.top}>
              <View style={styles.tap} />
              <Text style={[styles.small, styles.mixTitle, { color: colors.soft }]} numberOfLines={1}>{props.mixName}</Text>
              <View style={styles.tap} />
            </View>
              {/* the player shrinks to one line above the queue */}
          <View style={styles.mini}>
            <View style={[styles.miniArt, { backgroundColor: colors.card }]}>{cover(playing.id)}</View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.artist, { color: colors.text }]} numberOfLines={1}>{playing.title}</Text>
              <Text style={[styles.small, { color: colors.soft }]} numberOfLines={1}>{playing.artist} · {heart}</Text>
            </View>
            <Springy style={styles.tap} onPress={props.onPause} accessibilityLabel={paused ? 'Play' : 'Pause'}>
              <Ionicons name={paused ? 'play' : 'pause'} size={24} color={colors.text} />
            </Springy>
          </View>
          <View style={[styles.track, { backgroundColor: colors.line }]}>
            <View testID="strip-progress" style={[styles.played, { backgroundColor: accent, width: `${Math.min(100, (props.position / (props.lengths[playing.id] ?? 200)) * 100)}%` }]} />
          </View>
            </View>
          </GestureDetector>
          <CircleQueue
            queue={queue}
            onMove={props.onMove}
            onRemove={props.onRemove}
            covers={covers}
            ringSongs={props.ringSongs}
            myName={myName}
            herName={herName}
            colors={colors}
            lengths={props.lengths}
            playing={playing}
          />
        </Reanimated.View>
      </Reanimated.View>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  handle: { alignSelf: 'center', width: 40, height: 5, borderRadius: 3 },
  root: { flex: 1 },
  header: { paddingBottom: 8 },
  screen: { flex: 1, paddingTop: 56, paddingHorizontal: 24, paddingBottom: 32 },
  toTheEnd: { paddingBottom: 0 }, // the queue scrolls to the bottom edge
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  tap: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  small: { fontSize: 14 },
  mixTitle: { flex: 1, textAlign: 'center' },
  body: { flex: 1, gap: 8 },
  middle: { flex: 1, justifyContent: 'center', gap: 8 },
  group: { gap: 8 },
  headline: { fontSize: 32, fontWeight: '900', letterSpacing: -0.5 },
  clip: { flex: 1, borderRadius: RADIUS.large, overflow: 'hidden' },
  fill: { width: '100%', height: '100%' },
  peek: { position: 'absolute', right: 0, top: -16, width: 136, height: 136, borderRadius: RADIUS.medium, overflow: 'hidden', transform: [{ rotate: '9deg' }] },
  backing: { position: 'absolute', left: 8, top: 14, borderRadius: RADIUS.large, transform: [{ rotate: '3deg' }] },
  big: { position: 'absolute', left: 8, top: 8, transform: [{ rotate: '-4deg' }], shadowColor: '#000', shadowOpacity: 0.5, shadowRadius: 24, shadowOffset: { width: 0, height: 16 } },
  title: { fontSize: 30, fontWeight: '800', marginTop: 8 },
  artist: { fontSize: 16 },
  controls: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 32, marginTop: 8 },
  skip: { width: 56, height: 56, alignItems: 'center', justifyContent: 'center' },
  pause: { width: 80, height: 80, borderRadius: 40, alignItems: 'center', justifyContent: 'center' },
  upNext: { height: CONTROL.main, borderRadius: RADIUS.large, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12 },
  mini: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingBottom: 12 },
  track: { height: 3, overflow: 'hidden' },
  played: { height: 3 },
  miniArt: { width: 56, height: 56, borderRadius: RADIUS.small, overflow: 'hidden' },
});
