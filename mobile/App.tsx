import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import { File, Paths } from 'expo-file-system';
import * as Haptics from 'expo-haptics';
import * as ImagePicker from 'expo-image-picker';
import { StatusBar } from 'expo-status-bar';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { Appear, Loading, NowPlaying, Pop, Springy, Still } from './Motion';
import { SwipeToQueue } from './SwipeToQueue';
import { ShuffleButton } from './ShuffleButton';
import { Sidebar, type Mode } from './Sidebar';
import { useEffect, useRef, useState } from 'react';
import { ActionSheetIOS, Alert, Animated, AppState, Easing, Image, Keyboard, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, useColorScheme, View } from 'react-native';
import { clock, type QueueSong } from './CircleQueue';
import { Search } from './Search';
import { FindPage } from './FindPage';
import type { ApplePlayer } from './modules/apple-player';
import type { MixSong, Server } from './server';
import { useAppleHost } from './useAppleHost';
import { useImport } from './useImport';
import { useJoin } from './useJoin';
import { JoinSheet, LiveBar } from './JoinSession';
import { useMix } from './useMix';
import { dark, light } from './colors';
import { EmptyCard, FadeIn, MiniSwipe } from './MiniSwipe';
import { Player, type Song } from './Player';
import { SERVICE, SERVICE_NAME } from './words';

const COVER_LOOKUPS = 30; // Apple's free search allows only so many a minute

type Props = { server: Server; player?: ApplePlayer | null; onSignOut?: () => void };
type Question = 'start' | 'end' | 'take' | 'join';
type Wish = { song?: MixSong; queue?: MixSong; play?: boolean }; // what you were doing when asked to join

export default function App({ server, player = null, onSignOut }: Props) {
  const mix = useMix(server, player);
  useAppleHost(server, player, { home: mix.home, drive: mix.drive, queue: mix.queue });
  const join = useJoin(mix.drive, mix.home?.me.id);
  const here = join.joined ? mix.drive : null; // the session as you see it: nothing until you are in
  const audible = !!here && mix.isPlaying;
  const wish = useRef<Wish>({});
  const [asking, setAsking] = useState(false);
  const [question, setQuestion] = useState<Question>('end');
  const asked = useRef<string | undefined>(undefined); // the song you tapped before there was a session
  const [searching, setSearching] = useState(false);
  const [menuPage, setMenuPage] = useState<'menu' | 'lists'>('menu');
  const phone = useColorScheme();
  const [choice, setIsLight] = useState<boolean | null>(null); // null = you haven't chosen, so follow the phone
  const isLight = choice ?? phone === 'light';
  const [cover, setCover] = useState<string | null>(null);
  const [myPhoto, setMyPhoto] = useState<string | null>(null);
  const [savedMine, setMyName] = useState<string | null>(null);
  const [savedHers, setHerName] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [description, setDescription] = useState(''); // written before it was shared
  const [editing, setEditing] = useState<{ mixId: string; text: string } | null>(null); // the edit box, and whose words are in it
  const [shared, setShared] = useState<{ path: string; uri: string } | null>(null); // the shared photo this phone has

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
  const [playerOpen, setPlayerOpen] = useState(false);
  const [startView, setStartView] = useState<'player' | 'queue'>('player');

  // orange is Tomi and blue is her, on both phones
  const isTomi = mix.home?.me.service !== SERVICE.apple;
  const myName = savedMine ?? (isTomi ? 'Tomi' : 'Her');
  const herName = savedHers ?? (isTomi ? 'Her' : 'Tomi');
  const orangeName = isTomi ? myName : herName;
  const blueName = isTomi ? herName : myName;
  const orange = (id: string | null) => id === mix.home?.spotifyId;

  const songs = mix.songs ?? [];
  const [filter, setFilter] = useState('');
  const [finding, setFinding] = useState(false);
  const opened = useRef(new Animated.Value(0)).current;
  // a timed ease, not a spring: opening the search should feel calm, with no bounce
  const slide = (to: number, done?: () => void) =>
    Animated.timing(opened, { toValue: to, duration: 320, easing: Easing.inOut(Easing.cubic), useNativeDriver: true }).start(({ finished }) => finished && done?.());
  const openSearch = () => {
    setFinding(true);
    slide(1);
  };
  const closeSearch = () => {
    Keyboard.dismiss();
    slide(0, () => {
      setFinding(false);
      setFilter('');
    });
  };
  const dropSearch = () => {
    Keyboard.dismiss();
    opened.setValue(0);
    setFinding(false);
    setFilter('');
  };
  // accents and apostrophes are not worth missing a song over, and the words may come in any order
  const plain = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f'’]/g, '').toLowerCase();
  const words = plain(filter).split(/\s+/).filter(Boolean);
  // before you type: what you played or picked from a search lately, newest first
  const [recent, setRecent] = useState<string[] | null>(null); // track ids; null while the phone is still reading them
  useEffect(() => {
    AsyncStorage.getItem('recent').then((saved) => setRecent(saved ? JSON.parse(saved) : []));
  }, []);
  const remember = (trackId: string) => setRecent((old) => [trackId, ...(old ?? []).filter((id) => id !== trackId)].slice(0, 100));
  useEffect(() => {
    if (recent) AsyncStorage.setItem('recent', JSON.stringify(recent));
  }, [recent]);
  const read = recent !== null;
  useEffect(() => {
    if (read && here && mix.trackId) remember(mix.trackId);
  }, [read, here?.sessionId, mix.trackId]);
  const listed = words.length
    ? songs.filter((song) => words.every((word) => plain(`${song.title} ${song.artist}`).includes(word)))
    : (recent ?? []).flatMap((id) => songs.find((song) => song.trackId === id) ?? []).slice(0, 20); // 20 of this Mix's
  const byTrack = new Map([...mix.driveSongs, ...songs].map((song) => [song.trackId, song]));
  const mixName = mix.mixes.find((m) => m.id === mix.mixId)?.name ?? '';
  const playingMix = mix.mixes.find((m) => m.id === mix.drive?.mixId)?.name ?? mixName;
  // a song removed while it plays is still the song playing
  const seen = useRef(new Map<string, MixSong>());
  for (const song of byTrack.values()) seen.current.set(song.trackId, song);
  // a playing song may be in the Mix, or only in the queue (from search). Anything else was started in Spotify.
  const nowRow = mix.queue.find((item) => item.trackId === mix.trackId);
  const known = (mix.trackId ? byTrack.get(mix.trackId) : undefined) ?? nowRow ?? (mix.trackId ? seen.current.get(mix.trackId) : undefined);
  const playing: Song = known
    ? { id: known.trackId, title: known.title, artist: known.artist, mine: orange(known.ownerId) }
    : { id: mix.trackId ?? '', title: mix.trackId ? 'Playing from Spotify' : 'Starting…', artist: '', mine: true };
  const length = known?.seconds || 0;

  const upcoming = mix.queue.filter((item) => ['sent', 'waiting', 'unconfirmed'].includes(item.status) && !(item.status === 'sent' && item.trackId === mix.trackId));
  const queue: QueueSong[] = upcoming.map((item) => ({
    key: item.id,
    id: item.trackId,
    title: item.title,
    artist: item.artist,
    mine: orange(item.ownerId),
    queuedByMe: orange(item.queuedBy),
    locked: item.status !== 'waiting',
    unconfirmed: item.status === 'unconfirmed',
  }));
  const lengths: Record<string, number> = {};
  for (const song of [...mix.queue, ...songs]) if (song.seconds) lengths[song.trackId] = song.seconds;

  // covers come with the song once the database stores them; until then, ask Apple for the ones on screen first
  const [found, setFound] = useState<Record<string, string>>({});
  const tried = useRef(new Set<string>());
  useEffect(() => {
    const wanted = [...(known ? [known] : []), ...upcoming, ...songs]
      .filter((song) => !('image' in song && song.image) && !tried.current.has(song.trackId))
      .slice(0, Math.max(0, COVER_LOOKUPS - tried.current.size));
    wanted.forEach(async (song) => {
      tried.current.add(song.trackId);
      try {
        const term = encodeURIComponent(`${song.artist} ${song.title}`);
        const response = await fetch(`https://itunes.apple.com/search?term=${term}&entity=song&limit=1`);
        const hit = (await response.json()).results[0];
        if (hit) setFound((old) => ({ ...old, [song.trackId]: hit.artworkUrl100.replace('100x100', '600x600') })); // ask for the big size
      } catch {
        // no internet or no answer: the plain square stays
      }
    });
  }, [mix.songs, mix.trackId, mix.queue]);
  const covers: Record<string, string> = { ...found };
  for (const song of songs) if (song.image) covers[song.trackId] = song.image;

  const importing = useImport(server, mix.mixId, mix.reload);

  // the description and photo of the Mix on screen. Until one is shared, the car Mix shows what this phone had before
  const isCarMix = mix.shown?.name === 'Car Mix';
  // what this phone kept belongs to the first Car Mix: once that is gone, a new one starts clean
  const carMixGone = mix.noMixes || (mix.mixes.length > 0 && !mix.mixes.some((m) => m.name === 'Car Mix'));
  useEffect(() => {
    if (!carMixGone) return;
    setCover(null);
    setDescription('');
    AsyncStorage.multiRemove(['cover', 'description']);
  }, [carMixGone]);
  // what was opened for one Mix closes when another takes its place, so nothing lands on the wrong one
  useEffect(() => {
    setSearching(false);
    setEditing(null);
    if (question === 'start') setAsking(false);
  }, [mix.mixId]);
  useEffect(() => {
    if (!mix.noMixes) return;
    setMenuOpen(false);
    setAsking(false);
    setPlayerOpen(false);
    dropSearch();
  }, [mix.noMixes]);
  const editText = editing && editing.mixId === mix.mixId ? editing.text : null;
  const about = mix.shown?.description || (isCarMix ? description : '');
  const photoPath = mix.shown?.photoPath ?? null;
  const [picked, setPicked] = useState<{ mixId: string; uri: string } | null>(null); // on its way up
  const coverUri = picked && picked.mixId === mix.mixId ? picked.uri
    : photoPath ? (shared?.path === photoPath ? shared.uri : null)
    : isCarMix ? cover : null;

  // one copy of the shared photo per Mix
  async function keepPhoto(mixId: string, path: string, name: string) {
    const old = JSON.parse((await AsyncStorage.getItem(`photo:${mixId}`)) ?? 'null');
    await AsyncStorage.setItem(`photo:${mixId}`, JSON.stringify({ path, name }));
    setShared({ path, uri: new File(Paths.document, name).uri });
    if (old && old.name !== name) {
      const previous = new File(Paths.document, old.name);
      if (previous.exists) previous.delete();
    }
  }

  useEffect(() => {
    const mixId = mix.mixId;
    if (!photoPath || !mixId || shared?.path === photoPath) return;
    let current = true;
    (async () => {
      const kept = JSON.parse((await AsyncStorage.getItem(`photo:${mixId}`)) ?? 'null');
      if (kept?.path === photoPath) return current && setShared({ path: photoPath, uri: new File(Paths.document, kept.name).uri });
      const link = await mix.photoLink(photoPath);
      if (!current) return;
      setShared({ path: photoPath, uri: link });
      const name = `shared-${photoPath.split('/').pop()}`;
      await File.downloadFileAsync(link, new File(Paths.document, name), { idempotent: true });
      if (current) await keepPhoto(mixId, photoPath, name);
    })().catch(() => {}); // no signal: tried again the next time the app opens
    return () => {
      current = false;
    };
  }, [mix.mixId, photoPath]);

  async function pickCover() {
    const mixId = mix.mixId;
    if (!mixId) return;
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [4, 3], quality: 0.7 }); // under 1 quality makes it a JPEG
    if (result.canceled) return;
    const name = `mix-cover-${Date.now()}.jpg`;
    const kept = new File(Paths.document, name);
    new File(result.assets[0].uri).copy(kept);
    setPicked({ mixId, uri: kept.uri });
    const path = await mix.setPhoto(mixId, kept.uri);
    if (path) await keepPhoto(mixId, path, name);
    setPicked(null);
  }

  async function saveDescription() {
    const mixId = mix.mixId;
    // iOS keeps the closing box on screen for a moment: a second tap there must not save empty words
    if (!mixId || editText === null) return;
    const text = editText.trim();
    setEditing(null);
    if (!(await mix.describe(mixId, text))) return setEditing({ mixId, text }); // not saved: give the words back
    if (isCarMix) {
      setDescription('');
      AsyncStorage.removeItem('description');
    }
  }

  // the Apple Music phone needs the native player, which only a newer build has
  function canPlayHere() {
    if (isTomi || player) return true;
    Alert.alert('Update sosu in TestFlight to play on your phone.');
    return false;
  }

  function askToStart(songId?: string) {
    if (!mix.home || mix.starting || !canPlayHere()) return;
    asked.current = songId;
    Keyboard.dismiss(); // the question sits where the keyboard would be
    setQuestion('start');
    setAsking(true);
  }

  function askToJoin(next: Wish) {
    wish.current = next;
    Keyboard.dismiss();
    setQuestion('join');
    setAsking(true);
  }

  function tapSong(song: MixSong) {
    if (finding) remember(song.trackId);
    if (!mix.drive) return askToStart(song.id);
    if (!join.joined) return askToJoin({ song });
    mix.play(song);
  }

  function playMix() {
    if (!mix.drive) return askToStart();
    if (!join.joined) return askToJoin({ play: true });
    mix.togglePause();
  }

  function joinNow() {
    const { song, queue, play } = wish.current;
    wish.current = {};
    join.join();
    if (song) mix.play(song);
    else if (queue) sendToQueue(queue);
    else if (play && !mix.isPlaying) mix.togglePause(); // pressing Play must never stop music already going
  }

  function tapAux() {
    if (mix.starting || !mix.home) return;
    if (!mix.drive) return askToStart();
    const mine = mix.drive.hostId === mix.home.me.id;
    if (!mine && !canPlayHere()) return;
    setQuestion(mine ? 'end' : 'take');
    setAsking(true);
  }

  function answer() {
    setAsking(false);
    if (question === 'join') return joinNow();
    if (question === 'end') {
      endedIt.current = true;
      mix.end().then((done) => done || (endedIt.current = false)); // still on: a later end is news again
    }
    else if (question === 'take') mix.takeOver();
    else if (!mix.drive) mix.start(asked.current); // someone may have started while you were deciding
  }

  function confirmDelete(mixId: string, name: string) {
    Alert.alert('Are you sure?', `${name} and its songs will be gone from both phones.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => void mix.deleteMix(mixId) },
    ]);
  }

  // one list of Mixes, used to open one or to copy a song into one
  function chooseMix(title: string, skip: string | undefined, chosen: (id: string, name: string) => void, deletable?: { id: string; name: string }) {
    const others = mix.mixes.filter((m) => m.id !== skip);
    const options = [...others.map((m) => m.name), 'New Mix…', ...(deletable ? ['Delete this Mix'] : []), 'Cancel'];
    ActionSheetIOS.showActionSheetWithOptions({ title, options, cancelButtonIndex: options.length - 1, destructiveButtonIndex: deletable ? options.length - 2 : undefined }, (i) => {
      if (i < others.length) return chosen(others[i].id, others[i].name);
      if (deletable && i === options.length - 2) return confirmDelete(deletable.id, deletable.name);
      if (i === others.length) {
        Alert.prompt('Name your Mix', undefined, (name) => name?.trim() && mix.createMix(name.trim(), (id) => chosen(id, name.trim())));
      }
    });
  }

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

  const [note, setNote] = useState('');
  const [noteShown, setNoteShown] = useState(false);
  const noteTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(noteTimer.current), []);
  function say(words: string) {
    setNote(words);
    setNoteShown(true);
    clearTimeout(noteTimer.current);
    noteTimer.current = setTimeout(() => setNoteShown(false), 1800);
  }

  // tell you when a session you were in stops, unless you stopped it or it happened while you were away
  const wasIn = useRef(false);
  const endedIt = useRef(false);
  const backAt = useRef(0);
  useEffect(() => {
    const watch = AppState.addEventListener('change', (state) => state === 'active' && (backAt.current = Date.now()));
    return () => watch?.remove();
  }, []);
  useEffect(() => {
    if (!mix.drive) {
      if (wasIn.current && !endedIt.current && Date.now() - backAt.current > 5000) say('The session ended');
      wasIn.current = endedIt.current = false;
    } else wasIn.current = join.joined;
  }, [mix.drive?.sessionId, join.joined]);
  // a question about the old session, or a player open on it, means nothing for the next one
  useEffect(() => {
    setAsking(false);
    setPlayerOpen(false);
  }, [mix.drive?.sessionId]);

  function addToQueue(song: MixSong) {
    if (!mix.drive) return Alert.alert('Nobody is on aux yet.');
    if (!join.joined) return askToJoin({ queue: song });
    sendToQueue(song);
  }

  async function sendToQueue(song: MixSong) {
    Keyboard.dismiss(); // the "Added" note sits where the keyboard would be
    if (!(await mix.queueAdd(song))) return;
    Haptics.impactAsync();
    say('Added to the queue');
  }

  function songMenu(song: MixSong) {
    Haptics.impactAsync();
    ActionSheetIOS.showActionSheetWithOptions(
      { title: `${song.title} · ${song.artist}`, options: ['Add to queue', 'Add to another Mix', 'Remove from this Mix', 'Cancel'], destructiveButtonIndex: 2, cancelButtonIndex: 3 },
      (choice) => {
        if (choice === 2) {
          return Alert.alert(`Remove ${song.title}?`, 'It leaves this Mix for both of you, and its Spotify copy.', [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Remove', style: 'destructive', onPress: () => mix.removeSong(song) },
          ]);
        }
        if (choice === 1) return chooseMix('Add to which Mix?', mix.mixId, (id, name) => mix.addToMix(song, id, name));
        if (choice === 0) addToQueue(song);
      },
    );
  }

  function moveInQueue(key: string, order: QueueSong[]) {
    const rows = order.map((item) => upcoming.find((row) => row.id === item.key)!);
    const waiting = rows.filter((row) => row.status === 'waiting');
    const place = waiting.findIndex((row) => row.id === key) + 1;
    const others = mix.queue.filter((row) => !rows.includes(row));
    if (place) mix.queueChange([...others, ...rows], () => server.queueMove(key, place));
  }
  function removeFromQueue(key: string) {
    mix.queueChange(mix.queue.filter((row) => row.id !== key), () => server.queueRemove(key));
  }

  function makeMix() {
    Alert.prompt('Name your Mix', undefined, (name) => name?.trim() && mix.createMix(name.trim()));
  }

  function openMenu(page: 'menu' | 'lists') {
    setMenuPage(page);
    setMenuOpen(true);
  }

  const auxLabel = mix.starting ? 'Starting…' : !mix.drive ? "I'm on aux" : mix.drive.hostId === mix.home?.me.id ? "You're on aux" : `${herName} is on aux`;

  const colors = isLight ? light : dark;
  const styles = makeStyles(colors);
  const hostColour = orange(mix.drive?.hostId ?? null) ? colors.me : colors.her;

  // `where` keeps the search page's rows apart from the Mix's own
  function songRow(song: MixSong, where: '' | 'found-') {
    const now = !!here && mix.trackId === song.trackId;
    const warm = orange(song.ownerId);
    return (
      <SwipeToQueue id={where + song.id} colour={isTomi ? colors.me : colors.her} onQueue={() => addToQueue(song)}>
        <Still testID={`${where || 'row-'}${song.title}`} style={styles.row} onPress={() => tapSong(song)} onLongPress={() => songMenu(song)}>
          <View style={styles.art}>
            {covers[song.trackId] && <Image source={{ uri: covers[song.trackId] }} style={styles.coverImage} />}
            {now && (
              <View style={styles.playingVeil}>
                <NowPlaying paused={!mix.isPlaying} colour={warm ? dark.me : dark.her} />
              </View>
            )}
          </View>
          <View style={styles.rowWords}>
            <Text style={[styles.songTitle, now && { color: warm ? colors.meText : colors.herText, fontWeight: '700' }]}>{song.title}</Text>
            <Text style={styles.soft}>{song.artist}{song.seconds ? ` · ${clock(song.seconds)}` : ''}</Text>
          </View>
          <Text accessibilityLabel={`added by ${warm ? orangeName : blueName}`}>{warm ? '🧡' : '🩵'}</Text>
        </Still>
      </SwipeToQueue>
    );
  }

  async function pickPhoto(key: 'myPhoto', show: (uri: string) => void) {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      aspect: [1, 1],
    });
    if (result.canceled) return;
    // the picker's file is temporary, so keep our own copy. Only its name is saved: the app's folder can move on an update.
    const name = `${key}-${Date.now()}.jpg`;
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
    <GestureHandlerRootView style={styles.screen}>
    <View testID="screen" style={styles.screen}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {}
        <View style={styles.header}>
          <Text style={[styles.title, styles.headerSide]}>sosu</Text>
          {songs.length > 0 && (
            <Springy style={styles.toggle} onPress={openSearch} accessibilityLabel="Open search">
              <Ionicons name="search" size={22} color={colors.text} />
            </Springy>
          )}
          <Springy style={styles.avatar} onPress={() => openMenu('menu')} accessibilityLabel="Open menu">
            {myPhoto ? (
              <Image testID="top-photo" source={{ uri: myPhoto }} style={styles.coverImage} />
            ) : (
              <Text style={styles.avatarLetter}>{myName.charAt(0).toUpperCase()}</Text>
            )}
          </Springy>
        </View>

        {}
        {mix.noMixes ? (
          <View style={styles.noMixes}>
            <Text style={styles.mixName}>No Mixes yet</Text>
            <Springy style={styles.makeMix} onPress={makeMix} accessibilityLabel="Make a Mix">
              <Text style={styles.auxText}>Make a Mix</Text>
            </Springy>
          </View>
        ) : (
        <>
        <View style={styles.coverShadow}>
          <Still testID="cover" style={styles.cover} onPress={pickCover}>
            {coverUri ? (
              <Image testID="cover-photo" source={{ uri: coverUri }} style={styles.coverImage} />
            ) : (
              <Text style={styles.soft}>add any photo</Text>
            )}
          </Still>
        </View>
        <View style={styles.titleRow}>
          <Springy style={styles.mixButton} onPress={() => chooseMix('Your Mixes', undefined, (id) => mix.openMix(id), mix.mixId ? { id: mix.mixId, name: mixName } : undefined)} accessibilityLabel="Change Mix">
            <Text testID="mix-name" style={styles.mixName}>{mixName}</Text>
            <Ionicons name="chevron-down" size={16} color={colors.soft} />
          </Springy>
          <View style={styles.faces}>
            {[
              { name: orangeName, photo: isTomi ? myPhoto : null, ring: colors.me },
              { name: blueName, photo: isTomi ? null : myPhoto, ring: colors.her }, // the other photo is not synced yet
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
        <Still onPress={() => mix.mixId && setEditing({ mixId: mix.mixId, text: about })} accessibilityLabel="Edit description">
          <Text style={styles.description}>{about || 'Add a description'}</Text>
        </Still>
        <View style={styles.playRow}>
          <Springy style={styles.add} onPress={() => mix.home && setSearching(true)} accessibilityLabel="Add songs">
            <Ionicons name="add" size={20} color={colors.text} />
            <Text style={styles.addText}>Add</Text>
          </Springy>
          <View style={styles.playSide}>
          <ShuffleButton on={mix.shuffle} colours={[colors.me, colors.her]} off={colors.soft} style={styles.toggle} onPress={() => (mix.drive && !join.joined ? askToJoin({}) : mix.toggleShuffle())} />
          <Springy style={styles.playButton} onPress={playMix} accessibilityLabel={audible ? `Pause ${mixName}` : `Play ${mixName}`}>
            <Ionicons name={audible ? 'pause' : 'play'} size={22} color={colors.onAux} style={!audible && styles.nudge} />
          </Springy>
          </View>
        </View>

        {mix.offline && <Text style={styles.soft}>Reconnecting…</Text>}
        {here?.device && <Text style={styles.soft}>Playing on {here.device}</Text>}
        {mix.songs === null && !mix.failed && <Loading colour={colors.card} rows={5} />}
        {mix.songs === null && mix.failed && (
          <View>
            <Text style={styles.end}>{mix.failed}</Text>
            <Springy style={styles.askNo} onPress={mix.reload}>
              <Text style={styles.songTitle}>Try again</Text>
            </Springy>
          </View>
        )}
        {mix.songs?.length === 0 && (
          <View>
            <Text style={styles.end}>No songs yet</Text>
            <Springy style={styles.askNo} onPress={() => openMenu('lists')}>
              <Text style={styles.songTitle}>Add your playlists</Text>
            </Springy>
          </View>
        )}

        {/* song list; the heart on the right says whose song it is */}
        <View>
          {songs.map((song, place) => (
            <Appear key={song.id} delay={Math.min(place, 8) * 40}>
              {songRow(song, '')}
            </Appear>
          ))}
        </View>
        {songs.length > 0 && <Text style={styles.end}>End of playlist</Text>}
        </>
        )}
      </ScrollView>

      {finding && (
        <FindPage amount={opened} words={filter} onWords={setFilter} onClose={closeSearch} onGone={dropSearch} colors={colors}>
          {!words.length && listed.length > 0 && <Text style={styles.soft}>Recent</Text>}
          {listed.map((song) => (
            <View key={song.id}>{songRow(song, 'found-')}</View>
          ))}
          {!listed.length && <Text style={styles.end}>{words.length ? 'No songs match' : 'Find a song in this Mix'}</Text>}
        </FindPage>
      )}

      {}
      {here && (
      <View style={styles.miniPlace}>
      <Pressable style={styles.mini} onPress={() => { setStartView('player'); setPlayerOpen(true); }}>
        <BlurView style={StyleSheet.absoluteFill} intensity={60} tint={isLight ? 'light' : 'dark'} />
        <View style={styles.miniClip}>
          <MiniSwipe onNext={mix.next} onPrevious={mix.previous}>
            <FadeIn key={mix.changing ? 'waiting' : playing.id} style={styles.miniSong}>
              {mix.changing ? (
                <EmptyCard colour={colors.line} />
              ) : (
                <>
                  <View style={styles.art}>{covers[playing.id] && <Image source={{ uri: covers[playing.id] }} style={styles.coverImage} />}</View>
                  <View style={styles.rowWords}>
                    <Text testID="mini-title" style={styles.body} numberOfLines={1}>{playing.title}</Text>
                    <Text style={styles.upNextSmall} numberOfLines={1}>{playing.artist} · {playing.mine ? '🧡' : '🩵'}</Text>
                  </View>
                </>
              )}
            </FadeIn>
          </MiniSwipe>
        </View>
        {}
        <Springy style={styles.toggle} onPress={() => { setStartView('queue'); setPlayerOpen(true); }} accessibilityLabel="Open queue">
          <Ionicons name="list" size={22} color={colors.text} />
        </Springy>
        <Springy style={styles.toggle} onPress={mix.togglePause} accessibilityLabel={mix.isPlaying ? 'Pause' : 'Play'}>
          <Ionicons name={mix.isPlaying ? 'pause' : 'play'} size={22} color={colors.text} />
        </Springy>
        {/* how far into the song you are */}
        <View style={styles.track}>
          <View testID="mini-progress" style={{ height: 3, backgroundColor: playing.mine ? colors.me : colors.her, width: `${length ? Math.min(100, (mix.seconds / length) * 100) : 0}%` }} />
        </View>
      </Pressable>
      </View>
      )}

      <Modal visible={playerOpen && !!here} animationType="slide" transparent onRequestClose={() => setPlayerOpen(false)}>
        <Player
          playing={playing}
          paused={!mix.isPlaying}
          queue={queue}
          onMove={moveInQueue}
          onRemove={removeFromQueue}
          covers={covers}
          ringSongs={songs.map((song) => ({ id: song.trackId }))}
          mixName={playingMix}
          myName={orangeName}
          herName={blueName}
          colors={colors}
          position={length ? Math.min(mix.seconds, length) : mix.seconds}
          lengths={lengths}
          startView={startView}
          onPause={mix.togglePause}
          onNext={mix.next}
          onPrevious={mix.previous}
          changing={mix.changing}
          way={mix.way}
          onSeek={mix.seek}
          onClose={() => setPlayerOpen(false)}
        />
      </Modal>

      <Modal visible={searching} animationType="slide" onRequestClose={() => setSearching(false)}>
        {mix.mixId && <Search server={server} mixId={mix.mixId} mixName={mixName} queueMixId={here?.mixId ?? mix.mixId} driving={!!here} colors={colors} onClose={() => setSearching(false)} onAdded={mix.reload} />}
      </Modal>

      {/* floating button that stays put while the list scrolls; does nothing yet */}
      {!mix.noMixes && !join.live && (
      <Springy style={styles.aux} onPress={tapAux}>
        <BlurView style={StyleSheet.absoluteFill} intensity={40} tint={isLight ? 'dark' : 'light'} />
        {mix.drive && <View style={[styles.auxDot, { backgroundColor: orange(mix.drive.hostId) ? colors.me : colors.her }]} />}
        <Text style={styles.auxText}>{auxLabel}</Text>
      </Springy>
      )}
      {!mix.noMixes && join.live && <LiveBar name={herName} tint={hostColour} colors={colors} onJoin={join.join} />}
      {/* offered once per session, and not over something you are in the middle of */}
      {join.unanswered && !mix.noMixes && !searching && !finding && !menuOpen && editText === null && !asking && !playerOpen && (
        <JoinSheet name={herName} tint={hostColour} colors={colors} onJoin={join.join} onNotNow={join.notNow} />
      )}
      {/* the note spans the screen's width, so it must not take the touches meant for the songs under it */}
      <View testID="queued-note" pointerEvents="none" style={styles.notePlace}>
        <Pop show={noteShown}>
          <View style={styles.note} accessibilityLiveRegion="polite">
            <Ionicons name="checkmark-circle" size={18} color={isTomi ? colors.me : colors.her} />
            <Text style={styles.body}>{note}</Text>
          </View>
        </Pop>
      </View>
      <Modal visible={editText !== null} animationType="fade" transparent onRequestClose={() => setEditing(null)}>
        <Pressable style={styles.editVeil} onPress={() => setEditing(null)} accessibilityLabel="Stop editing" />
        <View style={styles.editBox}>
          <TextInput style={styles.editText} value={editText ?? ''} onChangeText={(text) => setEditing((box) => box && { ...box, text })} placeholder="Add a description" placeholderTextColor={colors.soft} accessibilityLabel="Description" maxLength={120} multiline autoFocus />
          <Springy style={styles.editSave} onPress={saveDescription} accessibilityLabel="Save description">
            <Ionicons name="checkmark" size={24} color={colors.text} />
          </Springy>
        </View>
      </Modal>
      {asking && <View style={styles.askVeil} />}
      <Pop show={asking} style={styles.askPlace}>
          <View style={styles.ask} accessibilityViewIsModal>
            <Text style={styles.askTitle}>{question === 'end' ? 'End the session?' : question === 'take' ? 'Take over?' : question === 'start' ? 'Start a session?' : `Join ${herName}'s session${wish.current.song ? ' to play it' : ''}?`}</Text>
            <Text style={styles.soft}>
              {question === 'end' ? 'Nobody can add to your queue after this.'
                : question === 'take' ? `The music moves from ${herName}'s phone to yours. The queue stays.`
                : question === 'join' ? `The music stays on ${herName}'s phone. The queue stays.`
                : `The music plays on your ${isTomi ? SERVICE_NAME.spotify : SERVICE_NAME.apple}.`}
            </Text>
            <Springy style={styles.askYes} onPress={answer} accessibilityLabel={question === 'join' ? 'Join' : undefined}>
              <Text style={styles.auxText}>{question === 'end' ? 'End session' : question === 'take' ? 'Take over' : question === 'join' ? 'Join' : 'Start'}</Text>
            </Springy>
            <Springy style={styles.askNo} onPress={() => setAsking(false)}>
              <Text style={styles.songTitle}>{question === 'end' ? 'Keep going' : question === 'join' ? 'Cancel' : 'Not now'}</Text>
            </Springy>
          </View>
      </Pop>
      {/* the fade between light and dark; touches pass straight through it */}
      <Animated.View testID="theme-veil" pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: veilColour, opacity: veil }]} />
      <Sidebar
        onSignOut={onSignOut}
        veil={{ colour: veilColour, opacity: veil }}
        visible={menuOpen}
        startPage={menuPage}
        importing={{ server, mixId: mix.mixId, mixName, isTomi, orangeName, blueName, run: importing }}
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
    </GestureHandlerRootView>
  );
}

const isDark = (colors: typeof dark) => colors.background === dark.background; // dark needs a stronger shadow to show

const makeStyles = (colors: typeof dark) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.background },
    noMixes: { minHeight: 520, alignItems: 'center', justifyContent: 'center', gap: 20 },
    makeMix: { height: 56, borderRadius: 16, paddingHorizontal: 32, backgroundColor: colors.aux, alignItems: 'center', justifyContent: 'center' },
    content: { paddingTop: 64, paddingHorizontal: 20, paddingBottom: 208 }, // room for the clock and the button
    header: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    headerSide: { flex: 1 },
    title: { color: colors.text, fontSize: 40, fontWeight: '800', letterSpacing: -1 },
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
    mixButton: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 44 },
    faces: { flexDirection: 'row' },
    face: { width: 32, height: 32, borderRadius: 16, borderWidth: 2, overflow: 'hidden', backgroundColor: colors.card, alignItems: 'center', justifyContent: 'center' },
    overlap: { marginLeft: -8 },
    faceLetter: { color: colors.text, fontSize: 13, fontWeight: '600' },
    add: { height: 44, borderRadius: 22, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: colors.card },
    addText: { color: colors.text, fontSize: 15, fontWeight: '600' },
    description: { color: colors.soft, fontSize: 15, marginTop: 8, padding: 0, minHeight: 24 },
    playRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 16, marginTop: 8, marginBottom: 16 },
    nudge: { marginLeft: 3 },
    playSide: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    playButton: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.aux, alignItems: 'center', justifyContent: 'center' },
    end: { color: colors.soft, fontSize: 13, textAlign: 'center', paddingVertical: 16 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 12, height: 64 },
    art: { width: 48, height: 48, borderRadius: 4, overflow: 'hidden', backgroundColor: colors.card },
    rowWords: { flex: 1 },
    playingVeil: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: '#000000a0', alignItems: 'center', justifyContent: 'center' },
    songTitle: { color: colors.text, fontSize: 16 },
    aux: { position: 'absolute', left: 20, right: 20, bottom: 40, height: 56, borderRadius: 16, overflow: 'hidden', backgroundColor: colors.aux, flexDirection: 'row', gap: 10, alignItems: 'center', justifyContent: 'center' },
    auxDot: { width: 10, height: 10, borderRadius: 5 },
    notePlace: { position: 'absolute', left: 0, right: 0, bottom: 184, alignItems: 'center' },
    note: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 40, paddingHorizontal: 16, borderRadius: 20, backgroundColor: colors.card },
    askVeil: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: '#00000099' },
    askPlace: { position: 'absolute', left: 12, right: 12, bottom: 24 },
    ask: { padding: 24, borderRadius: 24, backgroundColor: colors.card, gap: 12 },
    editVeil: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: 'rgba(0,0,0,0.55)' },
    editBox: { marginTop: 140, marginHorizontal: 24, flexDirection: 'row', alignItems: 'flex-end', gap: 8, padding: 16, borderRadius: 20, backgroundColor: colors.card }, // high up, clear of the keyboard
    editText: { flex: 1, color: colors.text, fontSize: 17, minHeight: 66, padding: 0 },
    editSave: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
    askTitle: { color: colors.text, fontSize: 20, fontWeight: '600' },
    askNo: { height: 48, alignItems: 'center', justifyContent: 'center' },
    askYes: { height: 56, borderRadius: 16, backgroundColor: colors.aux, alignItems: 'center', justifyContent: 'center' },
    miniPlace: { position: 'absolute', left: 12, right: 12, bottom: 104 },
    mini: { height: 68, borderRadius: 16, overflow: 'hidden', backgroundColor: colors.card + '99', paddingLeft: 10, paddingRight: 8, flexDirection: 'row', alignItems: 'center', gap: 12 },
    track: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 3, backgroundColor: colors.line },
    miniClip: { flex: 1, overflow: 'hidden' }, // a dragged song must not cover the buttons
    miniSong: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    upNextSmall: { color: colors.soft, fontSize: 13, marginTop: 2 },
    auxText: { color: colors.onAux, fontSize: 17, fontWeight: '600' },
  });
