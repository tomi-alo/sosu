import { Ionicons } from '@expo/vector-icons';
import { useEffect, useRef, useState } from 'react';
import { Alert, Animated, Easing, Image, Modal, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { GestureDetector, GestureHandlerRootView, usePanGesture } from 'react-native-gesture-handler';
import Reanimated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { SpotifyCard } from './ConnectSpotify';
import { Appear, Springy } from './Motion';
import { Playlists, type Importing } from './Playlists';
import { SERVICE_NAME } from './words';

export type Mode = 'Auto' | 'Light' | 'Dark';

type Colors = { background: string; panel: string; card: string; text: string; soft: string; line: string; me: string; her: string; meText: string; herText: string };

type Props = {
  visible: boolean;
  onSignOut?: () => void;
  onClose: () => void;
  myName: string;
  herName: string;
  onRename: (who: 'myName' | 'herName') => void;
  myPhoto: string | null;
  onPhoto: () => void;
  mode: Mode;
  onMode: (mode: Mode) => void;
  colors: Colors;
  veil: { colour: string; opacity: Animated.Value };
  startPage: 'menu' | 'lists';
  importing: Importing;
};

const WIDTH = 312;
const AWAY = 80; // how far right counts as "take me back"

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

export function Sidebar({ visible, onClose, myName, herName, onRename, myPhoto, onPhoto, mode, onMode, colors, veil, onSignOut, startPage, importing }: Props) {
  const [page, setPage] = useState<'menu' | 'lists'>('menu');
  const slide = useRef(new Animated.Value(WIDTH)).current;
  const [explaining, setExplaining] = useState(false); // why the service can't be switched
  const styles = makeStyles(colors);
  const screen = useWindowDimensions().width;
  const shut = useSwipeBack('menu-swipe', WIDTH, onClose);
  const toMenu = useSwipeBack('lists-swipe', screen, () => setPage('menu'));
  // whatever was swiped off comes back in its place the next time it is shown
  useEffect(() => {
    if (visible) shut.x.value = toMenu.x.value = 0;
  }, [visible, page]);

  useEffect(() => {
    if (!visible) return;
    setPage(startPage);
    setExplaining(false);
    slide.setValue(WIDTH);
    Animated.timing(slide, { toValue: 0, duration: 260, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [visible]);

  const chevron = <Ionicons name="chevron-forward" size={20} color={colors.soft} />;

  return (
    <Modal visible={visible} animationType="fade" transparent onRequestClose={onClose}>
      {/* a Modal is its own window, so gestures need their own root inside it */}
      <GestureHandlerRootView style={styles.fill}>
      {page === 'menu' ? (
        <GestureDetector key="menu" gesture={shut.gesture}>
        <View style={styles.fill}>
          <Pressable style={styles.dim} onPress={onClose} accessibilityLabel="Close menu" />
          <Reanimated.View pointerEvents="box-none" style={[StyleSheet.absoluteFill, shut.style]}>
          <Animated.View style={[styles.panel, { transform: [{ translateX: slide }] }]}>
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
              <Springy style={styles.tall} onPress={onSignOut ?? (() => Alert.alert('Sign-in is not set up yet'))} accessibilityLabel="Sign out">
                <Text style={styles.body}>Sign out</Text>
              </Springy>
            </View>
          </Animated.View>
          </Reanimated.View>
        </View>
        </GestureDetector>
      ) : (
        <GestureDetector key="lists" gesture={toMenu.gesture}>
        <View style={styles.fill}>
        <View pointerEvents="none" style={styles.dim} />
        <Reanimated.View style={[styles.fill, toMenu.style]}>
        <Appear from="right" style={styles.page}>
        <ScrollView contentContainerStyle={styles.pageContent} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets alwaysBounceVertical={false} directionalLockEnabled>
          <Springy style={styles.back} onPress={() => setPage('menu')} accessibilityLabel="Back">
            <Ionicons name="chevron-back" size={24} color={colors.text} />
          </Springy>
          <Text style={styles.title}>Our playlists</Text>
          <Text style={[styles.soft, styles.under]}>Their songs go into {importing.mixName}</Text>

          <Playlists {...importing} colors={colors} />
        </ScrollView>
        </Appear>
        </Reanimated.View>
        </View>
        </GestureDetector>
      )}
      </GestureHandlerRootView>
      {/* the menu is its own window, above the page, so it needs its own copy of the fade */}
      <Animated.View testID="theme-veil" pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: veil.colour, opacity: veil.opacity }]} />
    </Modal>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    fill: { flex: 1 },
    dim: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: '#00000080' },
    panel: { position: 'absolute', top: 0, right: 0, bottom: 0, width: WIDTH, paddingTop: 64, paddingHorizontal: 24, paddingBottom: 40, backgroundColor: colors.panel, borderTopLeftRadius: 24, borderBottomLeftRadius: 24 },
    who: { flexDirection: 'row', alignItems: 'center', gap: 16 },
    photo: { width: 72, height: 72, borderRadius: 36, overflow: 'hidden', backgroundColor: colors.card, alignItems: 'center', justifyContent: 'center' },
    image: { width: '100%', height: '100%' },
    letter: { color: colors.text, fontSize: 28, fontWeight: '600' },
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
    segments: { flexDirection: 'row', gap: 4, padding: 4, borderRadius: 14, backgroundColor: colors.background },
    segment: { flex: 1, height: 44, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
    chosen: { backgroundColor: colors.line },
    card: { padding: 16, borderRadius: 16, backgroundColor: colors.card },
    row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    line: { height: 44, marginVertical: 8, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    foot: { marginTop: 'auto', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    page: { flex: 1, backgroundColor: colors.background },
    pageContent: { paddingTop: 56, paddingHorizontal: 20, paddingBottom: 40 },
    back: { width: 44, height: 44, marginLeft: -12, alignItems: 'center', justifyContent: 'center' },
    title: { color: colors.text, fontSize: 24, fontWeight: '600', marginTop: 8 },
  });
