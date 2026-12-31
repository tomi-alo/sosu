// "Our playlists": pick from your own library or an Apple Music link, then watch them come in.
import { Ionicons } from '@expo/vector-icons';
import { useEffect, useState } from 'react';
import { Image, Linking, StyleSheet, Text, TextInput, View } from 'react-native';
import type { AppleLibrary } from './modules/apple-player';
import { ask, pick } from './Cards';
import { Appear, Loading, Springy, Still } from './Motion';
import type { ImportedSource, Playlist, Resync, Server } from './server';
import type { useImport } from './useImport';
import { within } from './useMix';
import { CONTROL, RADIUS } from './sizes';
import { NoArt } from './NoArt';
import { PlaylistArt } from './PlaylistArt';

const FIRST = 5; // playlists shown before "Show more"
const LIST_GIVE_UP_MS = 20000;

type Colors = { background: string; card: string; text: string; soft: string; line: string; me: string; her: string; meText: string; herText: string; aux: string; onAux: string };

export type Importing = {
  server: Server;
  mixId: string | undefined;
  mixName: string;
  isTomi: boolean;
  orangeName: string;
  blueName: string;
  library?: AppleLibrary | null; // her iPhone's own playlists: only a newer build can read them
  run: ReturnType<typeof useImport>;
};

// kept by the menu, so opening one playlist and coming back loses nothing
export type Ticked = {
  picked: string[];
  setPicked: (ids: string[]) => void;
  all: boolean;
  setAll: (all: boolean) => void;
  onLink: boolean;
  setOnLink: (onLink: boolean) => void;
  link: string;
  setLink: (link: string) => void;
};

export function Playlists({ server, mixId, isTomi, blueName, library, run, colors, ticked, onOpen }: Importing & { colors: Colors; ticked: Ticked; onOpen: (list: Playlist) => void }) {
  const own = isTomi ? 'spotify' : library ? 'apple' : null; // whose playlists this phone can list
  const tint = isTomi ? colors.me : colors.her;
  const [refused, setRefused] = useState(false); // she said no to reading her library
  const { picked, setPicked, all, setAll, onLink, setOnLink, link, setLink } = ticked;
  const side = own && !onLink ? own : 'link';
  const [failed, setFailed] = useState<string | null>(null);
  const styles = makeStyles(colors);
  const { mine, setMine, imported, setImported } = run;
  const sources = imported && imported.mixId === mixId ? imported.list : [];
  const shown = mine?.filter((list, place) => all || place < FIRST || picked.includes(list.id)) ?? [];
  const chosen = mine?.filter((list) => picked.includes(list.id)) ?? [];

  async function load() {
    if (!mixId) return;
    setFailed(null);
    try {
      if (own === 'apple') {
        // no time limit on the question itself: she can take as long as she likes to answer
        const allowed = await library!.authorize();
        setRefused(!allowed);
        if (!allowed) return;
      }
      const lists: Playlist[] = await within(own === 'apple' ? library!.playlists() : server.playlists(mixId), LIST_GIVE_UP_MS);
      if (own !== 'apple' || !library!.playlistCovers) return setMine(lists);
      // shown at once, with the covers of last time, and the covers when they come
      setMine((before) => lists.map((list) => ({ ...before?.find((old) => old.id === list.id), ...list })));
      library!.playlistCovers().then((covers) => {
        const of = new Map(covers.map((each) => [each.id, each]));
        setMine((now) => now && now.map((list) => ({ ...list, artId: of.get(list.id)?.artId ?? undefined, image: of.get(list.id)?.cover ?? undefined })));
      }, () => {}); // the notes stay
    } catch (error) {
      setFailed(own === 'apple' ? "Couldn't read your Apple Music. Try again." : (error as Error).message);
    }
  }
  useEffect(() => {
    if (own) load();
  }, [mixId]);

  // asked again after every run. Without an answer the tick boxes stay, and importing again is safe
  useEffect(() => {
    if (!mixId || run.running) return;
    server.importedSources(mixId).then((list) => setImported({ mixId, list }), () => {});
  }, [mixId, run.running]);

  async function resync(list: Playlist, from: ImportedSource) {
    let mode: Resync['mode'] = 'all';
    if (from.picked) {
      const choice = await pick({
        title: `Resync “${list.name}”`,
        message: `My picks checks only the ${from.songs} you chose. All brings in the whole playlist.`,
        options: [{ label: 'My picks', primary: true }, { label: `All ${list.songs} songs` }],
      });
      if (choice === null) return;
      if (choice === 0) mode = 'picks';
      else if (!(await ask({ title: `Import all ${list.songs} songs?`, yes: 'Yes, import all' }))) return;
    }
    const fromPhone = own === 'apple' ? { id: list.id, songs: () => library!.songs(list.id) } : undefined;
    run.run([{ name: list.name, resync: { source: from.source, mode }, ...(fromPhone && { fromPhone }) }]);
  }

  async function importChosen() {
    const songs = chosen.reduce((sum, list) => sum + list.songs, 0);
    const what = !songs ? 'all of it' : songs === 1 ? '1 song' : `all ${songs} songs`; // 0: Spotify did not say
    if (!(await ask({ title: `Import ${what}?`, yes: 'Yes, import all' }))) return;
    run.run(chosen.map((l) => (isTomi ? { name: l.name, spotify_playlist_ids: [l.id] } : { name: l.name, library: { id: l.id, songs: () => library!.songs(l.id) } })));
    setPicked([]);
  }

  function showLink() {
    const pasted = link.trim();
    if (pasted && !run.running) onOpen({ id: pasted, name: 'Apple Music playlist', songs: 0, link: pasted });
  }

  return (
    <View>
      {own ? (
        <View style={styles.sides}>
          {([own, 'link'] as const).map((each) => (
            <Springy key={each} style={[styles.side, side === each && styles.chosenSide]} onPress={() => setOnLink(each === 'link')} accessibilityState={{ selected: side === each }}>
              {side === each && <View testID="side-dot" style={[styles.dot, { backgroundColor: each === 'spotify' ? colors.me : colors.her }]} />}
              <Text style={side === each ? styles.sideText : styles.soft}>
                {each === 'spotify' ? 'Your Spotify' : each === 'apple' ? 'Your Apple Music' : 'Apple Music link'}
              </Text>
            </Springy>
          ))}
        </View>
      ) : (
        <Text style={[styles.label, { color: colors.herText }]}>{blueName}, from Apple Music</Text>
      )}

      {side === 'link' ? (
        <View style={own && styles.below}>
          <View style={styles.entry}>
            <TextInput style={styles.input} value={link} onChangeText={setLink} placeholder="Paste a playlist link" placeholderTextColor={colors.soft} autoCapitalize="none" autoCorrect={false} />
            <Springy style={[styles.add, run.running && styles.off]} onPress={showLink} accessibilityLabel="Show songs" accessibilityState={{ disabled: run.running }}>
              <Text style={styles.addText}>Show songs</Text>
            </Springy>
          </View>
          <Text style={[styles.soft, styles.note]}>The playlist has to be viewable by anyone with the link.</Text>
        </View>
      ) : refused ? (
        <View style={styles.lists}>
          <Text style={styles.soft}>sosu needs permission to see your Apple Music playlists.</Text>
          <Springy style={styles.more} onPress={() => Linking.openSettings()}>
            <Text style={styles.strong}>Open Settings</Text>
          </Springy>
        </View>
      ) : (
        <View style={styles.lists}>
          {!mine && !failed && <Loading colour={colors.card} rows={3} />}
          {!mine && failed && (
            <>
              <Text style={styles.soft}>{failed}</Text>
              <Springy style={styles.more} onPress={load}>
                <Text style={styles.strong}>Try again</Text>
              </Springy>
            </>
          )}
          {mine?.length === 0 && <Text style={styles.soft}>No playlists in your {isTomi ? 'Spotify' : 'Apple Music'} yet</Text>}
          {shown.map((list, place) => {
            const on = picked.includes(list.id);
            const from = sources.find((each) => each.source === (own === 'apple' ? `library:${list.id}` : list.id));
            return (
              <Appear key={list.id} delay={Math.min(place, 8) * 40}>
                <View style={[styles.row, !isTomi && list.songs === 0 && styles.off]}>
                  <Still style={styles.open} onPress={() => onOpen(list)} accessibilityRole="button" accessibilityLabel={`Open ${list.name}`}>
                    {list.artId ? (
                      <View style={styles.cover}>
                        <NoArt colour={colors.soft} />
                        <PlaylistArt testID={`playlist-art-${list.id}`} artId={list.artId} />
                      </View>
                    ) : list.image ? (
                      <Image testID={`playlist-cover-${list.id}`} source={{ uri: list.image }} style={styles.cover} />
                    ) : (
                      <View style={styles.cover}>
                        <NoArt colour={colors.soft} />
                      </View>
                    )}
                    <View style={styles.name}>
                      <Text style={styles.listName} numberOfLines={1}>{list.name}</Text>
                      <Text style={[styles.soft, styles.under]}>{from?.picked ? `${from.songs} of ${from.total ?? list.songs} picked` : `${list.songs} songs`}</Text>
                    </View>
                    <View testID={`arrow-${list.id}`}>
                      <Ionicons name="chevron-forward" size={20} color={colors.soft} />
                    </View>
                  </Still>
                  <View style={styles.divider} />
                  <View style={styles.end}>
                    {from ? (
                      <Springy style={[styles.resync, run.running && styles.off]} disabled={run.running} onPress={() => void resync(list, from)} accessibilityRole="button" accessibilityLabel={`Resync ${list.name}`}>
                        <Text style={styles.resyncText}>Resync</Text>
                      </Springy>
                    ) : (
                      <Springy
                        style={styles.circle}
                        accessibilityRole="checkbox"
                        accessibilityState={{ checked: on }}
                        accessibilityLabel={list.name}
                        onPress={() => (isTomi || list.songs > 0) && setPicked(on ? picked.filter((id) => id !== list.id) : [...picked, list.id])}>
                        <View testID={`tick-${list.id}`} style={[styles.tick, on && { backgroundColor: tint, borderColor: tint }]}>
                          {on && <Ionicons name="checkmark" size={16} color={colors.background} />}
                        </View>
                      </Springy>
                    )}
                  </View>
                </View>
              </Appear>
            );
          })}
          {!!mine && mine.length > shown.length && (
            <Springy style={styles.more} onPress={() => setAll(true)}>
              <Text style={styles.strong}>Show {mine.length - shown.length} more</Text>
            </Springy>
          )}
          {chosen.length > 0 && !run.running && (
            <Springy style={[styles.add, styles.go]} onPress={() => void importChosen()}>
              <Text style={styles.addText}>Import {chosen.length} {chosen.length === 1 ? 'playlist' : 'playlists'}</Text>
            </Springy>
          )}
        </View>
      )}

      {run.lines.map((line, place) => (
        <View key={place} style={styles.line}>
          <Text style={styles.body}>{line.name}</Text>
          <Text style={styles.soft}>{line.note}</Text>
        </View>
      ))}

      {run.unmatched.length > 0 && <Text style={[styles.label, { color: colors.soft }]}>Couldn't be matched</Text>}
      {run.unmatched.map((song, place) => (
        <Text key={place} style={styles.body}>{song.title} · {song.artist}</Text>
      ))}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    label: { fontSize: 14, marginTop: 32, marginBottom: 8 },
    entry: { flexDirection: 'row', gap: 8 },
    input: { flex: 1, height: 44, borderRadius: RADIUS.medium, borderWidth: 1, borderColor: colors.line, color: colors.text, paddingHorizontal: 16, fontSize: 16 },
    add: { height: 44, paddingHorizontal: 16, borderRadius: 22, backgroundColor: colors.aux, alignItems: 'center', justifyContent: 'center' },
    addText: { color: colors.onAux, fontSize: 15, fontWeight: '600' },
    go: { marginTop: 16, height: CONTROL.main, borderRadius: RADIUS.large },
    off: { opacity: 0.4 },
    sides: { flexDirection: 'row', backgroundColor: colors.card, height: 52, borderRadius: 26, padding: 4, marginTop: 16 },
    side: { flex: 1, height: 44, borderRadius: 22, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
    chosenSide: { backgroundColor: colors.line },
    sideText: { color: colors.text, fontSize: 14, fontWeight: '600' },
    dot: { width: 8, height: 8, borderRadius: 4 },
    below: { marginTop: 16 },
    note: { marginTop: 8 },
    lists: { marginTop: 8 },
    row: { minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 4 },
    open: { flex: 1, minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 12 },
    end: { width: 88, alignItems: 'center' }, // the tick and Resync share it, so the rows line up
    divider: { width: 1, height: 32, marginLeft: 8, backgroundColor: colors.line },
    circle: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
    resync: { height: 44, paddingHorizontal: 16, borderRadius: 22, backgroundColor: colors.card, justifyContent: 'center' },
    resyncText: { color: colors.text, fontSize: 14, fontWeight: '600' },
    cover: { width: 48, height: 48, borderRadius: RADIUS.small, backgroundColor: colors.card, overflow: 'hidden' },
    name: { flex: 1 },
    tick: { width: 26, height: 26, borderRadius: 13, borderWidth: 1, borderColor: colors.line, alignItems: 'center', justifyContent: 'center' },
    more: { minHeight: 44, justifyContent: 'center' },
    line: { marginTop: 16 },
    strong: { color: colors.text, fontSize: 16, fontWeight: '600' },
    body: { color: colors.text, fontSize: 15, flexShrink: 1 },
    listName: { color: colors.text, fontSize: 16 },
    soft: { color: colors.soft, fontSize: 14 },
    under: { marginTop: 4 },
  });
