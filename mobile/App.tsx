import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import { File, Paths } from 'expo-file-system';
import * as Haptics from 'expo-haptics';
import * as ImagePicker from 'expo-image-picker';
import { StatusBar } from 'expo-status-bar';
import { NowPlaying, Pop, Springy } from './Motion';
import { Sidebar, type Mode } from './Sidebar';
import { useEffect, useRef, useState } from 'react';
import { ActionSheetIOS, Alert, Animated, Easing, Image, Modal, PanResponder, Pressable, ScrollView, StyleSheet, Text, TextInput, useColorScheme, View } from 'react-native';
import { clock, type QueueSong } from './CircleQueue';
import { dark, light } from './colors';
import { Player, type Song } from './Player';

// stand-in songs; later these come from Supabase. mine = from your playlist, or added by you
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

// stands in for the server until the functions are live: start and end always work
const standIn = { start: async () => {}, end: async () => {} };

type Props = { onSignOut?: () => void; auxAtStart?: 'none' | 'me' | 'her'; canHost?: boolean; drive?: typeof standIn };

// auxAtStart and canHost will come from the server too. canHost is false on her phone in v1.
export default function App({ onSignOut, auxAtStart = 'none', canHost = true, drive = standIn }: Props) {
  const [starting, setStarting] = useState(false);
  const [aux, setAux] = useState(auxAtStart);
  const [asking, setAsking] = useState(false);
  const [question, setQuestion] = useState<'end' | 'take'>('end');
  const phone = useColorScheme();
  const [choice, setIsLight] = useState<boolean | null>(null); // null = you haven't chosen, so follow the phone
  const isLight = choice ?? phone === 'light';
  const [cover, setCover] = useState<string | null>(null);
  const [myPhoto, setMyPhoto] = useState<string | null>(null);
  const [myName, setMyName] = useState('Tomi');
  const [herName, setHerName] = useState('Her');
  const [menuOpen, setMenuOpen] = useState(false);
  const [description, setDescription] = useState('');

  // names, description, theme and photos stay on this phone. Saved where you change them, so the starting values never overwrite them.
  useEffect(() => {
    AsyncStorage.multiGet(['myName', 'herName', 'cover', 'description', 'myPhoto', 'theme']).then(([[, mine], [, hers], [, photo], [, about], [, me], [, theme]]) => {
      if (theme) setIsLight(theme === 'Light');
      if (me) setMyPhoto(new File(Paths.document, me).uri);
      if (about !== null) setDescription(about);
      if (mine !== null) setMyName(mine);
      if (hers !== null) setHerName(hers);
      if (photo) setCover(new File(Paths.document, photo).uri);
    });
  }, []);
  function rename(who: 'myName' | 'herName', name: string) {
    (who === 'myName' ? setMyName : setHerName)(name);
    AsyncStorage.setItem(who, name);
  }
  const [queue, setQueue] = useState<QueueSong[]>(
    [songs[1], songs[3], songs[2], songs[4]].map((song) => ({ ...song, key: song.id, queuedByMe: song.mine })),
  );
  const [playerOpen, setPlayerOpen] = useState(false);
  const [covers, setCovers] = useState<Record<string, string>>({});

  // once, when the app opens: ask Apple's free song search for each cover.
  // Stand-in until the real songs from Spotify bring their own covers.
  useEffect(() => {
    songs.forEach(async (song) => {
      try {
        const term = encodeURIComponent(`${song.artist} ${song.title}`);
        const response = await fetch(`https://itunes.apple.com/search?term=${term}&entity=song&limit=1`);
        const found = (await response.json()).results[0];
        if (found?.trackTimeMillis) setLengths((old) => ({ ...old, [song.id]: Math.round(found.trackTimeMillis / 1000) }));
        if (found) setCovers((old) => ({ ...old, [song.id]: found.artworkUrl100.replace('100x100', '600x600') })); // ask for the big size
      } catch {
        // no internet or no answer: the plain square stays
      }
    });
  }, []);

  const [playing, setPlaying] = useState<Song>(songs[0]);
  const [startView, setStartView] = useState<'player' | 'queue'>('player');
  const [paused, setPaused] = useState(true);
  const [started, setStarted] = useState(false); // nothing plays until you ask
  const [shuffled, setShuffled] = useState<Song[] | null>(null);
  const [shuffleMine, setShuffleMine] = useState(true);
  const order = shuffled ?? songs;
  const [history, setHistory] = useState<Song[]>([]);

  const [position, setPosition] = useState(0);
  const [lengths, setLengths] = useState<Record<string, number>>({});
  const length = lengths[playing.id] ?? 200; // a guess until the real length arrives

  // a stand-in clock: one second passes each second while playing
  useEffect(() => {
    if (paused) return;
    const timer = setInterval(() => setPosition((seconds) => seconds + 1), 1000);
    return () => clearInterval(timer);
  }, [paused, playing]);

  useEffect(() => {
    if (position >= length) playNext();
  }, [position, length]);

  function play(song: Song) {
    if (started) setHistory([...history, playing]);
    setStarted(true);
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
      play(order[(order.findIndex((song) => song.id === playing.id) + 1) % order.length]);
    }
  }

  function playMix() {
    if (started) setPaused(!paused);
    else play(order[0]);
  }

  function tapAux() {
    if (starting) return;
    if (!canHost && aux !== 'me') return Alert.alert('Only Tomi can start the music for now.');
    if (aux === 'none') return void startDrive();
    setQuestion(aux === 'me' ? 'end' : 'take');
    setAsking(true);
  }

  // you're only on aux once the music has really started
  async function startDrive() {
    setStarting(true);
    try {
      await drive.start();
      setAux('me');
    } catch (error) {
      Alert.alert((error as Error).message);
    }
    setStarting(false);
  }

  async function endSession() {
    try {
      await drive.end();
      setAux('none');
      setPaused(true);
    } catch (error) {
      Alert.alert((error as Error).message);
    }
  }

  function toggleShuffle() {
    Haptics.selectionAsync();
    if (shuffled) return setShuffled(null);
    setShuffleMine(Math.random() < 0.5);
    const mixed: Song[] = [...songs];
    for (let i = mixed.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [mixed[i], mixed[j]] = [mixed[j], mixed[i]];
    }
    // the song already going counts as heard, so it moves to the front
    setShuffled(started ? [...mixed.filter((song) => song.id === playing.id), ...mixed.filter((song) => song.id !== playing.id)] : mixed);
  }

  function playPrevious() {
    if (position > 3) return setPosition(0); // like Spotify: first press restarts the song
    const last = history[history.length - 1];
    if (!last) return;
    setHistory(history.slice(0, -1));
    // going back from a queued song puts it back at the front of the queue, so it is not lost
    if ('key' in playing) setQueue((old) => [playing as QueueSong, ...old]);
    setPlaying(last);
    setPosition(0);
    setPaused(false);
  }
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
        if (Math.abs(g.dx) < 60) return settle();
        const way = g.dx < 0 ? -1 : 1;
        Animated.timing(swipeX, { toValue: way * 320, duration: 180, useNativeDriver: true }).start(() => {
          if (way < 0) skip.current.next();
          else skip.current.previous();
          swipeX.setValue(-way * 320);
          Animated.timing(swipeX, { toValue: 0, duration: 320, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
        });
      },
      onPanResponderTerminate: settle,
    }),
  ).current;

  const veil = useRef(new Animated.Value(0)).current;
  const [veilColour, setVeilColour] = useState(dark.background);
  const mode: Mode = choice === null ? 'Auto' : choice ? 'Light' : 'Dark';
  function setMode(next: Mode) {
    const chosen = next === 'Auto' ? null : next === 'Light';
    const willBeLight = chosen ?? phone === 'light';
    if (willBeLight === isLight) setIsLight(chosen); // same colours: nothing to fade
    else {
      setVeilColour(willBeLight ? light.background : dark.background);
      Animated.timing(veil, { toValue: 1, duration: 220, useNativeDriver: true }).start(() => {
        setIsLight(chosen); // swap the colours while the screen is covered
        Animated.timing(veil, { toValue: 0, duration: 380, useNativeDriver: true }).start();
      });
    }
    if (next === 'Auto') AsyncStorage.removeItem('theme');
    else AsyncStorage.setItem('theme', next);
  }
  function askName(who: 'myName' | 'herName') {
    Alert.prompt('Name', undefined, (name) => name?.trim() && rename(who, name.trim().slice(0, 16)), 'plain-text', who === 'myName' ? myName : herName);
  }

  // other Mixes you made this session (names -> song ids). Stand-in until Mixes are saved in Supabase
  const [mixes, setMixes] = useState<Record<string, string[]>>({});

  function songMenu(song: Song) {
    Haptics.impactAsync();
    ActionSheetIOS.showActionSheetWithOptions(
      { title: `${song.title} · ${song.artist}`, options: ['Add to queue', 'Add to another Mix', 'Cancel'], cancelButtonIndex: 2 },
      (choice) => {
        // "old =>" means: start from the newest queue, not the one from when the menu opened
        if (choice === 0) setQueue((old) => [...old, { ...song, queuedByMe: true, key: `${song.id}-${Date.now()}` }]);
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
    setMixes((old) => ({ ...old, [name]: [...new Set([...(old[name] ?? []), song.id])] }));
    Alert.alert(`Added to ${name}`);
  }

  const colors = isLight ? light : dark;
  const styles = makeStyles(colors);

  async function pickPhoto(key: 'cover' | 'myPhoto', show: (uri: string) => void) {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      aspect: key === 'cover' ? [4, 3] : [1, 1],
    });
    if (result.canceled) return;
    // the picker's file is temporary, so keep our own copy. Only its name is saved: the app's folder can move on an update.
    const name = `${key === 'cover' ? 'mix-cover' : key}-${Date.now()}.jpg`;
    const kept = new File(Paths.document, name);
    new File(result.assets[0].uri).copy(kept);
    const old = await AsyncStorage.getItem(key);
    await AsyncStorage.setItem(key, name);
    if (old) {
      const previous = new File(Paths.document, old);
      if (previous.exists) previous.delete();
    }
    show(kept.uri);
  }

  return (
    <View testID="screen" style={styles.screen}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {}
        <View style={styles.header}>
          <Text style={styles.title}>sosu</Text>
          <Springy style={styles.avatar} onPress={() => setMenuOpen(true)} accessibilityLabel="Open menu">
            {myPhoto ? (
              <Image testID="top-photo" source={{ uri: myPhoto }} style={styles.coverImage} />
            ) : (
              <Text style={styles.avatarLetter}>{myName.charAt(0).toUpperCase()}</Text>
            )}
          </Springy>
        </View>

        {}
        <View style={styles.coverShadow}>
          <Springy style={styles.cover} onPress={() => pickPhoto('cover', setCover)}>
            {cover ? (
              <Image testID="cover-photo" source={{ uri: cover }} style={styles.coverImage} />
            ) : (
              <Text style={styles.soft}>Add a photo of you two</Text>
            )}
          </Springy>
        </View>
        <View style={styles.titleRow}>
          <Text style={styles.mixName}>Car Mix</Text>
          <View style={styles.faces}>
            {[
              { name: myName, photo: myPhoto, ring: colors.me },
              { name: herName, photo: null, ring: colors.her }, // hers arrives with the backend
            ].map((person, place) => (
              <View key={place} style={[styles.face, { borderColor: person.ring }, place > 0 && styles.overlap]} accessible accessibilityLabel={`${person.name}'s photo`}>
                {person.photo ? (
                  <Image testID="face-photo" source={{ uri: person.photo }} style={styles.coverImage} />
                ) : (
                  <Text style={styles.faceLetter}>{person.name.charAt(0).toUpperCase()}</Text>
                )}
              </View>
            ))}
          </View>
        </View>
        <TextInput
          style={styles.description}
          value={description}
          onChangeText={(text) => {
            setDescription(text);
            AsyncStorage.setItem('description', text);
          }}
          placeholder="Add a description"
          placeholderTextColor={colors.soft}
          maxLength={120}
          multiline
        />
        <View style={styles.playRow}>
          <Springy style={styles.add} onPress={() => Alert.alert('Search is coming next')} accessibilityLabel="Add songs">
            <Ionicons name="add" size={20} color={colors.text} />
            <Text style={styles.addText}>Add</Text>
          </Springy>
          <View style={styles.playSide}>
          <Springy style={styles.toggle} onPress={toggleShuffle} accessibilityLabel={shuffled ? 'Turn shuffle off' : 'Turn shuffle on'}>
            {shuffled && <View testID="shuffle-dot" style={[styles.lit, { backgroundColor: shuffleMine ? colors.me : colors.her }]} />}
            <Ionicons name="shuffle" size={26} color={shuffled ? '#161513' : colors.soft} />
          </Springy>
          <Springy style={styles.playButton} onPress={playMix} accessibilityLabel={paused ? 'Play Car Mix' : 'Pause Car Mix'}>
            <Ionicons name={paused ? 'play' : 'pause'} size={22} color={colors.onAux} style={paused && styles.nudge} />
          </Springy>
          </View>
        </View>

        {/* song list; the heart on the right says whose song it is */}
                <View>
          {}
          {songs.map((song) => (
            <Springy key={song.id} testID={`row-${song.title}`} style={styles.row} onPress={() => play(song)} onLongPress={() => songMenu(song)}>
              <View style={styles.art}>
                {covers[song.id] && <Image source={{ uri: covers[song.id] }} style={styles.coverImage} />}
                {started && playing.id === song.id && (
                  <View style={styles.playingVeil}>
                    <NowPlaying paused={paused} colour={song.mine ? colors.me : colors.her} />
                  </View>
                )}
              </View>
              <View style={styles.rowWords}>
                <Text style={[styles.songTitle, started && playing.id === song.id && { color: song.mine ? colors.meText : colors.herText, fontWeight: '700' }]}>{song.title}</Text>
                <Text style={styles.soft}>{song.artist}{lengths[song.id] ? ` · ${clock(lengths[song.id])}` : ''}</Text>
              </View>
              <Text accessibilityLabel={`added by ${song.mine ? myName : herName}`}>{song.mine ? '🧡' : '🩵'}</Text>
            </Springy>
          ))}
        </View>
        <Text style={styles.end}>End of playlist</Text>
      </ScrollView>

      {}
      {started && (
      <View {...miniSwipe.panHandlers} style={styles.miniPlace}>
      <Pressable style={styles.mini} onPress={() => { setStartView('player'); setPlayerOpen(true); }}>
        <BlurView style={StyleSheet.absoluteFill} intensity={60} tint={isLight ? 'light' : 'dark'} />
        <Animated.View style={[styles.miniSong, { transform: [{ translateX: swipeX }] }]}>
        <View style={styles.art}>{covers[playing.id] && <Image source={{ uri: covers[playing.id] }} style={styles.coverImage} />}</View>
        <View style={styles.rowWords}>
          <Text testID="mini-title" style={styles.body} numberOfLines={1}>{playing.title}</Text>
          <Text style={styles.upNextSmall} numberOfLines={1}>{playing.artist} · {playing.mine ? '🧡' : '🩵'}</Text>
        </View>
        </Animated.View>
        {}
        <Springy style={styles.toggle} onPress={() => { setStartView('queue'); setPlayerOpen(true); }} accessibilityLabel="Open queue">
          <Ionicons name="list" size={22} color={colors.text} />
        </Springy>
        <Springy style={styles.toggle} onPress={() => setPaused(!paused)} accessibilityLabel={paused ? 'Play' : 'Pause'}>
          <Ionicons name={paused ? 'play' : 'pause'} size={22} color={colors.text} />
        </Springy>
        {/* how far into the song you are */}
        <View style={styles.track}>
          <View testID="mini-progress" style={{ height: 3, backgroundColor: playing.mine ? colors.me : colors.her, width: `${Math.min(100, (position / length) * 100)}%` }} />
        </View>
      </Pressable>
      </View>
      )}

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
      <Springy style={styles.aux} onPress={tapAux}>
        <BlurView style={StyleSheet.absoluteFill} intensity={40} tint={isLight ? 'dark' : 'light'} />
        {aux !== 'none' && <View style={[styles.auxDot, { backgroundColor: aux === 'me' ? colors.me : colors.her }]} />}
        <Text style={styles.auxText}>{starting ? 'Starting…' : aux === 'none' ? "I'm on aux" : aux === 'me' ? "You're on aux" : `${herName} is on aux`}</Text>
      </Springy>
      {asking && <View style={styles.askVeil} />}
      <Pop show={asking} style={styles.askPlace}>
          <View style={styles.ask} accessibilityViewIsModal>
            <Text style={styles.askTitle}>{question === 'end' ? 'End the session?' : 'Take over?'}</Text>
            <Text style={styles.soft}>{question === 'end' ? 'Nobody can add to your queue after this.' : `${herName} is on aux. The music moves to your Spotify.`}</Text>
            <Springy style={styles.askYes} onPress={() => { setAsking(false); if (question === 'end') endSession(); else startDrive(); }}>
              <Text style={styles.auxText}>{question === 'end' ? 'End session' : 'Take over'}</Text>
            </Springy>
            <Springy style={styles.askNo} onPress={() => setAsking(false)}>
              <Text style={styles.songTitle}>{question === 'end' ? 'Keep going' : 'Not now'}</Text>
            </Springy>
          </View>
      </Pop>
      {/* the fade between light and dark; touches pass straight through it */}
      <Animated.View testID="theme-veil" pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: veilColour, opacity: veil }]} />
      <Sidebar
        onSignOut={onSignOut}
        veil={{ colour: veilColour, opacity: veil }}
        visible={menuOpen}
        onClose={() => setMenuOpen(false)}
        myName={myName}
        herName={herName}
        onRename={askName}
        myPhoto={myPhoto}
        onPhoto={() => pickPhoto('myPhoto', setMyPhoto)}
        mode={mode}
        onMode={setMode}
        colors={colors}
      />
      <StatusBar style={isLight ? 'dark' : 'light'} />
    </View>
  );
}

const isDark = (colors: typeof dark) => colors.background === dark.background; // dark needs a stronger shadow to show

const makeStyles = (colors: typeof dark) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.background },
    content: { paddingTop: 64, paddingHorizontal: 20, paddingBottom: 208 }, // room for the clock and the button
    header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
    title: { color: colors.text, fontSize: 40, fontWeight: '800', letterSpacing: -1 },
    lit: { position: 'absolute', width: 44, height: 44, borderRadius: 22 },
    toggle: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
    avatar: { overflow: 'hidden', width: 44, height: 44, borderRadius: 22, backgroundColor: colors.card, alignItems: 'center', justifyContent: 'center' },
    avatarLetter: { color: colors.text, fontSize: 18, fontWeight: '600' },
    body: { color: colors.text, fontSize: 15 },
    soft: { color: colors.soft, fontSize: 14, marginTop: 4 },
    coverShadow: { marginTop: 24, borderRadius: 16, backgroundColor: colors.card, shadowColor: '#000', shadowOpacity: isDark(colors) ? 0.6 : 0.22, shadowRadius: 16, shadowOffset: { width: 0, height: 10 } },
    cover: { width: '100%', aspectRatio: 4 / 3, borderRadius: 16, borderCurve: 'continuous', overflow: 'hidden', backgroundColor: colors.card, alignItems: 'center', justifyContent: 'center' },
    coverImage: { width: '100%', height: '100%' },
    titleRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 16 },
    mixName: { color: colors.text, fontSize: 24, fontWeight: '600' },
    faces: { flexDirection: 'row' },
    face: { width: 32, height: 32, borderRadius: 16, borderWidth: 2, overflow: 'hidden', backgroundColor: colors.card, alignItems: 'center', justifyContent: 'center' },
    overlap: { marginLeft: -8 },
    faceLetter: { color: colors.text, fontSize: 13, fontWeight: '600' },
    add: { height: 44, borderRadius: 22, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: colors.card },
    addText: { color: colors.text, fontSize: 15, fontWeight: '600' },
    playSide: { flexDirection: 'row', alignItems: 'center', gap: 16 },
    description: { color: colors.soft, fontSize: 15, marginTop: 8, padding: 0, minHeight: 24 },
    playRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 16, marginTop: 8, marginBottom: 16 },
    nudge: { marginLeft: 3 },
    playButton: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.aux, alignItems: 'center', justifyContent: 'center' },
    end: { color: colors.soft, fontSize: 13, textAlign: 'center', paddingVertical: 16 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 12, height: 64 },
    art: { width: 48, height: 48, borderRadius: 4, overflow: 'hidden', backgroundColor: colors.card },
    rowWords: { flex: 1 },
    playingVeil: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: '#000000a0', alignItems: 'center', justifyContent: 'center' },
    songTitle: { color: colors.text, fontSize: 16 },
    aux: { position: 'absolute', left: 20, right: 20, bottom: 40, height: 56, borderRadius: 16, overflow: 'hidden', backgroundColor: colors.aux, flexDirection: 'row', gap: 10, alignItems: 'center', justifyContent: 'center' },
    auxDot: { width: 10, height: 10, borderRadius: 5 },
    askVeil: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: '#00000099' },
    askPlace: { position: 'absolute', left: 12, right: 12, bottom: 24 },
    ask: { padding: 24, borderRadius: 24, backgroundColor: colors.card, gap: 12 },
    askTitle: { color: colors.text, fontSize: 20, fontWeight: '600' },
    askNo: { height: 48, alignItems: 'center', justifyContent: 'center' },
    askYes: { height: 56, borderRadius: 16, backgroundColor: colors.aux, alignItems: 'center', justifyContent: 'center' },
    miniPlace: { position: 'absolute', left: 12, right: 12, bottom: 104 },
    mini: { height: 68, borderRadius: 16, overflow: 'hidden', backgroundColor: colors.card + '99', paddingLeft: 10, paddingRight: 8, flexDirection: 'row', alignItems: 'center', gap: 12 },
    track: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 3, backgroundColor: colors.line },
    miniSong: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12 },
    upNextSmall: { color: colors.soft, fontSize: 13, marginTop: 2 },
    auxText: { color: colors.onAux, fontSize: 17, fontWeight: '600' },
  });
