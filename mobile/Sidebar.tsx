import { Ionicons } from '@expo/vector-icons';
import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Image, Modal, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { GestureDetector, GestureHandlerRootView, usePanGesture } from 'react-native-gesture-handler';
import Reanimated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { CardHost, notice } from './Cards';
import { VEIL, type dark } from './colors';
import { SpotifyCard } from './ConnectSpotify';
import { ImportDetail, ImportHistory } from './ImportHistory';
import { Appear, Springy } from './Motion';
import { Playlists, type Importing } from './Playlists';
import type { Imported, Playlist } from './server';
import { SongPicker } from './SongPicker';
import { SERVICE_NAME } from './words';
import { RADIUS } from './sizes';

export type Mode = 'Auto' | 'Light' | 'Dark';

type Colors = typeof dark;

type Props = {
  visible: boolean;
  onSignOut?: () => void;
  onClose: () => void;
  myName: string;
  herName: string;
  onRename: (who: 'myName' | 'herName') => void;
  myPhoto: string | null;
  onPhoto: () => void;
  herPhoto: string | null;
  onHerPhoto: () => void;
  mode: Mode;
  onMode: (mode: Mode) => void;
  colors: Colors;
  veil: { colour: string; opacity: Animated.Value };
  startPage: 'menu' | 'lists';
  importing: Importing;
};

const WIDTH = 312;
const AWAY = 80; // how far right counts as "take me back"

type Page = 'menu' | 'lists' | 'songs' | 'history' | 'detail';

const LAND = { damping: 32, stiffness: 260, overshootClamping: true }; // no bounce

// a rightward swipe, and nothing else: up and down still scrolls. What you are leaving follows your finger
function useSwipeBack(testID: string, width: number, back: () => void) {
  const x = useSharedValue(0);
  const gesture = usePanGesture({
    testID,
    activeOffsetX: 20,
    failOffsetY: [-12, 12],
    onUpdate: (e) => {
      'worklet';
      x.value = Math.max(0, e.translationX);
    },
    onDeactivate: (e) => {
      'worklet';
      if (!e.canceled && e.translationX >= AWAY) x.value = withSpring(width, LAND, () => scheduleOnRN(back));
      else x.value = withSpring(0, LAND);
    },
  });
  const style = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));
  return { gesture, style, x };
}

export function Sidebar({ visible, onClose, myName, herName, onRename, myPhoto, onPhoto, herPhoto, onHerPhoto, mode, onMode, colors, veil, onSignOut, startPage, importing }: Props) {
  const [page, setPage] = useState<Page>('menu');
  const [past, setPast] = useState<{ mixId: string; list: Imported[] } | null>(null); // the history last read, and whose
  const [opened, setOpened] = useState<Imported | null>(null);
  const [list, setList] = useState<Playlist | null>(null); // the playlist whose songs are open
  const [picked, setPicked] = useState<string[]>([]); // whole playlists ticked
  const [all, setAll] = useState(false);
  const [onLink, setOnLink] = useState(false); // the link side of the playlists, and what was pasted there
  const [link, setLink] = useState('');
  const slide = useRef(new Animated.Value(WIDTH)).current;
  const [explaining, setExplaining] = useState(false); // why the service can't be switched
  const styles = makeStyles(colors);
  const screen = useWindowDimensions().width;
  const shut = useSwipeBack('menu-swipe', WIDTH, onClose);
  const toMenu = useSwipeBack('lists-swipe', screen, () => setPage('menu'));
  const toLists = useSwipeBack('history-swipe', screen, () => setPage('lists'));
  const toHistory = useSwipeBack('detail-swipe', screen, () => setPage('history'));
  const toListsFromSongs = useSwipeBack('songs-swipe', screen, () => setPage('lists'));
  // ticks last until you leave the playlists
  useEffect(() => {
    if (page !== 'menu' && visible) return;
    setPicked([]);
    setAll(false);
    setOnLink(false);
    setLink('');
  }, [page, visible]);
  // whatever was swiped off comes back in its place the next time it is shown
  useEffect(() => {
    if (visible) shut.x.value = toMenu.x.value = toListsFromSongs.x.value = toLists.x.value = toHistory.x.value = 0;
  }, [visible, page]);

  useEffect(() => {
    if (!visible) return;
    setPage(startPage);
    setExplaining(false);
    slide.setValue(WIDTH);
    Animated.timing(slide, { toValue: 0, duration: 260, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [visible]);

  const chevron = <Ionicons name="chevron-forward" size={20} color={colors.soft} />;
  // every page past the menu goes back exactly one step
  const under = {
    lists: { swipe: toMenu, back: 'menu', title: 'Our playlists' },
    songs: { swipe: toListsFromSongs, back: 'lists', title: list?.name },
    history: { swipe: toLists, back: 'lists', title: 'Import history' },
    detail: { swipe: toHistory, back: 'history', title: opened?.name },
  } as const;
  const here = page === 'menu' ? null : under[page];

  return (
    <Modal visible={visible} animationType="fade" transparent onRequestClose={onClose}>
      {/* a Modal is its own window, so gestures need their own root inside it */}
      <GestureHandlerRootView style={styles.fill}>
      {!here ? (
        <GestureDetector key="menu" gesture={shut.gesture}>
        <View style={styles.fill}>
          <Pressable style={styles.dim} onPress={onClose} accessibilityLabel="Close menu" />
          <Reanimated.View pointerEvents="box-none" style={[StyleSheet.absoluteFill, shut.style]}>
          <Animated.View style={[styles.panel, { transform: [{ translateX: slide }] }]}>
          <ScrollView contentContainerStyle={styles.panelContent} alwaysBounceVertical={false} showsVerticalScrollIndicator={false}>
            <View style={styles.who}>
              <Springy style={styles.photo} onPress={onPhoto} accessibilityLabel="Change your photo">
                {myPhoto ? <Image source={{ uri: myPhoto }} style={styles.image} /> : <Text style={styles.letter}>{myName.charAt(0).toUpperCase()}</Text>}
              </Springy>
              <View style={styles.fill}>
                <Springy style={[styles.tall, styles.low]} onPress={() => onRename('myName')} accessibilityLabel="Change your name">
                  <Text style={styles.name} numberOfLines={1}>{myName}</Text>
                </Springy>
                <Springy style={[styles.tall, styles.high]} onPress={() => onRename('herName')} accessibilityLabel={`Change ${herName}'s name`}>
                  <Text style={styles.soft} numberOfLines={1}>with {herName}</Text>
                </Springy>
              </View>
              <Springy style={styles.theirPhoto} onPress={onHerPhoto} accessibilityLabel={`Change ${herName}'s photo`}>
                {herPhoto ? <Image source={{ uri: herPhoto }} style={styles.image} /> : <Text style={styles.body}>{herName.charAt(0).toUpperCase()}</Text>}
              </Springy>
            </View>

            <Text style={styles.label}>Appearance</Text>
            <View style={styles.segments}>
              {(['Auto', 'Light', 'Dark'] as const).map((each) => (
                <Springy key={each} style={[styles.segment, mode === each && styles.chosen]} onPress={() => onMode(each)} accessibilityLabel={each} accessibilityState={{ selected: mode === each }}>
                  <Text style={styles.body}>{each}</Text>
                </Springy>
              ))}
            </View>

            <Text style={styles.label}>Music</Text>
            <SpotifyCard colors={colors} hers={!importing.isTomi} />
            <Springy style={styles.line} onPress={() => setExplaining(!explaining)} accessibilityLabel="Switch music service">
              <Text style={styles.body}>Switch music service</Text>
              <Ionicons name={explaining ? 'chevron-down' : 'chevron-forward'} size={20} color={colors.soft} />
            </Springy>
            {explaining && (
              <Appear>
                <Text style={[styles.soft, styles.why]}>You play on {importing.isTomi ? SERVICE_NAME.spotify : SERVICE_NAME.apple}. It can't be switched: sosu is set up for one Spotify person and one Apple Music person.</Text>
              </Appear>
            )}
            {importing.mixId && (
              <Springy style={[styles.card, styles.row]} onPress={() => setPage('lists')} accessibilityLabel="Our playlists">
                <View>
                  <Text style={styles.strong}>Our playlists</Text>
                  <Text style={[styles.soft, styles.under]}>Add or resync</Text>
                </View>
                {chevron}
              </Springy>
            )}

            <View style={styles.foot}>
              <Text style={styles.soft}>sosu {require('./app.json').expo.version}</Text>
              <Springy style={styles.tall} onPress={onSignOut ?? (() => notice('Sign-in is not set up yet', { bad: true }))} accessibilityLabel="Sign out">
                <Text style={styles.body}>Sign out</Text>
              </Springy>
            </View>
          </ScrollView>
          </Animated.View>
          </Reanimated.View>
        </View>
        </GestureDetector>
      ) : (
        <GestureDetector key={page} gesture={here.swipe.gesture}>
        <View style={styles.fill}>
        <View pointerEvents="none" style={styles.dim} />
        <Reanimated.View style={[styles.fill, here.swipe.style]}>
        <Appear from="right" style={styles.page}>
        {page === 'songs' && list && importing.mixId ? (
          // its own list scrolls, so a long playlist only draws what is on screen
          <View style={[styles.fill, styles.pageContent]}>
            <Springy style={styles.back} onPress={() => setPage(here.back)} accessibilityLabel="Back">
              <Ionicons name="chevron-back" size={24} color={colors.text} />
            </Springy>
            <Text style={styles.title}>{here.title}</Text>
            <SongPicker key={`${importing.mixId} ${list.id}`} {...importing} mixId={importing.mixId} playlist={list} colors={colors} onImport={() => setPage('lists')} onName={(name) => setList({ ...list, name })} />
          </View>
        ) : (
          <ScrollView contentContainerStyle={styles.pageContent} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets alwaysBounceVertical={false} directionalLockEnabled>
            <Springy style={styles.back} onPress={() => setPage(here.back)} accessibilityLabel="Back">
              <Ionicons name="chevron-back" size={24} color={colors.text} />
            </Springy>
            <Text style={styles.title}>{here.title}</Text>

            {page === 'lists' && (
              <>
                <Text style={[styles.soft, styles.under]}>Songs go into {importing.mixName}</Text>
                <Springy style={[styles.card, styles.row, styles.past]} onPress={() => setPage('history')} accessibilityLabel="Import history">
                  <Text style={styles.strong}>Import history</Text>
                  {chevron}
                </Springy>
                <Playlists
                  {...importing}
                  colors={colors}
                  ticked={{ picked, setPicked, all, setAll, onLink, setOnLink, link, setLink }}
                  onOpen={(one) => {
                    setList(one);
                    setPage('songs');
                  }}
                />
              </>
            )}
            {page === 'history' && importing.mixId && (
              <>
                <Text style={[styles.soft, styles.under]}>{importing.mixName}</Text>
                <ImportHistory
                  server={importing.server}
                  mixId={importing.mixId}
                  list={past?.mixId === importing.mixId ? past.list : null}
                  onList={(list) => setPast({ mixId: importing.mixId!, list })}
                  running={importing.run.running}
                  onUndo={importing.run.undo}
                  theirName={herName}
                  onOpen={(one) => {
                    setOpened(one);
                    setPage('detail');
                  }}
                  colors={colors}
                />
              </>
            )}
            {page === 'detail' && opened && <ImportDetail one={opened} colors={colors} />}
          </ScrollView>
        )}
        </Appear>
        </Reanimated.View>
        </View>
        </GestureDetector>
      )}
      {visible && <CardHost colors={colors} />}
      </GestureHandlerRootView>
      {/* the menu is its own window, above the page, so it needs its own copy of the fade */}
      <Animated.View testID="theme-veil" pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: veil.colour, opacity: veil.opacity }]} />
    </Modal>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    fill: { flex: 1 },
    dim: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: VEIL },
    panel: { position: 'absolute', top: 0, right: 0, bottom: 0, width: WIDTH, backgroundColor: colors.panel, borderTopLeftRadius: RADIUS.sheet, borderBottomLeftRadius: RADIUS.sheet },
    panelContent: { flexGrow: 1, paddingTop: 64, paddingHorizontal: 24, paddingBottom: 40 },
    who: { flexDirection: 'row', alignItems: 'center', gap: 16 },
    photo: { width: 72, height: 72, borderRadius: 36, overflow: 'hidden', backgroundColor: colors.card, alignItems: 'center', justifyContent: 'center' },
    theirPhoto: { width: 44, height: 44, borderRadius: 22, overflow: 'hidden', backgroundColor: colors.card, alignItems: 'center', justifyContent: 'center' },
    image: { width: '100%', height: '100%' },
    letter: { color: colors.text, fontSize: 32, fontWeight: '600' },
    tall: { minHeight: 44, justifyContent: 'center' },
    low: { justifyContent: 'flex-end' },
    high: { justifyContent: 'flex-start', paddingTop: 4 },
    name: { color: colors.text, fontSize: 24, fontWeight: '600' },
    body: { color: colors.text, fontSize: 15 },
    strong: { color: colors.text, fontSize: 16, fontWeight: '600' },
    soft: { color: colors.soft, fontSize: 14 },
    under: { marginTop: 4 },
    why: { marginBottom: 12 },
    label: { color: colors.soft, fontSize: 14, marginTop: 32, marginBottom: 8 },
    segments: { flexDirection: 'row', gap: 4, padding: 4, borderRadius: RADIUS.large, backgroundColor: colors.background },
    segment: { flex: 1, height: 44, borderRadius: RADIUS.medium, alignItems: 'center', justifyContent: 'center' },
    chosen: { backgroundColor: colors.line },
    card: { padding: 16, borderRadius: RADIUS.large, backgroundColor: colors.card },
    past: { marginTop: 20, minHeight: 56 },
    row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    line: { height: 44, marginVertical: 8, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    foot: { marginTop: 'auto', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    page: { flex: 1, backgroundColor: colors.background },
    pageContent: { paddingTop: 56, paddingHorizontal: 20, paddingBottom: 40 },
    back: { width: 44, height: 44, marginLeft: -12, alignItems: 'center', justifyContent: 'center' },
    title: { color: colors.text, fontSize: 24, fontWeight: '600', marginTop: 8 },
  });
