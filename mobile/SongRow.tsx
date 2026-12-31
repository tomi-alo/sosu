import { Ionicons } from '@expo/vector-icons';
import { memo, useMemo } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { clock } from './CircleQueue';
import { dark } from './colors';
import { NowPlaying, Still } from './Motion';
import type { MixSong } from './server';
import { SwipeToQueue } from './SwipeToQueue';
import { RADIUS } from './sizes';
import { NoArt } from './NoArt';

type Call = (song: MixSong) => void;
type Props = {
  song: MixSong;
  where: '' | 'found-'; // keeps the search page's rows apart from the Mix's own
  colors: typeof dark;
  cover?: string;
  warm: boolean; // Tomi's song
  owner: string;
  now: boolean;
  paused: boolean;
  myColour: string; // whoever's phone this is: what they queue, and what they tick
  selecting?: boolean;
  selected?: boolean;
  byHand?: boolean;
  // each is given the song, so one set of functions can serve every row and no row is redrawn for them
  onPress: Call;
  onLongPress: Call;
  onQueue: Call;
  onRemove: Call;
  onToggle?: Call;
};

// memoised: the whole screen redraws every second while music plays, and a long Mix has hundreds of rows
export const SongRow = memo(function SongRow({ song, where, colors, cover, warm, owner, now, paused, myColour, selecting = false, selected = false, byHand = false, onPress, onLongPress, onQueue, onRemove, onToggle }: Props) {
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <SwipeToQueue id={where + song.id} colour={myColour} off={selecting} onQueue={() => onQueue(song)} onRemove={() => onRemove(song)}>
      <Still
        testID={`${where || 'row-'}${song.title}`}
        style={[styles.row, selecting && styles.card, selected && selecting && styles.picked]}
        onPress={() => (selecting ? onToggle?.(song) : onPress(song))}
        onLongPress={selecting ? undefined : () => onLongPress(song)}
        accessibilityState={selecting ? { selected } : undefined}
      >
        <View style={styles.art}>
          {cover ? <Image source={{ uri: cover }} style={styles.coverImage} /> : <NoArt colour={colors.soft} />}
          {now && (
            <View style={styles.playingVeil}>
              <NowPlaying paused={paused} colour={warm ? dark.me : dark.her} />
            </View>
          )}
        </View>
        <View style={styles.words}>
          <Text style={[styles.title, now && { color: warm ? colors.meText : colors.herText, fontWeight: '700' }]} numberOfLines={1}>{song.title}</Text>
          <Text style={styles.artist} numberOfLines={1}>{song.artist}{song.seconds ? ` · ${clock(song.seconds)}` : ''}</Text>
        </View>
        {byHand && <Text style={styles.byHand}>by hand</Text>}
        {selecting ? (
          <View testID={`tick-${song.title}`} style={[styles.tick, selected && { borderWidth: 0, backgroundColor: myColour }]}>
            {selected && <Ionicons name="checkmark" size={16} color={colors.background} />}
          </View>
        ) : (
          <Text accessibilityLabel={`added by ${owner}`}>{warm ? '🧡' : '🩵'}</Text>
        )}
      </Still>
    </SwipeToQueue>
  );
});

const makeStyles = (colors: typeof dark) =>
  StyleSheet.create({
    row: { flexDirection: 'row', alignItems: 'center', gap: 12, height: 64 },
    // the card reaches past the words, so they do not move when picking starts
    card: { marginHorizontal: -12, paddingHorizontal: 12, borderRadius: RADIUS.medium },
    picked: { backgroundColor: colors.card },
    art: { width: 48, height: 48, borderRadius: RADIUS.small, overflow: 'hidden', backgroundColor: colors.card },
    coverImage: { width: '100%', height: '100%' },
    playingVeil: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: '#000000a0', alignItems: 'center', justifyContent: 'center' },
    words: { flex: 1 },
    title: { color: colors.text, fontSize: 16 },
    artist: { color: colors.soft, fontSize: 14, marginTop: 4 },
    byHand: { color: colors.soft, fontSize: 13 },
    tick: { width: 26, height: 26, borderRadius: 13, borderWidth: 1, borderColor: colors.line, alignItems: 'center', justifyContent: 'center' },
  });
