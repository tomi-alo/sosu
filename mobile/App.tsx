import { Ionicons } from '@expo/vector-icons'; // a ready-made set of icons
import { BlurView } from 'expo-blur'; // frosted glass
import * as Haptics from 'expo-haptics'; // the little taps you feel
import * as ImagePicker from 'expo-image-picker'; // opens your photo library
import { StatusBar } from 'expo-status-bar'; // the phone's top bar (time, battery)
import { useEffect, useRef, useState } from 'react'; // lets the screen remember things and redraw when they change
import { ActionSheetIOS, Alert, Animated, Easing, Image, Modal, PanResponder, Pressable, ScrollView, StyleSheet, Text, TextInput, useColorScheme, View } from 'react-native'; // TextInput = a box you type in
import { clock, type QueueSong } from './CircleQueue'; // what one queued song looks like
import { Player, type Song } from './Player'; // the full screen player

// two sets of colours with the same names; the toggle picks one
const dark = {
  background: '#161513', // coffee-black
  card: '#262421', // slightly lighter boxes
  text: '#efe9de', // warm white
  panel: '#22201d', // the soft highlight behind the stats
  soft: '#aaa398', // second-line words
  line: '#322f2b', // thin divider
  aux: '#efe9de', // the big button: warm off-white
  onAux: '#161513', // words on the button
  me: '#f5943a', // your orange heart
  her: '#8ad4f5', // her blue heart
};
const light = {
  background: '#f7f4ee', // cream
  card: '#ede7dc',
  text: '#1f1b16',
  panel: '#ffffff', // white highlight on cream
  soft: '#5e554a',
  line: '#e2dbce',
  aux: '#2b2621', // dark brown-grey, so it shows on cream
  onAux: '#f7f4ee',
  me: '#f5943a', // same true heart colours as dark: only the bar uses them
  her: '#8ad4f5',
};

// stand-in songs; later these come from Supabase. mine = you added it
const songs = [
  { id: '1', title: 'Great Guy', artist: 'Asake', mine: true },
  { id: '2', title: 'Dance For You', artist: 'Beyoncé', mine: false },
  { id: '3', title: 'Essence', artist: 'Wizkid', mine: true },
  { id: '4', title: 'Run the World (Girls)', artist: 'Beyoncé', mine: false },
  { id: '5', title: 'Blinding Lights', artist: 'The Weeknd', mine: true },
  { id: '6', title: 'Calm Down', artist: 'Rema', mine: false },
  { id: '7', title: 'Peru', artist: 'Fireboy DML', mine: true },
  { id: '8', title: 'Soweto', artist: 'Victony', mine: false },
  { id: '9', title: 'Passionfruit', artist: 'Drake', mine: true },
  { id: '10', title: 'Too Sweet', artist: 'Hozier', mine: false },
];

export default function App() {
  const phone = useColorScheme(); // what this phone is set to: 'light' or 'dark'
  const [choice, setIsLight] = useState<boolean | null>(null); // null = you haven't chosen, so follow the phone
  const isLight = choice ?? phone === 'light';
  const [cover, setCover] = useState<string | null>(null); // the chosen photo; null = none yet
  const [myName, setMyName] = useState('Tomi'); // your name, editable
  const [herName, setHerName] = useState('Her'); // her name, editable
  const [editing, setEditing] = useState(false); // is the name box open?
  const [queue, setQueue] = useState<QueueSong[]>(
    [songs[1], songs[3], songs[2], songs[4]].map((song) => ({ ...song, key: song.id })),
  ); // songs waiting to play next
  const [playerOpen, setPlayerOpen] = useState(false); // is the full player showing?
  const [covers, setCovers] = useState<Record<string, string>>({}); // song id -> picture address

  // once, when the app opens: ask Apple's free song search for each cover.
  // Stand-in until the real songs from Spotify bring their own covers.
  useEffect(() => {
    songs.forEach(async (song) => {
      try {
        const term = encodeURIComponent(`${song.artist} ${song.title}`); // makes the words safe to put in a web address
        const response = await fetch(`https://itunes.apple.com/search?term=${term}&entity=song&limit=1`);
        const found = (await response.json()).results[0];
        if (found?.trackTimeMillis) setLengths((old) => ({ ...old, [song.id]: Math.round(found.trackTimeMillis / 1000) }));
        if (found) setCovers((old) => ({ ...old, [song.id]: found.artworkUrl100.replace('100x100', '600x600') })); // ask for the big size
      } catch {
        // no internet or no answer: the plain square stays
      }
    });
  }, []);

  const [playing, setPlaying] = useState<Song>(songs[0]); // the song playing now
  const [startView, setStartView] = useState<'player' | 'queue'>('player'); // where the player opens
  const [paused, setPaused] = useState(false);
  const [history, setHistory] = useState<Song[]>([]); // songs already played, for "previous"

  const [position, setPosition] = useState(0); // seconds into the song
  const [lengths, setLengths] = useState<Record<string, number>>({}); // song id -> length in seconds
  const length = lengths[playing.id] ?? 200; // a guess until the real length arrives

  // a stand-in clock: one second passes each second while playing
  useEffect(() => {
    if (paused) return;
    const timer = setInterval(() => setPosition((seconds) => seconds + 1), 1000);
    return () => clearInterval(timer); // stop the clock when pausing
  }, [paused, playing]);

  // reached the end? go to the next song
  useEffect(() => {
    if (position >= length) playNext();
  }, [position, length]);

  // start a song, remembering the one before it
  function play(song: Song) {
    setHistory([...history, playing]);
    setPlaying(song);
    setPosition(0);
    setPaused(false);
  }

  // next: the queue goes first; when it is empty, carry on down the Mix
  function playNext() {
    if (queue.length) {
      play(queue[0]);
      setQueue(queue.slice(1));
    } else {
      play(songs[(songs.findIndex((song) => song.id === playing.id) + 1) % songs.length]);
    }
  }

  function playPrevious() {
    if (position > 3) return setPosition(0); // like Spotify: first press restarts the song
    const last = history[history.length - 1];
    if (!last) return; // nothing before this one
    setHistory(history.slice(0, -1));
    // going back from a queued song puts it back at the front of the queue, so it is not lost
    if ('key' in playing) setQueue((old) => [playing as QueueSong, ...old]);
    setPlaying(last);
    setPosition(0);
    setPaused(false);
  }
  // swiping the mini player: left = next song, right = previous
  const swipeX = useRef(new Animated.Value(0)).current;
  const skip = useRef({ next: playNext, previous: playPrevious });
  skip.current = { next: playNext, previous: playPrevious }; // the finger-follower is made once, so it reads from here
  const sideways = (g: { dx: number; dy: number }) => Math.abs(g.dx) > 12 && Math.abs(g.dx) > Math.abs(g.dy) * 1.5;
  const settle = () => Animated.spring(swipeX, { toValue: 0, useNativeDriver: true, bounciness: 0 }).start();
  const miniSwipe = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponderCapture: (_, g) => sideways(g), // a sideways drag wins over tapping
      onPanResponderMove: (_, g) => swipeX.setValue(g.dx),
      onPanResponderRelease: (_, g) => {
        if (Math.abs(g.dx) < 60) return settle(); // too small: spring back
        const way = g.dx < 0 ? -1 : 1;
        Animated.timing(swipeX, { toValue: way * 320, duration: 180, useNativeDriver: true }).start(() => {
          if (way < 0) skip.current.next();
          else skip.current.previous();
          swipeX.setValue(-way * 320); // bring the new one in from the other side
          Animated.timing(swipeX, { toValue: 0, duration: 320, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
        });
      },
      onPanResponderTerminate: settle,
    }),
  ).current;

  const veil = useRef(new Animated.Value(0)).current; // a sheet of colour laid over the screen
  const [veilColour, setVeilColour] = useState(dark.background);
  function switchTheme() {
    setVeilColour(isLight ? dark.background : light.background); // the colour we are going to
    Animated.timing(veil, { toValue: 1, duration: 220, useNativeDriver: true }).start(() => {
      setIsLight(!isLight); // swap the colours while the screen is covered
      Animated.timing(veil, { toValue: 0, duration: 380, useNativeDriver: true }).start();
    });
  }

  // other Mixes you made this session (names -> song ids). Stand-in until Mixes are saved in Supabase
  const [mixes, setMixes] = useState<Record<string, string[]>>({});

  // the hold menu: Apple's own pop-up from the bottom of the screen
  function songMenu(song: Song) {
    Haptics.impactAsync(); // a bump so you know the hold worked
    ActionSheetIOS.showActionSheetWithOptions(
      { title: `${song.title} · ${song.artist}`, options: ['Add to queue', 'Add to another Mix', 'Cancel'], cancelButtonIndex: 2 },
      (choice) => {
        // "old =>" means: start from the newest queue, not the one from when the menu opened
        if (choice === 0) setQueue((old) => [...old, { ...song, mine: true, key: `${song.id}-${Date.now()}` }]);
        if (choice === 1) chooseMix(song);
      },
    );
  }

  function chooseMix(song: Song) {
    const names = Object.keys(mixes);
    ActionSheetIOS.showActionSheetWithOptions(
      { title: 'Add to which Mix?', options: [...names, 'New Mix…', 'Cancel'], cancelButtonIndex: names.length + 1 },
      (choice) => {
        if (choice < names.length) addToMix(names[choice], song);
        if (choice === names.length) Alert.prompt('New Mix', 'What should it be called?', (name) => name?.trim() && addToMix(name.trim(), song));
      },
    );
  }

  function addToMix(name: string, song: Song) {
    setMixes((old) => ({ ...old, [name]: [...new Set([...(old[name] ?? []), song.id])] })); // Set = no song twice
    Alert.alert(`Added to ${name}`);
  }

  const colors = isLight ? light : dark; // pick the colour set
  const styles = makeStyles(colors); // build the looks with those colours

  // open the photo library and remember the picture you choose
  async function pickCover() {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'], // photos only
      allowsEditing: true, // lets you crop
      aspect: [4, 3], // wide, like the space it fills
    });
    if (!result.canceled) setCover(result.assets[0].uri); // uri = the photo's address on the phone
  }

  return (
    <View style={styles.screen}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {/* top row: title, light/dark, your initial (tap it to change names) */}
        <View style={styles.header}>
          <Text style={styles.title}>sosu</Text>
          <View style={styles.headerRight}>
            <Pressable style={styles.toggle} onPress={switchTheme} accessibilityLabel={isLight ? 'Switch to dark' : 'Switch to light'}>
              {/* moon while light, sun while dark: it shows where a tap takes you */}
              <Ionicons name={isLight ? 'moon-outline' : 'sunny-outline'} size={22} color={colors.text} />
            </Pressable>
            <Pressable style={styles.avatar} onPress={() => setEditing(!editing)} accessibilityLabel="Change names">
              <Text style={styles.avatarLetter}>{myName.charAt(0).toUpperCase()}</Text>
            </Pressable>
          </View>
        </View>

        {/* name boxes, only while editing */}
        {editing && (
          <View style={styles.names}>
            <View style={styles.nameRow}>
              <Text style={styles.body}>🧡</Text>
              <TextInput style={styles.input} value={myName} onChangeText={setMyName} maxLength={16} />
            </View>
            <View style={styles.nameRow}>
              <Text style={styles.body}>🩵</Text>
              <TextInput style={styles.input} value={herName} onChangeText={setHerName} maxLength={16} />
            </View>
            <Pressable style={styles.done} onPress={() => setEditing(false)}>
              <Text style={styles.body}>Done</Text>
            </Pressable>
          </View>
        )}

        {/* the one big thing: your photo together. tap to choose it */}
        <View style={styles.coverShadow}>
          <Pressable style={styles.cover} onPress={pickCover}>
            {cover ? (
              <Image testID="cover-photo" source={{ uri: cover }} style={styles.coverImage} />
            ) : (
              <Text style={styles.soft}>Add a photo of you two</Text>
            )}
          </Pressable>
        </View>
        <Text style={styles.mixName}>Car Mix</Text>
        <Text style={styles.soft}>
          {myName} 🧡 and {herName} 🩵
        </Text>

        {/* whose songs play more: made-up numbers until sosu records plays */}
        <View style={styles.stats}>
          <View style={styles.bar}>
            <View style={{ flex: 58, backgroundColor: colors.me, borderRadius: 2 }} />
            <View style={{ flex: 42, backgroundColor: colors.her, borderRadius: 2 }} />
          </View>
          <View style={styles.barNames}>
            <Text style={styles.body}>🧡 {myName} 58%</Text>
            <Text style={styles.body}>🩵 {herName} 42%</Text>
          </View>
          <View style={styles.most}>
            <View style={styles.mostArt}>{covers['2'] && <Image source={{ uri: covers['2'] }} style={styles.coverImage} />}</View>
            <View>
              <Text style={styles.soft}>Most played</Text>
              <Text style={styles.songTitle}>Dance For You · 12 plays</Text>
            </View>
          </View>
        </View>

        {/* song list; the heart on the right says who added it */}
        <Text style={styles.heading}>Songs</Text>
        <View>
          {/* tap a song = play it now; hold it = a menu of things to do with it */}
          {songs.map((song) => (
            <Pressable key={song.id} style={styles.row} onPress={() => play(song)} onLongPress={() => songMenu(song)}>
              <View style={styles.art}>
                {covers[song.id] && <Image source={{ uri: covers[song.id] }} style={styles.coverImage} />}
              </View>
              <View style={styles.rowWords}>
                <Text style={styles.songTitle}>{song.title}</Text>
                <Text style={styles.soft}>{song.artist}{lengths[song.id] ? ` · ${clock(lengths[song.id])}` : ''}</Text>
              </View>
              <Text accessibilityLabel={`added by ${song.mine ? myName : herName}`}>{song.mine ? '🧡' : '🩵'}</Text>
            </Pressable>
          ))}
        </View>
      </ScrollView>

      {/* mini player: tap it to open the full player */}
      <View {...miniSwipe.panHandlers} style={styles.miniPlace}>
      <Pressable style={[styles.mini, { borderBottomColor: playing.mine ? colors.me : colors.her }]} onPress={() => { setStartView('player'); setPlayerOpen(true); }}>
        <BlurView style={StyleSheet.absoluteFill} intensity={60} tint={isLight ? 'light' : 'dark'} />
        <Animated.View style={[styles.miniSong, { transform: [{ translateX: swipeX }] }]}>
        <View style={styles.art}>{covers[playing.id] && <Image source={{ uri: covers[playing.id] }} style={styles.coverImage} />}</View>
        <View style={styles.rowWords}>
          <Text testID="mini-title" style={styles.body} numberOfLines={1}>{playing.title}</Text>
          <Text style={styles.upNextSmall} numberOfLines={1}>{playing.artist} · {playing.mine ? '🧡' : '🩵'}</Text>
        </View>
        </Animated.View>
        {/* straight to the queue */}
        <Pressable style={styles.toggle} onPress={() => { setStartView('queue'); setPlayerOpen(true); }} accessibilityLabel="Open queue">
          <Ionicons name="list" size={22} color={colors.text} />
        </Pressable>
        <Pressable style={styles.toggle} onPress={() => setPaused(!paused)} accessibilityLabel={paused ? 'Play' : 'Pause'}>
          <Ionicons name={paused ? 'play' : 'pause'} size={22} color={colors.text} />
        </Pressable>
      </Pressable>
      </View>

      <Modal visible={playerOpen} animationType="slide" transparent onRequestClose={() => setPlayerOpen(false)}>
        <Player
          playing={playing}
          paused={paused}
          queue={queue}
          setQueue={setQueue}
          covers={covers}
          ringSongs={songs}
          myName={myName}
          herName={herName}
          colors={colors}
          position={position}
          lengths={lengths}
          onSeek={setPosition}
          startView={startView}
          onPause={() => setPaused(!paused)}
          onNext={playNext}
          onPrevious={playPrevious}
          onClose={() => setPlayerOpen(false)}
        />
      </Modal>

      {/* floating button that stays put while the list scrolls; does nothing yet */}
      <Pressable style={({ pressed }) => [styles.aux, pressed && styles.auxPressed]}>
        <BlurView style={StyleSheet.absoluteFill} intensity={40} tint={isLight ? 'dark' : 'light'} />
        <Text style={styles.auxText}>I'm on aux</Text>
      </Pressable>
      {/* the fade between light and dark; touches pass straight through it */}
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: veilColour, opacity: veil }]} />
      <StatusBar style={isLight ? 'dark' : 'light'} />
    </View>
  );
}

const isDark = (colors: typeof dark) => colors.background === dark.background; // dark needs a stronger shadow to show

// how everything looks, using whichever colour set is on
const makeStyles = (colors: typeof dark) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.background }, // fill the phone
    content: { paddingTop: 64, paddingHorizontal: 20, paddingBottom: 208 }, // room for the clock and the button
    header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }, // side by side
    title: { color: colors.text, fontSize: 40, fontWeight: '800', letterSpacing: -1 }, // the only heavy words
    headerRight: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    toggle: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }, // just the icon, big enough to tap
    avatar: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.card, alignItems: 'center', justifyContent: 'center' }, // circle
    avatarLetter: { color: colors.text, fontSize: 18, fontWeight: '600' },
    body: { color: colors.text, fontSize: 15 },
    soft: { color: colors.soft, fontSize: 14, marginTop: 4 },
    names: { marginTop: 16, backgroundColor: colors.card, borderRadius: 16, padding: 16, gap: 8 },
    nameRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    input: { flex: 1, height: 44, borderRadius: 8, backgroundColor: colors.background, color: colors.text, paddingHorizontal: 12, fontSize: 16 },
    done: { height: 44, alignItems: 'center', justifyContent: 'center' },
    coverShadow: { marginTop: 24, borderRadius: 16, backgroundColor: colors.card, shadowColor: '#000', shadowOpacity: isDark(colors) ? 0.6 : 0.22, shadowRadius: 16, shadowOffset: { width: 0, height: 10 } }, // makes the photo look like it lies on the screen
    cover: { width: '100%', aspectRatio: 4 / 3, borderRadius: 16, borderCurve: 'continuous', overflow: 'hidden', backgroundColor: colors.card, alignItems: 'center', justifyContent: 'center' }, // hidden = photo stays inside the corners
    coverImage: { width: '100%', height: '100%' }, // fill the space
    mixName: { color: colors.text, fontSize: 24, fontWeight: '600', marginTop: 16 },
    bar: { flexDirection: 'row', gap: 2, height: 4 }, // thin line split in two
    stats: { marginTop: 24, padding: 16, gap: 12, borderRadius: 16, borderCurve: 'continuous', backgroundColor: colors.panel, shadowColor: '#3c2814', shadowOpacity: 0.1, shadowRadius: 12, shadowOffset: { width: 0, height: 6 } }, // the highlight
    most: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    mostArt: { width: 44, height: 44, borderRadius: 6, overflow: 'hidden', backgroundColor: colors.card },
    barNames: { flexDirection: 'row', justifyContent: 'space-between' },
    heading: { color: colors.text, fontSize: 24, fontWeight: '600', marginTop: 24, marginBottom: 8 }, // same style as Car Mix
    row: { flexDirection: 'row', alignItems: 'center', gap: 12, height: 64 }, // every row the same height
    art: { width: 48, height: 48, borderRadius: 4, overflow: 'hidden', backgroundColor: colors.card }, // album cover
    rowWords: { flex: 1 }, // takes the middle space
    songTitle: { color: colors.text, fontSize: 16 },
    aux: { position: 'absolute', left: 20, right: 20, bottom: 40, height: 56, borderRadius: 16, overflow: 'hidden', backgroundColor: colors.aux + 'cc', alignItems: 'center', justifyContent: 'center' }, // pinned near the bottom
    miniPlace: { position: 'absolute', left: 12, right: 12, bottom: 104 }, // sits just above the big button
    mini: { height: 68, borderRadius: 16, overflow: 'hidden', backgroundColor: colors.card + '99', borderBottomWidth: 3, paddingLeft: 10, paddingRight: 8, flexDirection: 'row', alignItems: 'center', gap: 12 },
    miniSong: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12 }, // the part that slides
    upNextSmall: { color: colors.soft, fontSize: 13, marginTop: 2 },
    auxPressed: { opacity: 0.8, transform: [{ scale: 0.98 }] }, // shrinks a little when tapped
    auxText: { color: colors.onAux, fontSize: 17, fontWeight: '600' },
  });
