// The Add button: find any song, put it in the Mix on screen or play it next.
import { Ionicons } from '@expo/vector-icons';
import { useRef, useState } from 'react';
import { Alert, Image, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Appear, Loading, Springy } from './Motion';
import type { Server, ServerError, Track } from './server';
import { CODE } from './words';

type Colors = { background: string; card: string; text: string; soft: string; line: string };

type Props = { server: Server; mixId: string; mixName: string; queueMixId: string; driving: boolean; colors: Colors; onClose: () => void; onAdded: () => void };

export function Search({ server, mixId, mixName, queueMixId, driving, colors, onClose, onAdded }: Props) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState<Track[] | null>(null);
  const [note, setNote] = useState('');
  const [searching, setSearching] = useState(false);
  const latest = useRef(0); // an older search must not overwrite a newer one
  const adding = useRef(false);
  const styles = makeStyles(colors);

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

  async function add(track: Track, to: 'mix' | 'queue') {
    if (adding.current) return;
    adding.current = true;
    try {
      const reply = await server.addSong(to === 'queue' ? queueMixId : mixId, to, track);
      Alert.alert(to === 'queue' ? 'Added to the queue' : reply.already ? `Already in ${mixName}` : `Added to ${mixName}`);
      onAdded();
    } catch (error) {
      const unsure = to === 'queue' && (error as ServerError).code === CODE.offline;
      Alert.alert(unsure ? 'It may have been added. Check the queue' : (error as Error).message);
      onAdded(); // read again, so what is really there shows
    }
    adding.current = false;
  }

  return (
    <View style={styles.screen}>
      <Springy style={styles.tap} onPress={onClose} accessibilityLabel="Close search">
        <Ionicons name="chevron-down" size={24} color={colors.text} />
      </Springy>
      <TextInput style={styles.input} value={q} onChangeText={setQ} onSubmitEditing={() => void find()} returnKeyType="search" placeholder="Song or artist" placeholderTextColor={colors.soft} autoFocus autoCorrect={false} />
      {note !== '' && <Text style={styles.soft}>{note}</Text>}
      <ScrollView keyboardShouldPersistTaps="handled">
        {searching && <Loading colour={colors.card} rows={6} />}
        {!searching && results?.map((track, place) => (
          <Appear key={track.spotify_track_id} delay={Math.min(place, 8) * 40}>
          <View style={styles.row}>
            <View style={styles.art}>{track.image && <Image source={{ uri: track.image }} style={styles.fill} />}</View>
            <View style={{ flex: 1 }}>
              <Text style={styles.body} numberOfLines={1}>{track.title}</Text>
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
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.background, paddingTop: 56, paddingHorizontal: 20, gap: 12 },
    tap: { width: 44, height: 44, marginLeft: -12, alignItems: 'center', justifyContent: 'center' },
    input: { height: 44, borderRadius: 12, borderWidth: 1, borderColor: colors.line, color: colors.text, paddingHorizontal: 16, fontSize: 16 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 64 },
    art: { width: 48, height: 48, borderRadius: 4, overflow: 'hidden', backgroundColor: colors.card },
    fill: { width: '100%', height: '100%' },
    body: { color: colors.text, fontSize: 15 },
    soft: { color: colors.soft, fontSize: 14 },
    button: { height: 40, paddingHorizontal: 12, borderRadius: 20, backgroundColor: colors.card, justifyContent: 'center' },
  });
