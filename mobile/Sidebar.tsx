import { Ionicons } from '@expo/vector-icons';
import { useEffect, useRef, useState } from 'react';
import { Alert, Animated, Easing, Image, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Springy } from './Motion';

export type Mode = 'Auto' | 'Light' | 'Dark';

type Colors = { background: string; panel: string; card: string; text: string; soft: string; line: string; me: string; her: string };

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
};

const WIDTH = 312;

export function Sidebar({ visible, onClose, myName, herName, onRename, myPhoto, onPhoto, mode, onMode, colors, veil, onSignOut }: Props) {
  const [page, setPage] = useState<'menu' | 'lists'>('menu');
  const [link, setLink] = useState('');
  const slide = useRef(new Animated.Value(WIDTH)).current;
  const styles = makeStyles(colors);

  useEffect(() => {
    if (!visible) return;
    setPage('menu');
    slide.setValue(WIDTH);
    Animated.timing(slide, { toValue: 0, duration: 260, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [visible]);

  const chevron = <Ionicons name="chevron-forward" size={20} color={colors.soft} />;

  return (
    <Modal visible={visible} animationType="fade" transparent onRequestClose={onClose}>
      {page === 'menu' ? (
        <View style={styles.fill}>
          <Pressable style={styles.dim} onPress={onClose} accessibilityLabel="Close menu" />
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
                <Pressable key={each} style={[styles.segment, mode === each && styles.chosen]} onPress={() => onMode(each)} accessibilityLabel={each} accessibilityState={{ selected: mode === each }}>
                  <Text style={styles.body}>{each}</Text>
                </Pressable>
              ))}
            </View>

            <Text style={styles.label}>Music</Text>
            <View style={styles.card}>
              <Text style={styles.strong}>Spotify</Text>
              <Text style={[styles.soft, styles.under]}>Not connected yet</Text>
            </View>
            <Springy style={styles.line} onPress={() => Alert.alert('Apple Music comes later')} accessibilityLabel="Switch music service">
              <Text style={styles.body}>Switch music service</Text>
              {chevron}
            </Springy>
            <Springy style={[styles.card, styles.row]} onPress={() => setPage('lists')} accessibilityLabel="Our playlists">
              <View>
                <Text style={styles.strong}>Our playlists</Text>
                <Text style={[styles.soft, styles.under]}>Add or resync</Text>
              </View>
              {chevron}
            </Springy>

            <View style={styles.foot}>
              <Text style={styles.soft}>sosu {require('./app.json').expo.version}</Text>
              <Springy style={styles.tall} onPress={onSignOut ?? (() => Alert.alert('Sign-in is not set up yet'))} accessibilityLabel="Sign out">
                <Text style={styles.body}>Sign out</Text>
              </Springy>
            </View>
          </Animated.View>
        </View>
      ) : (
        <ScrollView style={styles.page} contentContainerStyle={styles.pageContent} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
          <Springy style={styles.back} onPress={() => setPage('menu')} accessibilityLabel="Back">
            <Ionicons name="chevron-back" size={24} color={colors.text} />
          </Springy>
          <Text style={styles.title}>Our playlists</Text>
          <Text style={[styles.soft, styles.under]}>Their songs go into Car Mix</Text>

          <Text style={[styles.label, { color: colors.her }]}>{herName}, from Apple Music</Text>
          <View style={styles.entry}>
            <TextInput style={styles.input} value={link} onChangeText={setLink} placeholder="Paste a playlist link" placeholderTextColor={colors.soft} autoCapitalize="none" autoCorrect={false} />
            <Springy style={styles.add} onPress={() => Alert.alert('Importing is not connected yet')} accessibilityLabel="Add link">
              <Text style={styles.addText}>Add</Text>
            </Springy>
          </View>

          <Text style={[styles.label, { color: colors.me }]}>{myName}, from Spotify</Text>
          <Springy style={styles.pick} onPress={() => Alert.alert('Importing is not connected yet')} accessibilityLabel="Choose from your Spotify">
            <Text style={styles.strong}>Choose from your Spotify</Text>
          </Springy>

          <Text style={styles.label}>Couldn't be matched</Text>
          <Text style={styles.body}>Nothing yet</Text>
        </ScrollView>
      )}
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
    photo: { width: 72, height: 72, borderRadius: 36, borderWidth: 3, borderColor: colors.me, overflow: 'hidden', backgroundColor: colors.card, alignItems: 'center', justifyContent: 'center' },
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
    entry: { flexDirection: 'row', gap: 8 },
    input: { flex: 1, height: 44, borderRadius: 12, borderWidth: 1, borderColor: colors.line, color: colors.text, paddingHorizontal: 16, fontSize: 16 },
    add: { height: 44, paddingHorizontal: 16, borderRadius: 12, backgroundColor: colors.text, alignItems: 'center', justifyContent: 'center' },
    addText: { color: colors.background, fontSize: 15, fontWeight: '600' },
    pick: { height: 44, alignSelf: 'flex-start', paddingHorizontal: 16, borderRadius: 22, backgroundColor: colors.card, justifyContent: 'center' },
  });
