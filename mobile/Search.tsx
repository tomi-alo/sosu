// The Add button: find any song, put it in the Mix on screen or play it next.
import { Ionicons } from '@expo/vector-icons';
import { useRef, useState } from 'react';
import { Image, Keyboard, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { GestureDetector, GestureHandlerRootView, usePanGesture } from 'react-native-gesture-handler';
import Reanimated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { notice, problem } from './Cards';
import { Appear, Loading, Springy } from './Motion';
import type { Server, ServerError, Track } from './server';
import { CODE } from './words';
import { RADIUS } from './sizes';
import { NoArt } from './NoArt';

type Colors = { background: string; card: string; text: string; soft: string; line: string };

type Props = { server: Server; mixId: string; mixName: string; queueMixId: string; driving: boolean; colors: Colors; onClose: () => void; onAdded: () => void; onQueued: () => void };

export function Search({ server, mixId, mixName, queueMixId, driving, colors, onClose, onAdded, onQueued }: Props) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState<Track[] | null>(null);
  const [note, setNote] = useState('');
  const [searching, setSearching] = useState(false);
  const latest = useRef(0); // an older search must not overwrite a newer one
  const waiting = useRef(new Set<string>()); // taps not answered yet, so one tapped twice is sent once
  const sent = useRef(Promise.resolve());
  const styles = makeStyles(colors);

  // drag the top of the page down to leave, as on the Mix's search
  const height = useWindowDimensions().height;
  const pull = useSharedValue(0);
  const swipe = usePanGesture({
    testID: 'add-swipe',
    activeOffsetY: 12,
    onUpdate: (e) => {
      'worklet';
      pull.value = Math.max(e.translationY, 0);
    },
    onDeactivate: (e) => {
      'worklet';
      const out = !e.canceled && (e.translationY > 120 || e.velocityY > 800);
      const land = { damping: 32, stiffness: 260, overshootClamping: true, velocity: e.velocityY };
      if (out) pull.value = withSpring(height, land, (finished) => {
        if (finished !== false) scheduleOnRN(onClose);
      });
      else pull.value = withSpring(0, land);
    },
  });
  const pulled = useAnimatedStyle(() => ({ transform: [{ translateY: pull.value }] }));

  async function find() {
    const words = q.trim();
    if (!words) return;
    const mine = ++latest.current;
    setNote('');
    setSearching(true);
    try {
      const found = await server.search(words);
      if (mine !== latest.current) return;
      setResults(found);
      setNote(found.length ? '' : 'No songs found');
      setSearching(false);
    } catch (error) {
      if (mine !== latest.current) return;
      setResults(null);
      setNote((error as Error).message);
      setSearching(false);
    }
  }

  function add(track: Track, to: 'mix' | 'queue') {
    const tap = `${to} ${track.spotify_track_id}`;
    if (waiting.current.has(tap)) return;
    waiting.current.add(tap);
    if (to === 'queue') Keyboard.dismiss(); // the pill sits where the keyboard would be
    sent.current = sent.current.then(() => send(track, to)).finally(() => void waiting.current.delete(tap));
  }

  async function send(track: Track, to: 'mix' | 'queue') {
    try {
      const reply = await server.addSong(to === 'queue' ? queueMixId : mixId, to, track);
      if (to === 'queue') onQueued();
      else notice(reply.already ? `Already in ${mixName}` : `Added to ${mixName}`);
      onAdded();
    } catch (error) {
      const unsure = to === 'queue' && (error as ServerError).code === CODE.offline;
      problem(unsure ? new Error('It may have been added. Check the queue') : error);
      onAdded(); // read again, so what is really there shows
    }
  }

  return (
    // a Modal is its own window, so gestures need a root of their own inside it
    <GestureHandlerRootView style={styles.root}>
    <Reanimated.View style={[styles.screen, pulled]}>
      <GestureDetector gesture={swipe}>
      <View style={styles.top}>
        <View style={styles.field}>
          <Ionicons name="search" size={16} color={colors.soft} />
          <TextInput style={styles.input} value={q} onChangeText={setQ} onSubmitEditing={() => void find()} returnKeyType="search" placeholder="Song or artist" placeholderTextColor={colors.soft} autoFocus autoCorrect={false} />
          {q !== '' && (
            <Springy style={styles.tap} onPress={() => setQ('')} accessibilityLabel="Clear search">
              <Ionicons name="close-circle" size={16} color={colors.soft} />
            </Springy>
          )}
        </View>
        <Springy style={styles.tap} onPress={onClose} accessibilityLabel="Close search">
          <Ionicons name="close" size={24} color={colors.text} />
        </Springy>
      </View>
      </GestureDetector>
      {note !== '' && <Text style={styles.soft}>{note}</Text>}
      <ScrollView contentContainerStyle={styles.results} keyboardDismissMode="on-drag" keyboardShouldPersistTaps="handled">
        {searching && <Loading colour={colors.card} rows={6} />}
        {!searching && results?.map((track, place) => (
          <Appear key={track.spotify_track_id} delay={Math.min(place, 8) * 40}>
          <View style={styles.row}>
            <View style={styles.art}>{track.image ? <Image source={{ uri: track.image }} style={styles.fill} /> : <NoArt colour={colors.soft} />}</View>
            <View style={{ flex: 1 }}>
              <Text style={styles.name} numberOfLines={1}>{track.title}</Text>
              <Text style={styles.soft} numberOfLines={1}>{track.artist}</Text>
            </View>
            {driving && (
              <Springy style={styles.button} onPress={() => add(track, 'queue')} accessibilityLabel={`Queue ${track.title}`}>
                <Text style={styles.body}>Queue</Text>
              </Springy>
            )}
            <Springy style={styles.button} onPress={() => add(track, 'mix')} accessibilityLabel={`Add ${track.title} to ${mixName}`}>
              <Text style={styles.body}>Add</Text>
            </Springy>
          </View>
          </Appear>
        ))}
      </ScrollView>
    </Reanimated.View>
    </GestureHandlerRootView>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    root: { flex: 1 },
    results: { paddingBottom: 40 },
    screen: { flex: 1, backgroundColor: colors.background, paddingTop: 64, paddingHorizontal: 20, gap: 8 },
    top: { flexDirection: 'row', alignItems: 'center', gap: 8, marginRight: -8 },
    field: { flex: 1, height: 44, flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 22, paddingLeft: 16, backgroundColor: colors.card },
    tap: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
    input: { flex: 1, color: colors.text, fontSize: 16, padding: 0 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 64 },
    art: { width: 48, height: 48, borderRadius: RADIUS.small, overflow: 'hidden', backgroundColor: colors.card },
    fill: { width: '100%', height: '100%' },
    body: { color: colors.text, fontSize: 15 },
    name: { color: colors.text, fontSize: 16 },
    soft: { color: colors.soft, fontSize: 14, marginTop: 4 },
    button: { height: 44, paddingHorizontal: 12, borderRadius: 22, backgroundColor: colors.card, justifyContent: 'center' },
  });
