// "Import history": what each import brought in, and one import up close.
import { Ionicons } from '@expo/vector-icons';
import { useEffect, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { ask } from './Cards';
import { Appear, Loading, Springy, Still } from './Motion';
import type { Imported, ImportedSong, ImportState, Server, Undone } from './server';
import { within } from './useMix';
import { RADIUS } from './sizes';
import { NoArt } from './NoArt';

const FIRST = 5; // added songs shown before "Show all"
const GIVE_UP_MS = 20000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

type Colors = { card: string; text: string; soft: string; me: string; her: string; herText: string };

const day = (at: Date) => (at.toDateString() === new Date().toDateString() ? 'Today' : `${MONTHS[at.getMonth()]} ${at.getDate()}`);
const time = (at: Date) => `${at.getHours() % 12 || 12}:${String(at.getMinutes()).padStart(2, '0')}`;
const only = (songs: ImportedSong[], status: ImportedSong['status']) => songs.filter((song) => song.status === status);

function outcome(songs: ImportedSong[]) {
  const added = only(songs, 'matched').length;
  if (added) return `${added} ${added === 1 ? 'song' : 'songs'} added`;
  return only(songs, 'pending').length ? 'Not finished' : 'Nothing new';
}

// importing a cut-off link again reads no more of it, so that is only advised for the rest
function heldBack({ blocked, cut = [], cut_theirs: theirs = [] }: Undone, theirName: string) {
  const mine = cut.filter((name) => !theirs.includes(name));
  const rest = blocked.filter((name) => !cut.includes(name));
  const parts = [
    mine.length && `Apple only shows part of ${mine.join(', ')}. Undo that link first, then undo this.`,
    theirs.length && `Apple only shows part of ${theirs.join(', ')}. Ask ${theirName} to undo that link first, then undo this.`,
    rest.length && `sosu doesn't have every song of ${rest.join(', ')}. Import it again first, then undo.`,
  ];
  return `Nothing removed: ${parts.filter(Boolean).join(' ')}`;
}

type HistoryProps = {
  server: Server;
  mixId: string;
  list: Imported[] | null; // kept by the caller, so coming back has something to show while it asks again
  onList: (list: Imported[]) => void;
  onOpen: (one: Imported) => void;
  running: boolean;
  onUndo: (importId: string) => Promise<Undone | null>; // null: something else is running
  theirName: string;
  colors: Colors;
};

export function ImportHistory({ server, mixId, list, onList, onOpen, running, onUndo, theirName, colors }: HistoryProps) {
  const [failed, setFailed] = useState<string | null>(null);
  const [states, setStates] = useState<ImportState[]>([]);
  const [said, setSaid] = useState<string | null>(null); // what the last undo came to
  const styles = makeStyles(colors);

  async function load() {
    setFailed(null);
    try {
      // without the states there is history but no Undo, which is safe
      const asked = Promise.all([server.imports(mixId), server.importStates(mixId).catch(() => [])]);
      const [imports, now] = await within(asked, GIVE_UP_MS);
      setStates(now);
      onList(imports);
    } catch (error) {
      setFailed((error as Error).message);
    }
  }
  useEffect(() => {
    load();
  }, [mixId]);

  async function undo(one: Imported) {
    const yes = await ask({
      title: `Undo “${one.name}”?`,
      message: 'The songs it added leave the Mix for both of you. Songs added by hand, or in another import, stay.',
      yes: 'Undo',
      no: 'Keep it',
      destructive: true,
    });
    if (!yes) return;
    setSaid(null);
    try {
      const done = await onUndo(one.id);
      if (!done) return;
      if (done.blocked.length) setSaid(heldBack(done, theirName));
      else setSaid(`${done.removed} ${done.removed === 1 ? 'song' : 'songs'} removed`);
    } catch (error) {
      setSaid((error as Error).message);
    }
    load();
  }

  return (
    <View style={styles.list}>
      {!list && !failed && <Loading colour={colors.card} rows={3} />}
      {!list && failed && (
        <>
          <Text style={styles.soft}>{failed}</Text>
          <Springy style={styles.more} onPress={load}>
            <Text style={styles.strong}>Try again</Text>
          </Springy>
        </>
      )}
      {list?.length === 0 && <Text style={styles.soft}>Nothing imported yet</Text>}
      {said && <Text style={styles.said}>{said}</Text>}
      {list?.map((one, place) => {
        const state = states.find((each) => each.id === one.id);
        return (
          <Appear key={one.id} delay={Math.min(place, 8) * 40}>
            <View testID={`entry-${one.id}`} style={styles.entry}>
              <Still style={styles.open} onPress={() => onOpen(one)} accessibilityLabel={one.name}>
                <View testID={`dot-${one.id}`} style={[styles.dot, { backgroundColor: one.kind === 'spotify' ? colors.me : colors.her }]} />
                <View style={styles.words}>
                  <Text style={styles.name} numberOfLines={1}>{one.name}</Text>
                  <Text style={[styles.soft, styles.under]}>{state?.undone ? 'Undone' : outcome(one.songs)} · {day(new Date(one.at))}</Text>
                </View>
              </Still>
              {/* empty on a line with no Undo, so every arrow stays in one column */}
              <View testID={`undo-slot-${one.id}`} style={styles.slot}>
                {state?.canUndo && (
                  <Springy style={[styles.undo, running && styles.off]} disabled={running} onPress={() => void undo(one)} accessibilityRole="button" accessibilityLabel={`Undo ${one.name}`}>
                    <Ionicons name="arrow-undo" size={20} color={colors.text} />
                  </Springy>
                )}
              </View>
              <Pressable testID={`open-${one.id}`} style={styles.arrow} onPress={() => onOpen(one)} accessible={false}>
                <Ionicons name="chevron-forward" size={20} color={colors.soft} />
              </Pressable>
            </View>
          </Appear>
        );
      })}
    </View>
  );
}

export function ImportDetail({ one, colors }: { one: Imported; colors: Colors }) {
  const [all, setAll] = useState(false);
  const styles = makeStyles(colors);
  const added = only(one.songs, 'matched');
  const unmatched = only(one.songs, 'unmatched');
  const at = new Date(one.at);

  return (
    <View>
      <Text style={[styles.soft, styles.under]}>{outcome(one.songs)} · {day(at)}, {time(at)}</Text>
      {one.kind === 'link' && (
        <View style={styles.link}>
          <Text style={styles.linkText} numberOfLines={1} selectable>{one.source.replace(/^https?:\/\//, '')}</Text>
        </View>
      )}

      {added.length > 0 && <Text style={styles.label}>Added</Text>}
      {(all ? added : added.slice(0, FIRST)).map((song, place) => (
        <View key={place} style={styles.song}>
          {song.image ? <Image source={{ uri: song.image }} style={styles.cover} /> : <View style={styles.cover}><NoArt colour={colors.soft} /></View>}
          <View style={styles.words}>
            <Text style={styles.name} numberOfLines={1}>{song.title}</Text>
            <Text style={[styles.soft, styles.under]} numberOfLines={1}>{song.artist}</Text>
          </View>
        </View>
      ))}
      {!all && added.length > FIRST && (
        <Springy style={styles.more} onPress={() => setAll(true)}>
          <Text style={styles.strong}>Show all {added.length}</Text>
        </Springy>
      )}

      {unmatched.length > 0 && <Text style={styles.label}>Couldn't be matched</Text>}
      {unmatched.map((song, place) => (
        <Text key={place} style={styles.body}>{song.title} · {song.artist}</Text>
      ))}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    list: { marginTop: 12 },
    entry: { height: 72, flexDirection: 'row', alignItems: 'center', gap: 12, borderBottomWidth: 1, borderBottomColor: colors.card },
    open: { flex: 1, height: 71, flexDirection: 'row', alignItems: 'center', gap: 12 },
    slot: { width: 44 },
    undo: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.card, alignItems: 'center', justifyContent: 'center' },
    arrow: { height: 71, justifyContent: 'center' },
    off: { opacity: 0.4 },
    said: { color: colors.text, fontSize: 14, marginBottom: 8 },
    dot: { width: 10, height: 10, borderRadius: 5 },
    words: { flex: 1 },
    name: { color: colors.text, fontSize: 16 },
    under: { marginTop: 4 },
    link: { height: 44, marginTop: 12, paddingHorizontal: 16, borderRadius: 22, backgroundColor: colors.card, justifyContent: 'center' },
    linkText: { color: colors.herText, fontSize: 14 },
    label: { color: colors.soft, fontSize: 14, marginTop: 32, marginBottom: 8 },
    song: { height: 64, flexDirection: 'row', alignItems: 'center', gap: 12 },
    cover: { width: 48, height: 48, borderRadius: RADIUS.small, backgroundColor: colors.card },
    more: { minHeight: 44, justifyContent: 'center' },
    strong: { color: colors.text, fontSize: 16, fontWeight: '600' },
    body: { color: colors.text, fontSize: 15 },
    soft: { color: colors.soft, fontSize: 14 },
  });
