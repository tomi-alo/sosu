import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import { File, Paths } from 'expo-file-system';
import * as Haptics from 'expo-haptics';
import * as ImagePicker from 'expo-image-picker';
import { StatusBar } from 'expo-status-bar';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { Appear, Loading, Pop, Springy, Still, Swap } from './Motion';
import { DefaultCover } from './DefaultCover';
import { useReduceMotion } from './useReduceMotion';
import { SongRow } from './SongRow';
import { ask, askEither, askName, CardHost, cardOpen, dismissCard, notice, pick, UnlessCard } from './Cards';
import { ShuffleButton } from './ShuffleButton';
import { Sidebar, type Mode } from './Sidebar';
import { useEffect, useRef, useState, useDeferredValue, useMemo } from 'react';
import { ActivityIndicator, Animated, AppState, Easing, Image, Keyboard, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, useColorScheme, useWindowDimensions, View } from 'react-native';
import type { QueueSong } from './CircleQueue';
import { Search } from './Search';
import { plain } from './plain';
import { FindPage } from './FindPage';
import type { AppleLibrary, ApplePlayer } from './modules/apple-player';
import type { MixSong, Server } from './server';
import { useAppleHost } from './useAppleHost';
import { useImport } from './useImport';
import { useJoin } from './useJoin';
import { JoinSheet, LiveBar } from './JoinSession';
import { MakeMix, NoMixes } from './NoMixes';
import { NoSongs } from './NoSongs';
import { useMix } from './useMix';
import { dark, light, RED, RED_ON_DARK, VEIL, INK } from './colors';
import { EmptyCard, FadeIn, MiniSwipe } from './MiniSwipe';
import { Player, type Song } from './Player';
import { SERVICE, SERVICE_NAME } from './words';
import { CONTROL, RADIUS, FLOATING } from './sizes';
import { NoArt } from './NoArt';
import { mixStats } from './mixStats';
import { remembering } from './remembering';

const COVER_LOOKUPS = 30; // Apple's free search allows only so many a minute
const MOST_REMOVED = 500; // what one call to the server takes

type Props = { server: Server; player?: ApplePlayer | null; library?: AppleLibrary | null; onSignOut?: () => void };
type Question = 'start' | 'end' | 'take' | 'join';
type Wish = { song?: MixSong; queue?: MixSong; play?: boolean }; // what you were doing when asked to join

export default function App({ server, player: native = null, library = null, onSignOut }: Props) {
  const player = useMemo(() => native && remembering(native), [native]);
  const mix = useMix(server, player);
  useAppleHost(server, player, { home: mix.home, drive: mix.drive, queue: mix.queue, held: mix.onHold, keep: mix.keepPlaying });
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
  const [herPhoto, setHerPhoto] = useState<string | null>(null); // what this phone shows for the other person
  const [savedMine, setMyName] = useState<string | null>(null);
  const [savedHers, setHerName] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [description, setDescription] = useState(''); // written before it was shared
  const [editing, setEditing] = useState<{ mixId: string; text: string } | null>(null); // the edit box, and whose words are in it
  const [shared, setShared] = useState<{ path: string; uri: string } | null>(null); // the shared photo this phone has

  // names, description, theme and photos stay on this phone. Saved where you change them, so the starting values never overwrite them.
  useEffect(() => {
    AsyncStorage.multiGet(['myName', 'herName', 'cover', 'description', 'myPhoto', 'theme', 'herPhoto']).then(([[, mine], [, hers], [, photo], [, about], [, me], [, theme], [, them]]) => {
      if (theme) setIsLight(theme === 'Light');
      if (me) setMyPhoto(new File(Paths.document, me).uri);
      if (them) setHerPhoto(new File(Paths.document, them).uri);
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
  const [only, setOnly] = useState<boolean | null>(null); // whose songs to show: true = Tomi's, null = everyone's
  useEffect(() => setOnly(null), [mix.mixId]);
  // the face answers the tap at once; a long list takes a moment to follow
  const listOf = useDeferredValue(only);
  const shown = listOf === null ? songs : songs.filter((song) => orange(song.ownerId) === listOf);
  const onlyName = only === null ? '' : only ? orangeName : blueName;
  const [selection, setSelection] = useState<ReadonlySet<string> | null>(null); // null = not picking
  const selecting = selection !== null;
  const lastChosen = useRef(0); // the Remove button keeps its number while it fades
  const chosen = selection ? songs.filter((song) => selection.has(song.id)).map((song) => song.id) : [];
  if (chosen.length) lastChosen.current = chosen.length;
  // the picking page rises over the Mix and drops away again, the way Add does. 1 = below the screen
  const still = useReduceMotion();
  const drop = useRef(new Animated.Value(1)).current;
  const [leaving, setLeaving] = useState(false);
  const [landed, setLanded] = useState(false);
  // a screenful to move with: building every row of a long Mix froze the phone until the slide was over
  const SCREENFUL = 12;
  const { height } = useWindowDimensions();
  function startPicking() {
    drop.setValue(still ? 0 : 1);
    setLeaving(false);
    setLanded(!!still);
    setSelection(new Set());
  }
  // Only once the page is there: building a long Mix's rows takes longer than the slide, which then never showed
  useEffect(() => {
    if (!selecting || still) return;
    // and one screen tick more: the rows are React's before they are the phone's
    const tick = requestAnimationFrame(() =>
      Animated.timing(drop, { toValue: 0, duration: 320, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start(({ finished }) => {
        if (!finished) return;
        drop.setValue(0); // the phone moved it without React, so tell React where it ended
        setLanded(true);
      }),
    );
    return () => cancelAnimationFrame(tick);
  }, [selecting]);
  function stopPicking(after?: () => void) {
    if (leaving) return; // a second slide would stop the first, and drop what was to happen after it
    if (still) {
      setSelection(null);
      return after?.();
    }
    setLeaving(true);
    Animated.timing(drop, { toValue: 1, duration: 260, easing: Easing.in(Easing.cubic), useNativeDriver: true }).start(({ finished }) => {
      if (!finished) return;
      setSelection(null);
      setLeaving(false);
      after?.();
    });
  }
  useEffect(() => {
    if (!mix.songs) return;
    setSelection((now) => {
      const left = now && mix.songs!.filter((song) => now.has(song.id)).map((song) => song.id);
      return !left || left.length === now!.size ? now : new Set(left);
    });
  }, [mix.songs]);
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
  // the words may come in any order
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
  // what the server noted about a song of no one's, as long as it is still about this one
  const outside = !known && mix.drive?.outside?.trackId === mix.trackId ? mix.drive?.outside : null;
  const playing: Song = known
    ? { id: known.trackId, title: known.title, artist: known.artist, mine: orange(known.ownerId) }
    : { id: mix.trackId ?? '', title: outside?.title ?? (mix.trackId ? 'Playing from Spotify' : 'Starting…'), artist: outside?.artist ?? '', mine: true };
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
  if (outside?.image) covers[outside.trackId] = outside.image;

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
    setSelection(null);
    if (question === 'start') setAsking(false);
  }, [mix.mixId]);
  // the other phone took over while you were being asked: ending it would stop their music
  useEffect(() => {
    if (question === 'end') setAsking(false);
  }, [mix.drive?.hostId]);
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

  // the other Mixes' photos, for Your Mixes. Saved as files: a link from the server stops working after ten minutes
  const [mixArt, setMixArt] = useState<Record<string, string>>({});
  const photos = mix.mixes.filter((m) => m.photoPath).map((m) => `${m.id} ${m.photoPath}`).join('\n');
  useEffect(() => {
    for (const line of photos ? photos.split('\n') : []) {
      const [mixId, path] = line.split(' ');
      if (mixArt[path]) continue;
      const show = (uri: string) => setMixArt((now) => ({ ...now, [path]: uri }));
      (async () => {
        const kept = JSON.parse((await AsyncStorage.getItem(`photo:${mixId}`)) ?? 'null');
        if (kept?.path === path) return show(new File(Paths.document, kept.name).uri);
        const link = await mix.photoLink(path);
        show(link);
        const name = `shared-${path.split('/').pop()}`;
        await File.downloadFileAsync(link, new File(Paths.document, name), { idempotent: true });
        show(new File(Paths.document, name).uri);
      })().catch(() => {}); // no signal: the two circles, until the list of Mixes changes or the app reopens
    }
  }, [photos]);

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
    notice('Update sosu in TestFlight to play on your phone.', { bad: true });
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

  function endSession() {
    endedIt.current = true;
    mix.end().then((done) => done || (endedIt.current = false)); // still on: a later end is news again
  }

  async function endTheirs() {
    setAsking(false);
    if (await ask({ title: `End ${herName}'s session?`, message: `The music stops on ${herName}'s phone.`, yes: 'End session' })) endSession();
  }

  function answer() {
    setAsking(false);
    if (question === 'join') return joinNow();
    if (question === 'end') endSession();
    else if (question === 'take') mix.takeOver();
    else if (!mix.drive) mix.start(asked.current); // someone may have started while you were deciding
  }

  // what the open card is about. If that goes, the card goes with it
  const subject = useRef<{ mixId?: string; songs?: string[] } | null>(null);
  function cardAbout<T>(about: { mixId?: string; songs?: string[] }, open: () => Promise<T>) {
    if (cardOpen()) return open(); // refused: the card already there keeps its own
    const thing = about.songs ? { ...about, mixId: mix.mixId } : about; // a song is on the Mix it was picked from
    subject.current = thing;
    return open().finally(() => subject.current === thing && (subject.current = null));
  }
  useEffect(() => {
    const thing = subject.current;
    if (!thing) return;
    const mixGone = !!thing.mixId && !mix.mixes.some((m) => m.id === thing.mixId);
    // another Mix on screen, or the song is off this one
    const songGone = !!thing.songs && !!mix.songs && thing.songs.some((id) => !mix.songs!.some((song) => song.id === id));
    if (mixGone || songGone) dismissCard();
  }, [mix.songs, mix.mixes]);

  async function confirmDelete(mixId: string, name: string) {
    const request = { title: `Delete ${name}?`, message: `${name} and its songs will be gone from both phones.`, yes: 'Delete', no: 'Keep it', destructive: true };
    if (await cardAbout({ mixId }, () => ask(request))) mix.deleteMix(mixId);
  }

  // a name that could not be saved is asked for again, with what you typed still there
  async function nameMix(then?: (id: string, name: string) => void) {
    let typed = '';
    for (;;) {
      const name = await askName({ title: 'Name your Mix', initial: typed, yes: 'Create' });
      if (!name || (await mix.createMix(name, then && ((id) => then(id, name))))) return;
      if (askingNow.current) return; // never over a question you have since opened
      typed = name;
    }
  }

  // one list of Mixes, used to open one or to copy a song into one
  async function chooseMix(title: string, skip: string | undefined, chosen: (id: string, name: string) => void, deletable?: { id: string; name: string }, song?: MixSong) {
    const others = mix.mixes.filter((m) => m.id !== skip);
    const options = [
      // the Mix on screen is counted from its own rows, which change before the next read of the list
      ...others.map((m) => {
        const count = m.id === mix.mixId && mix.songs ? mix.songs.length : m.songs;
        const image = m.id === mix.mixId ? coverUri : m.photoPath ? mixArt[m.photoPath] : m.name === 'Car Mix' ? cover : null;
        return { label: m.name, detail: count === undefined ? undefined : `${count} ${count === 1 ? 'song' : 'songs'}`, checked: m.id === mix.mixId, mix: true, image: image ?? undefined };
      }),
      { label: '+ New Mix', primary: true },
      ...(deletable ? [{ label: 'Delete this Mix', destructive: true }] : []),
    ];
    const i = await cardAbout(song ? { songs: [song.id] } : { mixId: deletable?.id }, () => pick({ title, options }));
    if (i === null) return;
    if (i < others.length) return chosen(others[i].id, others[i].name);
    if (i === others.length) return nameMix(chosen);
    if (deletable) confirmDelete(deletable.id, deletable.name);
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
  async function askForName(who: 'myName' | 'herName') {
    const name = await askName({ title: who === 'myName' ? 'Your name' : `${herName}'s name`, initial: who === 'myName' ? myName : herName, yes: 'Save', max: 16 });
    if (name) rename(who, name.slice(0, 16));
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

  useEffect(() => {
    if (!mix.stillOn) return;
    let up = true;
    const request = { title: 'Still on aux?', message: `${playingMix} was playing when sosu closed.`, yes: 'Keep playing', no: 'End session' };
    askEither(request).then((keep) => {
      up = false;
      if (keep) mix.keepPlaying();
      else if (keep === false) endSession();
    });
    // taken over or ended elsewhere: there is nothing left to ask about
    return () => void (up && dismissCard());
  }, [mix.stillOn]);

  function addToQueue(song: MixSong) {
    if (!mix.drive) return notice('Nobody is on aux yet.', { bad: true });
    if (!join.joined) return askToJoin({ queue: song });
    sendToQueue(song);
  }

  async function sendToQueue(song: MixSong) {
    Keyboard.dismiss(); // the "Added" note sits where the keyboard would be
    if (!(await mix.queueAdd(song))) return;
    Haptics.impactAsync();
    say('Added to the queue');
  }

  const removeRequest = (title: string) => ({ title, message: `It leaves ${mixName} for both of you.`, yes: 'Remove', no: 'Keep it', destructive: true });

  async function askRemove(song: MixSong) {
    if (await cardAbout({ songs: [song.id] }, () => ask(removeRequest(`Remove ${song.title}?`)))) mix.removeSong(song);
  }

  async function askRemoveChosen() {
    const ids = chosen;
    if (!(await cardAbout({ songs: ids }, () => ask(removeRequest(`Remove ${ids.length} ${ids.length === 1 ? 'song' : 'songs'}?`))))) return;
    stopPicking(() => mix.removeSongs(ids)); // after the page is gone, so nothing is pulled off it on the way down
  }

  const tooMany = () => notice(`You can remove ${MOST_REMOVED} songs at a time`, { bad: true });
  function toggle(song: MixSong) {
    if (!selection) return;
    const next = new Set(chosen);
    if (!next.delete(song.id)) {
      if (next.size >= MOST_REMOVED) return tooMany();
      next.add(song.id);
    }
    setSelection(next);
  }
  // by the tap, not by what the list has caught up to: All must never reach the other person's songs
  const theirs = only === null ? songs : songs.filter((song) => orange(song.ownerId) === only);
  const allTicked = theirs.length > 0 && theirs.filter((song) => selection?.has(song.id)).length >= Math.min(theirs.length, MOST_REMOVED);
  function selectAll() {
    if (allTicked) return setSelection(new Set());
    if (theirs.length > MOST_REMOVED) tooMany();
    setSelection(new Set(theirs.slice(0, MOST_REMOVED).map((song) => song.id)));
  }

  async function songMenu(song: MixSong) {
    Haptics.impactAsync();
    const options = [{ label: 'Add to queue', primary: true }, { label: 'Add to another Mix' }, { label: `Remove from ${mixName}`, destructive: true }];
    const choice = await cardAbout({ songs: [song.id] }, () => pick({ title: song.title, song: { title: song.title, artist: song.artist, image: covers[song.trackId] }, options }));
    // read again: the card may have been open a while
    const now = latest.current;
    if (choice === 0) now.addToQueue(song);
    if (choice === 1) now.chooseMix('Add to which Mix?', mix.mixId, (id, name) => mix.addToMix(song, id, name), undefined, song);
    if (choice === 2) now.askRemove(song);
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

  function openMenu(page: 'menu' | 'lists') {
    setMenuPage(page);
    setMenuOpen(true);
  }

  const auxLabel = mix.starting ? 'Starting…' : !mix.drive ? "I'm on aux" : mix.drive.hostId === mix.home?.me.id ? "You're on aux" : `${herName} is on aux`;

  const offering = join.unanswered && !mix.noMixes && !searching && !finding && !menuOpen && editText === null && !asking && !playerOpen && !selecting;
  const askingNow = useRef(asking);
  askingNow.current = asking;
  const colors = isLight ? light : dark;
  const styles = makeStyles(colors);
  const hostColour = orange(mix.drive?.hostId ?? null) ? colors.me : colors.her;
  const people = [
    { name: orangeName, photo: isTomi ? myPhoto : herPhoto, ring: colors.me },
    { name: blueName, photo: isTomi ? herPhoto : myPhoto, ring: colors.her }, // each phone chooses both: photos are not shared yet
  ];

  // the rows are memoised, so they get functions that never change and still reach what is on screen now
  const latest = useRef({ tapSong, songMenu, addToQueue, askRemove, chooseMix, toggle });
  latest.current = { tapSong, songMenu, addToQueue, askRemove, chooseMix, toggle };
  const [rowCalls] = useState(() => ({
    onPress: (song: MixSong) => latest.current.tapSong(song),
    onLongPress: (song: MixSong) => void latest.current.songMenu(song), // nothing returned: a card may stay open for ever
    // holding and then dragging has already opened the menu, so the drag does nothing more
    onQueue: (song: MixSong) => cardOpen() || latest.current.addToQueue(song),
    onRemove: (song: MixSong) => void (cardOpen() || latest.current.askRemove(song)),
    onToggle: (song: MixSong) => latest.current.toggle(song),
  }));

  // `where` keeps the search page's rows apart from the Mix's own
  function songRow(song: MixSong, where: '' | 'found-', picking = false) {
    const now = !!here && mix.trackId === song.trackId;
    const warm = orange(song.ownerId);
    return (
      <SongRow
        song={song}
        where={where}
        colors={colors}
        cover={covers[song.trackId]}
        warm={warm}
        owner={warm ? orangeName : blueName}
        now={now}
        paused={now && !mix.isPlaying}
        queueColour={isTomi ? colors.me : colors.her}
        selecting={picking}
        selected={!!selection?.has(song.id)}
        byHand={song.byHand}
        {...rowCalls}
      />
    );
  }

  async function pickPhoto(key: 'myPhoto' | 'herPhoto', show: (uri: string) => void) {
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
      {/* it stays where it was under the picking page, so it is already there when that drops away */}
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" accessibilityElementsHidden={selecting} importantForAccessibility={selecting ? 'no-hide-descendants' : 'auto'}>
        <View style={styles.header}>
          <Text style={[styles.title, styles.headerSide]}>sosu</Text>
          {songs.length > 0 && (
            <Springy style={styles.toggle} onPress={openSearch} accessibilityLabel="Open search">
              <Ionicons name="search" size={24} color={colors.text} />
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
          <NoMixes people={people} colors={colors} />
        ) : (
        <>
        <>
        <View style={styles.coverShadow}>
          <Still testID="cover" style={styles.cover} onPress={pickCover}>
            {coverUri ? (
              <Image testID="cover-photo" source={{ uri: coverUri }} style={styles.coverImage} />
            ) : (
              <>
                <DefaultCover size={128} colors={colors} />
                <Text style={styles.soft}>add any photo</Text>
              </>
            )}
          </Still>
        </View>
        <View style={styles.titleRow}>
          <Springy style={styles.mixButton} onPress={() => void chooseMix('Your Mixes', undefined, (id) => mix.openMix(id), mix.mixId ? { id: mix.mixId, name: mixName } : undefined)} accessibilityLabel="Change Mix">
            <Text testID="mix-name" style={styles.mixName} numberOfLines={1}>{mixName}</Text>
            <Ionicons name="chevron-down" size={16} color={colors.soft} />
          </Springy>
          <View style={styles.faces}>
            {people.map((person, place) => {
              const tomis = place === 0;
              const on = only === tomis;
              return (
                <Springy key={place} style={styles.faceTap} onPress={() => {
                  Haptics.impactAsync();
                  setOnly(on ? null : tomis);
                }} accessibilityRole="button" accessibilityLabel={`Show ${person.name}'s songs`} accessibilityState={{ selected: on }}>
                  <View style={[styles.faceHalo, on && { borderColor: person.ring }]}>
                    <View style={[styles.face, { borderColor: person.ring }, on && { backgroundColor: person.ring }]} accessible accessibilityLabel={`${person.name}'s photo`}>
                      {person.photo ? (
                        <Image testID="face-photo" source={{ uri: person.photo }} style={styles.coverImage} />
                      ) : (
                        <Text style={[styles.faceLetter, on && styles.faceLetterOn]}>{person.name.charAt(0).toUpperCase()}</Text>
                      )}
                    </View>
                  </View>
                </Springy>
              );
            })}
          </View>
        </View>
        <Still onPress={() => mix.mixId && setEditing({ mixId: mix.mixId, text: about })} accessibilityLabel="Edit description">
          <Text style={[styles.description, only !== null && { color: only ? colors.meText : colors.herText }]}>
            {only === null ? about || 'Add a description' : `${onlyName}'s songs`}
          </Text>
        </Still>
        <View style={styles.playRow}>
          <View style={styles.playSide}>
          <Springy style={styles.add} onPress={() => mix.home && setSearching(true)} accessibilityLabel="Add songs">
            <Ionicons name="add" size={20} color={colors.text} />
            <Text style={styles.addText}>Add</Text>
          </Springy>
          {songs.length > 0 && (
            <Springy style={styles.add} onPress={startPicking} accessibilityRole="button">
              <Text style={styles.addText}>Select</Text>
            </Springy>
          )}
          </View>
          <View style={styles.playSide}>
          <ShuffleButton on={mix.shuffle} colours={[colors.me, colors.her]} off={colors.soft} style={styles.toggle} onPress={() => (mix.drive && !join.joined ? askToJoin({}) : mix.toggleShuffle())} />
          <Springy style={styles.playButton} onPress={playMix} accessibilityLabel={audible ? `Pause ${mixName}` : `Play ${mixName}`}>
            <Ionicons name={audible ? 'pause' : 'play'} size={24} color={colors.onAux} style={!audible && styles.nudge} />
          </Springy>
          </View>
        </View>
        {shown.length > 0 && <Text testID="mix-stats" style={styles.stats}>{mixStats(shown)}</Text>}
        </>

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
        {mix.songs?.length === 0 && <NoSongs colors={colors} onAdd={() => openMenu('lists')} />}

        {/* song list; the heart on the right says whose song it is */}
        <View>
          <Swap of={listOf} busy={only !== listOf}>
          {shown.map((song, place) => (
            <Appear key={song.id} delay={Math.min(place, 8) * 40}>
              {songRow(song, '')}
            </Appear>
          ))}
          </Swap>
        </View>
        {songs.length > 0 && <Text style={styles.end}>{shown.length ? 'End of playlist' : `No songs from ${listOf ? orangeName : blueName} here yet`}</Text>}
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
      <Pressable testID="mini-bar" style={styles.mini} onPress={() => { setStartView('player'); setPlayerOpen(true); }}>
        <BlurView style={StyleSheet.absoluteFill} intensity={60} tint={isLight ? 'light' : 'dark'} />
        <View style={styles.miniClip}>
          <MiniSwipe onNext={mix.next} onPrevious={mix.previous}>
            <FadeIn key={mix.changing ? 'waiting' : playing.id} style={styles.miniSong}>
              {mix.changing ? (
                <EmptyCard colour={colors.line} />
              ) : (
                <>
                  <View style={styles.art}>{covers[playing.id] ? <Image source={{ uri: covers[playing.id] }} style={styles.coverImage} /> : <NoArt colour={colors.soft} />}</View>
                  <View style={styles.rowWords}>
                    <Text testID="mini-title" style={styles.songTitle} numberOfLines={1}>{playing.title}</Text>
                    <Text style={styles.upNextSmall} numberOfLines={1}>{playing.artist} · {playing.mine ? '🧡' : '🩵'}</Text>
                  </View>
                </>
              )}
            </FadeIn>
          </MiniSwipe>
        </View>
        {}
        <Springy style={styles.toggle} onPress={() => { setStartView('queue'); setPlayerOpen(true); }} accessibilityLabel="Open queue">
          <Ionicons name="list" size={24} color={colors.text} />
        </Springy>
        <Springy style={styles.toggle} onPress={mix.togglePause} accessibilityLabel={mix.isPlaying ? 'Pause' : 'Play'}>
          <Ionicons name={mix.isPlaying ? 'pause' : 'play'} size={24} color={colors.text} />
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
        {playerOpen && !!here && <CardHost colors={colors} />}
      </Modal>

      <Modal visible={searching} animationType="slide" transparent onRequestClose={() => setSearching(false)}>
        {mix.mixId && <Search server={server} mixId={mix.mixId} mixName={mixName} queueMixId={here?.mixId ?? mix.mixId} driving={!!here} colors={colors} onClose={() => setSearching(false)} onAdded={mix.reload} />}
        {searching && <CardHost colors={colors} />}
      </Modal>

      {/* floating button that stays put while the list scrolls; does nothing yet */}
      {!mix.noMixes && !join.live && (
      <Springy style={styles.aux} onPress={tapAux}>
        <BlurView style={StyleSheet.absoluteFill} intensity={40} tint={isLight ? 'dark' : 'light'} />
        {mix.drive && <View style={[styles.auxDot, { backgroundColor: orange(mix.drive.hostId) ? colors.me : colors.her }]} />}
        <Text style={styles.auxText}>{auxLabel}</Text>
      </Springy>
      )}
      {mix.noMixes && <MakeMix people={people} colors={colors} onPress={() => void nameMix()} />}
      {selecting && (
      <Animated.View testID="select-page" style={[StyleSheet.absoluteFill, styles.screen, { transform: [{ translateY: drop.interpolate({ inputRange: [0, 1], outputRange: [0, height] }) }] }]}>
      <ScrollView contentContainerStyle={[styles.content, styles.contentPicking]}>
        <View>
          <View style={styles.header}>
            <Springy style={styles.pickSide} onPress={() => stopPicking()} accessibilityRole="button">
              <Text style={styles.pickCancel}>Cancel</Text>
            </Springy>
            <Text style={styles.pickMix} numberOfLines={1}>{onlyName ? `${mixName} · ${onlyName}'s` : mixName}</Text>
            <Springy style={[styles.pickSide, styles.pickEnd]} onPress={selectAll} accessibilityRole="button">
              <Text style={styles.pickAll}>{allTicked ? 'None' : 'All'}</Text>
            </Springy>
          </View>
          <Text style={styles.pickCount}>{chosen.length} selected</Text>
        </View>
        {(landed ? shown : shown.slice(0, SCREENFUL)).map((song) => (
          <View key={song.id}>{songRow(song, '', true)}</View>
        ))}
        {!landed && shown.length > SCREENFUL ? (
          <ActivityIndicator style={styles.end} color={colors.soft} accessibilityLabel="Loading songs" />
        ) : (
          <Text style={styles.end}>{shown.length ? 'End of playlist' : `No songs from ${listOf ? orangeName : blueName} here yet`}</Text>
        )}
      </ScrollView>
      </Animated.View>
      )}
      <View testID="remove-place" pointerEvents="box-none" style={[styles.removePlace, { bottom: here ? 188 : 104 }]}>
        <Pop show={chosen.length > 0 && !leaving}>
          <Springy style={styles.removeChosen} disabled={!chosen.length} onPress={() => void askRemoveChosen()} accessibilityRole="button" accessibilityState={{ disabled: !chosen.length }} accessibilityLabel={`Remove ${lastChosen.current}`}>
            <Ionicons name="trash-outline" size={20} color={isLight ? RED : RED_ON_DARK} />
            <Text style={[styles.removeText, { color: isLight ? RED : RED_ON_DARK }]}>Remove {lastChosen.current}</Text>
          </Springy>
        </Pop>
      </View>
      {!mix.noMixes && join.live && !offering && <LiveBar key={mix.drive!.sessionId} name={herName} tint={hostColour} colors={colors} onJoin={join.join} />}
      {/* offered once per session, and not over something you are in the middle of */}
      {offering && (
        <UnlessCard>
          <JoinSheet name={herName} tint={hostColour} colors={colors} onJoin={join.join} onNotNow={join.notNow} />
        </UnlessCard>
      )}
      {/* the note spans the screen's width, so it must not take the touches meant for the songs under it */}
      <View testID="queued-note" pointerEvents="none" style={[styles.notePlace, !here && styles.noteLow]}>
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
        {editText !== null && <CardHost colors={colors} />}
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
            {question === 'take' && (
              <Springy style={styles.askNo} onPress={() => void endTheirs()}>
                <Text style={styles.soft}>End {herName}&apos;s session</Text>
              </Springy>
            )}
          </View>
      </Pop>
      {/* the fade between light and dark; touches pass straight through it */}
      <Animated.View testID="theme-veil" pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: veilColour, opacity: veil }]} />
      <Sidebar
        onSignOut={onSignOut}
        veil={{ colour: veilColour, opacity: veil }}
        visible={menuOpen}
        startPage={menuPage}
        importing={{ server, mixId: mix.mixId, mixName, isTomi, orangeName, blueName, library, run: importing }}
        onClose={() => setMenuOpen(false)}
        myName={myName}
        herName={herName}
        onRename={(who) => void askForName(who)}
        myPhoto={myPhoto}
        onPhoto={() => pickPhoto('myPhoto', setMyPhoto)}
        herPhoto={herPhoto}
        onHerPhoto={() => pickPhoto('herPhoto', setHerPhoto)}
        mode={mode}
        onMode={setMode}
        colors={colors}
      />
      <StatusBar style={isLight ? 'dark' : 'light'} />
      <CardHost colors={colors} />
    </View>
    </GestureHandlerRootView>
  );
}

const isDark = (colors: typeof dark) => colors.background === dark.background; // dark needs a stronger shadow to show

const makeStyles = (colors: typeof dark) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.background },
    content: { paddingTop: 64, paddingHorizontal: 20, paddingBottom: 208 }, // room for the clock and the button
    contentPicking: { paddingBottom: 264 }, // and for Remove above them
    header: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    pickSide: { width: 64, height: 44, justifyContent: 'center' },
    pickEnd: { alignItems: 'flex-end' },
    pickCancel: { color: colors.soft, fontSize: 16 },
    pickAll: { color: colors.text, fontSize: 16, fontWeight: '600' },
    pickMix: { flex: 1, textAlign: 'center', color: colors.text, fontSize: 16, fontWeight: '600' },
    pickCount: { color: colors.text, fontSize: 32, fontWeight: '800', letterSpacing: -0.5, marginTop: 20, marginBottom: 16 },
    removePlace: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
    removeChosen: { height: 56, paddingHorizontal: 24, borderRadius: 28, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.card, flexDirection: 'row', alignItems: 'center', gap: 8, ...FLOATING },
    removeText: { fontSize: 16, fontWeight: '600' },
    headerSide: { flex: 1 },
    title: { color: colors.text, fontSize: 40, fontWeight: '800', letterSpacing: -1 },
    toggle: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
    avatar: { overflow: 'hidden', width: 44, height: 44, borderRadius: 22, backgroundColor: colors.card, alignItems: 'center', justifyContent: 'center' },
    avatarLetter: { color: colors.text, fontSize: 17, fontWeight: '600' },
    body: { color: colors.text, fontSize: 15 },
    soft: { color: colors.soft, fontSize: 14, marginTop: 4 },
    coverShadow: { marginTop: 24, borderRadius: RADIUS.large, backgroundColor: colors.card, shadowColor: '#000', shadowOpacity: isDark(colors) ? 0.6 : 0.22, shadowRadius: 16, shadowOffset: { width: 0, height: 10 } },
    cover: { width: '100%', aspectRatio: 4 / 3, borderRadius: RADIUS.large, borderCurve: 'continuous', overflow: 'hidden', backgroundColor: colors.card, alignItems: 'center', justifyContent: 'center' },
    coverImage: { width: '100%', height: '100%' },
    titleRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 16 },
    mixName: { color: colors.text, fontSize: 24, fontWeight: '600', flexShrink: 1 },
    mixButton: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 44, flexShrink: 1 },
    faces: { flexDirection: 'row' },
    faceTap: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
    faceHalo: { width: 40, height: 40, borderRadius: 20, borderWidth: 2, borderColor: 'transparent', alignItems: 'center', justifyContent: 'center' },
    faceLetterOn: { color: INK },
    face: { width: 32, height: 32, borderRadius: 16, borderWidth: 2, overflow: 'hidden', backgroundColor: colors.card, alignItems: 'center', justifyContent: 'center' },
    faceLetter: { color: colors.text, fontSize: 13, fontWeight: '600' },
    add: { height: 44, borderRadius: 22, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: colors.card },
    addText: { color: colors.text, fontSize: 15, fontWeight: '600' },
    description: { color: colors.soft, fontSize: 15, marginTop: 8, padding: 0, minHeight: 24 },
    playRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 16, marginTop: 8, marginBottom: 8 },
    stats: { color: colors.soft, fontSize: 13, fontWeight: '600', marginBottom: 8 },
    nudge: { marginLeft: 3 },
    playSide: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    playButton: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.aux, alignItems: 'center', justifyContent: 'center' },
    end: { color: colors.soft, fontSize: 13, textAlign: 'center', paddingVertical: 16 },
    art: { width: 48, height: 48, borderRadius: RADIUS.small, overflow: 'hidden', backgroundColor: colors.card },
    rowWords: { flex: 1 },
    songTitle: { color: colors.text, fontSize: 16 },
    aux: { position: 'absolute', left: 20, right: 20, bottom: 40, height: CONTROL.main, borderRadius: RADIUS.large, overflow: 'hidden', backgroundColor: colors.aux, flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center' },
    auxDot: { width: 10, height: 10, borderRadius: 5 },
    notePlace: { position: 'absolute', left: 0, right: 0, bottom: 184, alignItems: 'center' },
    noteLow: { bottom: 112 }, // no mini player under it
    note: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 40, paddingHorizontal: 16, borderRadius: 20, backgroundColor: colors.card },
    askVeil: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: VEIL },
    askPlace: { position: 'absolute', left: 12, right: 12, bottom: 24 },
    ask: { padding: 24, borderRadius: RADIUS.sheet, backgroundColor: colors.card, gap: 12 },
    editVeil: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: VEIL },
    editBox: { marginTop: 140, marginHorizontal: 24, flexDirection: 'row', alignItems: 'flex-end', gap: 8, padding: 16, borderRadius: RADIUS.sheet, backgroundColor: colors.card }, // high up, clear of the keyboard
    editText: { flex: 1, color: colors.text, fontSize: 17, minHeight: 66, padding: 0 },
    editSave: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
    askTitle: { color: colors.text, fontSize: 20, fontWeight: '600' },
    askNo: { height: CONTROL.quiet, alignItems: 'center', justifyContent: 'center' },
    askYes: { height: CONTROL.main, borderRadius: RADIUS.large, backgroundColor: colors.aux, alignItems: 'center', justifyContent: 'center' },
    miniPlace: { position: 'absolute', left: 20, right: 20, bottom: 104 },
    mini: { height: 68, borderRadius: RADIUS.large, overflow: 'hidden', backgroundColor: colors.card + '99', paddingLeft: 12, paddingRight: 8, flexDirection: 'row', alignItems: 'center', gap: 12 },
    track: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 3, backgroundColor: colors.line },
    miniClip: { flex: 1, overflow: 'hidden' }, // a dragged song must not cover the buttons
    miniSong: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    upNextSmall: { color: colors.soft, fontSize: 14, marginTop: 4 },
    auxText: { color: colors.onAux, fontSize: 17, fontWeight: '600' },
  });
