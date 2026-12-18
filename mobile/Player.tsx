import { Ionicons } from '@expo/vector-icons'; // ready-made icons
import { useRef, useState } from 'react';
import { Animated, Easing, Image, PanResponder, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { CircleQueue, clock, type QueueSong } from './CircleQueue'; // the circle and the queue list
import { TimeBar } from './TimeBar'; // the bar you can drag to jump in the song

export type Song = { id: string; title: string; artist: string; mine: boolean };

type Colors = { background: string; card: string; text: string; soft: string; line: string; me: string; her: string };

type Props = {
  playing: Song;
  paused: boolean;
  queue: QueueSong[];
  setQueue: (next: QueueSong[]) => void;
  covers: Record<string, string>; // song id -> picture address
  ringSongs: { id: string }[];
  myName: string;
  herName: string;
  colors: Colors;
  position: number; // seconds into the song
  lengths: Record<string, number>;
  onSeek: (seconds: number) => void;
  onPause: () => void;
  onNext: () => void;
  onPrevious: () => void;
  onClose: () => void;
  startView?: 'player' | 'queue'; // which screen to open on
};

const INK = '#161513'; // dark words that read well on orange and blue

export function Player(props: Props) {
  const { playing, paused, queue, covers, myName, herName, colors } = props;
  const [view, setView] = useState<'player' | 'queue'>(props.startView ?? 'player'); // which of the two is showing
  const fade = useRef(new Animated.Value(1)).current;
  const art = useWindowDimensions().width - 104; // size of the big cover
  const accent = playing.mine ? colors.me : colors.her; // the colour of whoever picked this song
  const heart = playing.mine ? '🧡' : '🩵';

  const slide = useRef(new Animated.Value(0)).current; // moves only the content, not the whole screen

  // fade out, change what is showing, fade back in
  function go(to: 'player' | 'queue') {
    Animated.timing(fade, { toValue: 0, duration: 180, useNativeDriver: true }).start(() => {
      setView(to);
      Animated.timing(fade, { toValue: 1, duration: 320, useNativeDriver: true }).start();
    });
  }

  // swipe down: the screen follows your finger, then closes (or steps back to the player)
  const height = useWindowDimensions().height;
  const pull = useRef(new Animated.Value(0)).current; // how far the screen has been pulled down
  // swiping back: the content carries on downward and fades, then the screen before it eases in
  function goBack() {
    const to = 'player';
    Animated.parallel([
      Animated.timing(slide, { toValue: 160, duration: 160, useNativeDriver: true }),
      Animated.timing(fade, { toValue: 0, duration: 160, useNativeDriver: true }),
    ]).start(() => {
      setView(to);
      slide.setValue(-16); // start a little high
      Animated.parallel([
        Animated.timing(slide, { toValue: 0, duration: 280, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
        Animated.timing(fade, { toValue: 1, duration: 280, useNativeDriver: true }),
      ]).start();
    });
  }
  const latest = useRef({ view, goBack, close: props.onClose, next: props.onNext, previous: props.onPrevious }); // the finger-follower is made once, so it reads from here
  latest.current = { view, goBack, close: props.onClose, next: props.onNext, previous: props.onPrevious };
  const settle = () => {
    Animated.spring(pull, { toValue: 0, useNativeDriver: true, bounciness: 0 }).start();
    Animated.spring(slide, { toValue: 0, useNativeDriver: true, bounciness: 0 }).start();
  };
  const swipe = useRef(
    PanResponder.create({
      // only take over for a clearly downward drag; taps, the circle and the ≡ handles keep their touches
      onStartShouldSetPanResponder: () => true, // a touch nothing else wants (empty space) is ours from the start
      onMoveShouldSetPanResponder: (_, g) => g.dy > 12 && g.dy > Math.abs(g.dx) * 1.5,
      // on the player screen only, a clear downward drag wins even if it began on the cover or a button
      onMoveShouldSetPanResponderCapture: (_, g) => latest.current.view === 'player' && g.dy > 12 && g.dy > Math.abs(g.dx) * 1.5,
      // on the player the whole screen follows your finger; on the queue and circle only the content does
      onPanResponderMove: (_, g) => (latest.current.view === 'player' ? pull : slide).setValue(Math.max(g.dy, 0)),
      onPanResponderRelease: (_, g) => {
        if (g.dy < 120 && g.vy < 0.8) return settle(); // too small and too slow: spring back
        if (latest.current.view === 'player') {
          Animated.timing(pull, { toValue: height, duration: 220, useNativeDriver: true }).start(latest.current.close);
        } else {
          latest.current.goBack();
        }
      },
      onPanResponderTerminate: settle,
    }),
  ).current;

  // changing song: the old cover slides away, then the new one slides in from the other side
  const side = useRef(new Animated.Value(0)).current;
  const busy = useRef(false); // stops a double tap starting a second slide halfway through
  function change(direction: 1 | -1, apply: () => void) {
    if (busy.current) return;
    busy.current = true;
    Animated.timing(side, { toValue: -direction, duration: 220, easing: Easing.in(Easing.cubic), useNativeDriver: true }).start(() => {
      apply(); // swap the song while nothing is visible
      side.setValue(direction);
      Animated.timing(side, { toValue: 0, duration: 420, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start(() => (busy.current = false));
    });
  }
  const moving = {
    opacity: side.interpolate({ inputRange: [-1, 0, 1], outputRange: [0, 1, 0] }),
    transform: [{ translateX: side.interpolate({ inputRange: [-1, 1], outputRange: [-120, 120] }) }],
  };

  const cover = (id: string) => covers[id] && <Image source={{ uri: covers[id] }} style={styles.fill} />;

  return (
    <Animated.View
      {...swipe.panHandlers}
      onAccessibilityEscape={props.onClose} // VoiceOver's "go back" gesture
      style={[styles.screen, { backgroundColor: colors.background, transform: [{ translateY: pull }] }]}>
      {/* the little handle says "pull me down" */}
      <View style={[styles.handle, { backgroundColor: colors.line }]} />
      <View style={styles.top}>
        <View style={styles.tap} />
        <Text style={[styles.small, { color: colors.soft }]}>Car Mix</Text>
        <View style={styles.tap} />
      </View>

      <Animated.View style={[styles.body, { opacity: fade, transform: [{ translateY: slide }] }]}>
        {view === 'player' && (
          <>
            <View style={styles.middle}>
              <Animated.View style={[styles.group, moving]}>
            {/* who picked it, in their heart colour. a long name shrinks to stay on one line */}
            <Text testID="player-picker" style={[styles.headline, { color: accent }]} numberOfLines={1} adjustsFontSizeToFit>
              {playing.mine ? myName : herName}
            </Text>

            <View style={{ height: art + 24, marginTop: 16 }}>
              {queue[0] && <View style={[styles.peek, { backgroundColor: colors.card }]}>{cover(queue[0].id)}</View>}
              <View style={[styles.backing, { width: art, height: art, backgroundColor: accent }]} />
              <View style={[styles.big, { width: art, height: art }]}>
                <View style={[styles.clip, { backgroundColor: colors.card }]}>{cover(playing.id)}</View>
              </View>
            </View>

            <Text testID="player-title" style={[styles.title, { color: colors.text }]} numberOfLines={1}>{playing.title}</Text>
            <Text style={[styles.artist, { color: colors.soft }]}>{playing.artist}</Text>

              </Animated.View>

              <TimeBar position={props.position} length={props.lengths[playing.id] ?? 200} colour={accent} track={colors.line} text={colors.soft} onSeek={props.onSeek} />

            <View style={styles.controls}>
              <Pressable style={styles.skip} onPress={() => change(-1, () => latest.current.previous())} accessibilityLabel="Previous">
                <Ionicons name="play-skip-back" size={32} color={colors.text} />
              </Pressable>
              <Pressable style={[styles.pause, { backgroundColor: accent }]} onPress={props.onPause} accessibilityLabel={paused ? 'Play' : 'Pause'}>
                <Ionicons name={paused ? 'play' : 'pause'} size={34} color={INK} />
              </Pressable>
              <Pressable style={styles.skip} onPress={() => change(1, () => latest.current.next())} accessibilityLabel="Next">
                <Ionicons name="play-skip-forward" size={32} color={colors.text} />
              </Pressable>
            </View>

            </View>

            <Pressable style={[styles.upNext, { backgroundColor: colors.card }]} onPress={() => go('queue')}>
              <Text style={[styles.artist, { color: colors.text, flex: 1 }]} numberOfLines={1}>
                {queue[0] ? `Up next: ${queue[0].title} ${queue[0].mine ? '🧡' : '🩵'}` : 'Queue is empty'}
              </Text>
              <Ionicons name="chevron-up" size={20} color={colors.soft} />
            </Pressable>
          </>
        )}

        {view === 'queue' && (
          // the player shrinks to one line above the queue
          <View style={[styles.mini, { borderBottomColor: accent }]}>
            <View style={[styles.miniArt, { backgroundColor: colors.card }]}>{cover(playing.id)}</View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.artist, { color: colors.text }]} numberOfLines={1}>{playing.title}</Text>
              <Text style={[styles.small, { color: colors.soft }]}>{playing.artist} · {heart}</Text>
            </View>
            <Pressable style={styles.tap} onPress={props.onPause} accessibilityLabel={paused ? 'Play' : 'Pause'}>
              <Ionicons name={paused ? 'play' : 'pause'} size={24} color={colors.text} />
            </Pressable>
          </View>
        )}

        {view === 'queue' && (
          <CircleQueue
            queue={queue}
            setQueue={props.setQueue}
            covers={covers}
            ringSongs={props.ringSongs}
            myName={myName}
            herName={herName}
            colors={colors}
            lengths={props.lengths}
            playing={playing}
          />
        )}
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  handle: { alignSelf: 'center', width: 40, height: 5, borderRadius: 3 },
  screen: { flex: 1, paddingTop: 56, paddingHorizontal: 24, paddingBottom: 32 },
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  tap: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  small: { fontSize: 14 },
  body: { flex: 1, gap: 8 },
  middle: { flex: 1, justifyContent: 'center', gap: 8 }, // spare space is shared above and below
  group: { gap: 8 },
  headline: { fontSize: 32, fontWeight: '900', letterSpacing: -0.5 },
  clip: { flex: 1, borderRadius: 16, overflow: 'hidden' },
  fill: { width: '100%', height: '100%' },
  peek: { position: 'absolute', right: 0, top: -16, width: 136, height: 136, borderRadius: 12, overflow: 'hidden', transform: [{ rotate: '9deg' }] }, // next cover peeking out
  backing: { position: 'absolute', left: 8, top: 14, borderRadius: 16, transform: [{ rotate: '3deg' }] }, // colour card behind
  big: { position: 'absolute', left: 8, top: 8, transform: [{ rotate: '-4deg' }], shadowColor: '#000', shadowOpacity: 0.5, shadowRadius: 24, shadowOffset: { width: 0, height: 16 } },
  title: { fontSize: 30, fontWeight: '800', marginTop: 8 },
  artist: { fontSize: 16 },
  controls: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 32, marginTop: 8 },
  skip: { width: 56, height: 56, alignItems: 'center', justifyContent: 'center' },
  pause: { width: 80, height: 80, borderRadius: 40, alignItems: 'center', justifyContent: 'center' },
  upNext: { height: 56, borderRadius: 16, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12 },
  mini: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingBottom: 12, borderBottomWidth: 3 },
  miniArt: { width: 56, height: 56, borderRadius: 8, overflow: 'hidden' },
});
