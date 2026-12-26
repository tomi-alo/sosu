// "Our playlists": pick from Spotify, paste an Apple Music link, watch them come in.
import { useState } from 'react';
import { Alert, StyleSheet, Text, TextInput, View } from 'react-native';
import { Appear, Loading, Springy } from './Motion';
import type { Playlist, Server } from './server';
import type { useImport } from './useImport';

type Colors = { background: string; card: string; text: string; soft: string; line: string; me: string; her: string; meText: string; herText: string };

export type Importing = {
  server: Server;
  mixId: string | undefined;
  mixName: string;
  isTomi: boolean;
  orangeName: string;
  blueName: string;
  run: ReturnType<typeof useImport>;
};

export function Playlists({ server, mixId, isTomi, orangeName, blueName, run, colors }: Importing & { colors: Colors }) {
  const [link, setLink] = useState('');
  const [mine, setMine] = useState<Playlist[] | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const styles = makeStyles(colors);

  async function choose() {
    if (!mixId || loading) return;
    setLoading(true);
    try {
      setMine(await server.playlists(mixId));
    } catch (error) {
      Alert.alert((error as Error).message);
    }
    setLoading(false);
  }

  function addLink() {
    const apple_link = link.trim();
    if (apple_link && !run.running) run.run([{ name: "Apple Music playlist", apple_link }]);
  }

  return (
    <View>
      <Text style={[styles.label, { color: colors.herText }]}>{blueName}, from Apple Music</Text>
      <View style={styles.entry}>
        <TextInput style={styles.input} value={link} onChangeText={setLink} placeholder="Paste a playlist link" placeholderTextColor={colors.soft} autoCapitalize="none" autoCorrect={false} />
        <Springy style={styles.add} onPress={addLink} accessibilityLabel="Add link">
          <Text style={styles.addText}>Add</Text>
        </Springy>
      </View>

      {isTomi && (
        <>
          <Text style={[styles.label, { color: colors.meText }]}>{orangeName}, from Spotify</Text>
          <Springy style={styles.pick} onPress={choose} accessibilityLabel="Choose from your Spotify">
            <Text style={styles.strong}>{loading ? 'Loading…' : 'Choose from your Spotify'}</Text>
          </Springy>
          {loading && <Loading colour={colors.card} rows={3} />}
          {mine?.map((list, place) => {
            const on = picked.includes(list.id);
            return (
              <Appear key={list.id} delay={Math.min(place, 8) * 40}>
              <Springy
                style={styles.row}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: on }}
                accessibilityLabel={list.name}
                onPress={() => setPicked(on ? picked.filter((id) => id !== list.id) : [...picked, list.id])}>
                <Text style={styles.body}>{list.name}</Text>
                <Text style={styles.soft}>{list.songs} songs{on ? '  ✓' : ''}</Text>
              </Springy>
              </Appear>
            );
          })}
          {picked.length > 0 && !run.running && (
            <Springy
              style={[styles.add, styles.go]}
              onPress={() => {
                run.run(mine!.filter((l) => picked.includes(l.id)).map((l) => ({ name: l.name, spotify_playlist_ids: [l.id] })));
                setPicked([]);
              }}>
              <Text style={styles.addText}>Import {picked.length}</Text>
            </Springy>
          )}
        </>
      )}

      {run.lines.map((line, place) => (
        <View key={place} style={styles.line}>
          <Text style={styles.body}>{line.name}</Text>
          <Text style={styles.soft}>{line.note}</Text>
        </View>
      ))}

      <Text style={[styles.label, { color: colors.soft }]}>Couldn't be matched</Text>
      {run.unmatched.length ? (
        run.unmatched.map((song, place) => (
          <Text key={place} style={styles.body}>{song.title} · {song.artist}</Text>
        ))
      ) : (
        <Text style={styles.body}>Nothing yet</Text>
      )}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    label: { fontSize: 14, marginTop: 32, marginBottom: 8 },
    entry: { flexDirection: 'row', gap: 8 },
    input: { flex: 1, height: 44, borderRadius: 12, borderWidth: 1, borderColor: colors.line, color: colors.text, paddingHorizontal: 16, fontSize: 16 },
    add: { height: 44, paddingHorizontal: 16, borderRadius: 12, backgroundColor: colors.text, alignItems: 'center', justifyContent: 'center' },
    addText: { color: colors.background, fontSize: 15, fontWeight: '600' },
    go: { marginTop: 8 },
    pick: { height: 44, alignSelf: 'flex-start', paddingHorizontal: 16, borderRadius: 22, backgroundColor: colors.card, justifyContent: 'center' },
    row: { minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
    line: { marginTop: 16 },
    strong: { color: colors.text, fontSize: 16, fontWeight: '600' },
    body: { color: colors.text, fontSize: 15, flexShrink: 1 },
    soft: { color: colors.soft, fontSize: 14 },
  });
