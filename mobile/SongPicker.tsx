// One playlist's songs, to tick the ones to bring into the Mix instead of all of them.
import { Ionicons } from '@expo/vector-icons';
import { useEffect, useState, type ReactNode } from 'react';
import { FlatList, Image, KeyboardAvoidingView, StyleSheet, Text, TextInput, View } from 'react-native';
import { ask } from './Cards';
import { Loading, Springy, Still } from './Motion';
import type { Importing } from './Playlists';
import { plain } from './plain';
import type { MixKey, Playlist } from './server';
import { CONTROL, RADIUS } from './sizes';
import { readable } from './useImport';
import { within } from './useMix';
import { NoArt } from './NoArt';
import { useSongCovers } from './useSongCovers';

const GIVE_UP_MS = 60000; // a long playlist takes a while to read

type Colors = { background: string; card: string; text: string; soft: string; line: string; me: string; her: string; aux: string; onAux: string };
type Row = { key: string; title: string; artist: string; image: string | null; coverOf?: string; inMix: boolean }; // coverOf: a song of her library, whose cover is asked for
// tells when a row has come near the screen, which is when the list makes it
function Arrives({ onArrive, children }: { onArrive: () => void; children: ReactNode }) {
  useEffect(onArrive, []);
  return children;
}
type Loaded = { rows: Row[]; songs: { id: string; songs: () => ReturnType<typeof readable> } | null };

// only letter case is forgiven: a near miss is offered, and the server settles it
const words = (title: string, artist: string) => `${title.toLowerCase()}\n${artist.toLowerCase()}`;

function inMix(mix: MixKey[]) {
  const recordings = new Set(mix.map((song) => song.isrc).filter(Boolean));
  const names = new Set(mix.map((song) => words(song.title, song.artist)));
  return (song: { title: string; artist: string; isrc?: string | null }) =>
    (!!song.isrc && recordings.has(song.isrc)) || names.has(words(song.title, song.artist));
}

export function SongPicker({ server, mixId, isTomi, library, run, playlist, colors, onImport, onName }: Importing & { mixId: string; playlist: Playlist; colors: Colors; onImport: () => void; onName: (name: string) => void }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [send, setSend] = useState<(keys: Set<string>) => void>(() => () => {});
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [filter, setFilter] = useState('');
  const [cut, setCut] = useState(false); // the link's page held more than it showed
  const [failed, setFailed] = useState<string | null>(null);
  const { covers, want } = useSongCovers(library);
  const styles = makeStyles(colors);
  const tint = isTomi ? colors.me : colors.her;

  // Both are needed before anything can be ticked: without the Mix, a song already in it would look new.
  async function load() {
    setFailed(null);
    try {
      const mix = within(server.mixKeys(mixId), GIVE_UP_MS);
      if (playlist.link) {
        const link = playlist.link;
        const [{ songs, name = playlist.name, cut }, keys] = await Promise.all([within(server.linkSongs(mixId, link), GIVE_UP_MS), mix]);
        onName(name); // a pasted link has no name until its page is read
        setCut(!!cut);
        const has = inMix(keys);
        setRows(songs.map((song) => ({ key: song.id, title: song.title, artist: song.artist, image: null, inMix: has(song) })));
        setSend(() => (keys: Set<string>) =>
          run.run([{ name, apple_link: link, only: songs.filter((song) => keys.has(song.id)).map(({ title, artist }) => ({ title, artist })) }]));
      } else if (isTomi) {
        const [songs, keys] = await Promise.all([within(server.playlistSongs(mixId, playlist.id), GIVE_UP_MS), mix]);
        const has = inMix(keys);
        const once = [...new Map(songs.map((song) => [song.id, song])).values()]; // a song listed twice is one tick
        setRows(once.map((song) => ({ key: song.id, title: song.title, artist: song.artist, image: song.image, inMix: has(song) })));
        setSend(() => (keys: Set<string>) => run.run([{ name: playlist.name, spotify_playlist_ids: [playlist.id], only: [...keys] }]));
      } else {
        const read = within(library!.songs(playlist.id), GIVE_UP_MS)
          .then(readable)
          .catch(() => Promise.reject(new Error("Couldn't read this playlist from your iPhone. Try again.")));
        const [songs, keys] = await Promise.all([read, mix]);
        const has = inMix(keys);
        setRows(songs.map((song, place) => ({ key: String(place), title: song.title, artist: song.artist, image: null, coverOf: song.id, inMix: has(song) })));
        setSend(() => (keys: Set<string>) => {
          const chosen = songs.filter((_, place) => keys.has(String(place)));
          run.run([{ name: playlist.name, library: { id: playlist.id, picked: true, songs: async () => chosen } }]);
        });
      }
    } catch (error) {
      setFailed((error as Error).message);
    }
  }
  useEffect(() => {
    load();
  }, []);

  const wanted = plain(filter).split(/\s+/).filter(Boolean);
  const shown = rows?.filter((row) => wanted.every((word) => plain(`${row.title} ${row.artist}`).includes(word))) ?? [];
  const free = rows?.filter((row) => !row.inMix) ?? [];
  // in the playlist's order, however they were ticked
  const chosen = free.filter((row) => ticked.has(row.key)).map((row) => row.key);

  function toggle(key: string) {
    const next = new Set(ticked);
    if (!next.delete(key)) next.add(key);
    setTicked(next);
  }

  async function importTicked() {
    // a link has no tick for the whole of it, so taking every song is asked about here
    if (playlist.link && chosen.length === free.length && chosen.length > 1) {
      if (!(await ask({ title: `Import all ${chosen.length} songs?`, yes: 'Yes, import all' }))) return;
    }
    send(new Set(chosen));
    onImport();
  }

  if (!rows) {
    return failed ? (
      <View>
        <Text style={styles.soft}>{failed}</Text>
        <Springy style={styles.tall} onPress={load}>
          <Text style={styles.strong}>Try again</Text>
        </Springy>
      </View>
    ) : (
      <Loading colour={colors.card} rows={6} />
    );
  }

  return (
    <KeyboardAvoidingView style={styles.fill} behavior="padding">
      <Text style={styles.soft}>{rows.length} songs · {rows.length - free.length} in Mix · {chosen.length} ticked</Text>
      {cut && <Text style={styles.soft}>Apple shows only the first 300 songs</Text>}
      <View style={styles.field}>
        <Ionicons name="search" size={16} color={colors.soft} />
        <TextInput style={styles.input} value={filter} onChangeText={setFilter} placeholder="Search this playlist" placeholderTextColor={colors.soft} autoCorrect={false} />
        {filter !== '' && (
          <Springy style={styles.clear} onPress={() => setFilter('')} accessibilityLabel="Clear search">
            <Ionicons name="close-circle" size={16} color={colors.soft} />
          </Springy>
        )}
      </View>
      {free.length > 0 && (
        <Springy style={styles.tall} onPress={() => setTicked(new Set(free.map((row) => row.key)))} accessibilityRole="button">
          <Text style={styles.strong}>All {free.length}</Text>
        </Springy>
      )}
      <FlatList
        style={styles.fill}
        data={shown}
        extraData={covers}
        windowSize={5}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        ListEmptyComponent={<Text style={styles.soft}>{rows.length ? 'No songs found' : 'This playlist has no songs.'}</Text>}
        renderItem={({ item }) => {
          const on = !item.inMix && ticked.has(item.key);
          const cover = item.image ?? (item.coverOf && covers[item.coverOf]);
          return (
            <Arrives onArrive={() => item.coverOf && want(item.coverOf)}>
            <Still
              style={[styles.row, item.inMix && styles.off]}
              disabled={item.inMix}
              onPress={() => toggle(item.key)}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: on, disabled: item.inMix }}
              accessibilityLabel={`${item.title}, ${item.artist}`}>
              <View style={styles.art}>{cover ? <Image testID="song-cover" source={{ uri: cover }} style={styles.picture} /> : <NoArt colour={colors.soft} />}</View>
              <View style={styles.fill}>
                <Text style={styles.name} numberOfLines={1}>{item.title}</Text>
                <Text style={[styles.soft, styles.under]} numberOfLines={1}>{item.artist}</Text>
              </View>
              {item.inMix ? (
                <Text style={styles.soft}>in Mix</Text>
              ) : (
                <View style={[styles.tick, on && { backgroundColor: tint, borderColor: tint }]}>
                  {on && <Ionicons name="checkmark" size={16} color={colors.background} />}
                </View>
              )}
            </Still>
            </Arrives>
          );
        }}
      />
      {chosen.length > 0 && !run.running && (
        <Springy
          style={styles.go}
          onPress={() => void importTicked()}>
          <Text style={styles.goText}>Import {chosen.length} {chosen.length === 1 ? 'song' : 'songs'}</Text>
        </Springy>
      )}
    </KeyboardAvoidingView>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    fill: { flex: 1 },
    field: { height: 44, marginTop: 16, flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 22, paddingLeft: 16, backgroundColor: colors.card },
    input: { flex: 1, color: colors.text, fontSize: 16, padding: 0 },
    clear: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
    tall: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
    row: { height: 64, flexDirection: 'row', alignItems: 'center', gap: 12 },
    off: { opacity: 0.4 },
    art: { width: 48, height: 48, borderRadius: RADIUS.small, overflow: 'hidden', backgroundColor: colors.card },
    picture: { width: '100%', height: '100%' },
    tick: { width: 26, height: 26, borderRadius: 13, borderWidth: 1, borderColor: colors.line, alignItems: 'center', justifyContent: 'center' },
    name: { color: colors.text, fontSize: 16 },
    soft: { color: colors.soft, fontSize: 14 },
    under: { marginTop: 4 },
    strong: { color: colors.text, fontSize: 16, fontWeight: '600' },
    go: { marginTop: 8, height: CONTROL.main, borderRadius: RADIUS.large, backgroundColor: colors.aux, alignItems: 'center', justifyContent: 'center' },
    goText: { color: colors.onAux, fontSize: 15, fontWeight: '600' },
  });
