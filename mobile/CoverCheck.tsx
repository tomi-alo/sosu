// TEMPORARY, for one test build on her phone: what each of the two Apple libraries gives for her playlists.
// Delete once the covers are built.
import { requireNativeView } from 'expo';
import { useState, type ComponentType } from 'react';
import { Image, StyleSheet, Text, View, type ViewProps } from 'react-native';
import type { AppleLibrary, CoverRow } from './modules/apple-player';
import { Loading, Springy } from './Motion';
import { NoArt } from './NoArt';
import { RADIUS } from './sizes';

type Colors = { card: string; text: string; soft: string };
let art: ComponentType<ViewProps & { playlistId: string }> | null = null;
// asked for only once a check has run, so a build without the view never asks for it
const artView = () => (art ??= requireNativeView<ViewProps & { playlistId: string }>('ApplePlaylistArt'));

export function CoverCheck({ library, colors }: { library: AppleLibrary; colors: Colors }) {
  const [rows, setRows] = useState<CoverRow[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const soft = [styles.soft, { color: colors.soft }];

  async function check() {
    setBusy(true);
    setFailed(null);
    try {
      setRows(await library.coverCheck!());
    } catch (error) {
      setFailed((error as Error).message);
    }
    setBusy(false);
  }

  const Art = rows ? artView() : null;
  const matched = rows?.filter((row) => row.kitId).length ?? 0;

  return (
    <View>
      <Springy style={styles.button} onPress={() => void check()}>
        <Text style={[styles.strong, { color: colors.text }]}>Check covers (test build)</Text>
      </Springy>
      {busy && <Loading colour={colors.card} rows={3} />}
      {failed && <Text style={soft}>{failed}</Text>}
      {rows && <Text style={soft}>{`${rows.length} playlists · same ID ${rows.filter((row) => row.sameId).length} · matched ${matched} · not matched ${rows.length - matched}`}</Text>}
      {rows?.map((row) => (
        <View key={row.id} style={styles.row}>
          {/* left: Apple's real playlist cover. right: the first song's cover */}
          <View style={[styles.square, { backgroundColor: colors.card }]}>
            <NoArt colour={colors.soft} />
            {row.kitId && Art && <Art playlistId={row.kitId} style={StyleSheet.absoluteFill} />}
          </View>
          <View style={[styles.square, { backgroundColor: colors.card }]}>
            {row.cover ? <Image source={{ uri: row.cover }} style={StyleSheet.absoluteFill} /> : <NoArt colour={colors.soft} />}
          </View>
          <View style={styles.words}>
            <Text style={{ color: colors.text }} numberOfLines={1}>{row.name}</Text>
            <Text style={soft}>{`same ID ${row.sameId ? 'yes' : 'no'} · name matches ${row.sameName} · songs match ${row.sameSongs}`}</Text>
          </View>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  button: { minHeight: 44, justifyContent: 'center' },
  strong: { fontSize: 16, fontWeight: '600' },
  soft: { fontSize: 13 },
  row: { minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 8 },
  square: { width: 48, height: 48, borderRadius: RADIUS.small, overflow: 'hidden' },
  words: { flex: 1 },
});
