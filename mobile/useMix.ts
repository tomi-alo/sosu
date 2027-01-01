// The app is a remote control: this keeps what the server says, and what you just tapped.
import * as Haptics from 'expo-haptics';
import { useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Linking } from 'react-native';
import { notice, problem } from './Cards';
import type { ApplePlayer } from './modules/apple-player';
import { type Drive, type Home, type Mix, type MixSong, type QueueRow, type Server, ServerError } from './server';
import { CODE, SERVICE } from './words';

export const DRIVE_POLL_MS = 3000;
const GIVE_UP_MS = 10000; // a read with no answer
const SONGS_GIVE_UP_MS = 30000; // the whole list, page by page
const SONGS_AGAIN_MS = 10000; // the other phone adds and removes songs too; a long list is too much to read every poll
const INTENT_MS = 12000; // the server's timer looks every 10s; after this, believe the server
const LOOKS_MS = [1500, 4000]; // when to ask for a fresh look after a tap
// from: the song on screen when you skipped. was: the one the server last named, if a tap had moved the screen on
type Skip = { id: number; from: string | null; was: string | null; back: boolean; sent: boolean; tapped: number; looked: string | null; until: number };
const CHANGING_MS = 8000; // no new song by then: show the old one plainly again
const CHANGING_LOOKS_MS = [300, 500, 700, 1000, 1500, 1500, 2000]; // the gaps between asks, easing off, for as long as we wait
const BACK_AGAIN_MS = 1000; // Spotify can be slow to say you skipped
const WAKE_MS = 120000; // how long coming back from Spotify still starts the music
const WAKE_TRIES = 3;
const WAKING_MS = 60000; // three slow tries fit. Longer, and the phone froze sosu half way: too late to start music
const FILLED_MS = 30000; // this long with nothing new and the import is taken to be over
const TAP_GIVE_UP_MS = 40000; // the server can spend over 30s retrying Spotify
const STATE_GIVE_UP_MS = 1000; // the player on this phone needs no signal, so it is not given long

type Intent =
  | { kind: 'paused' | 'playing'; until: number }
  | { kind: 'skip'; from: string | null; until: number }
  | { kind: 'track'; trackId: string; until: number };

const agrees = (intent: Intent, drive: Drive) =>
  intent.kind === 'paused' ? !drive.isPlaying
  : intent.kind === 'playing' ? drive.isPlaying
  : intent.kind === 'skip' ? drive.trackId !== intent.from
  : intent.kind === 'track' && drive.trackId === intent.trackId;

export const within = <T,>(work: Promise<T>, ms = GIVE_UP_MS) =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new ServerError(CODE.offline, "Couldn't reach sosu. Try again.")), ms);
    work.then(resolve, reject).finally(() => clearTimeout(timer));
  });

const say = (error: unknown) => {
  Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
  problem(error);
};
const warn = (words: string) => notice(words, { bad: true });

// a list read again keeps the songs that have not changed, so their rows are not drawn again
function keep(old: MixSong[] | null, list: MixSong[]) {
  if (!old) return list;
  const had = new Map(old.map((song) => [song.id, song]));
  const next = list.map((song) => {
    const was = had.get(song.id);
    return was && (Object.keys(song) as (keyof MixSong)[]).every((key) => was[key] === song[key]) ? was : song;
  });
  return next.length === old.length && next.every((song, i) => song === old[i]) ? old : next;
}
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

export function useMix(server: Server, player: ApplePlayer | null = null) {
  const [home, setHome] = useState<Home | null>(null);
  const [songs, setSongs] = useState<MixSong[] | null>(null); // null = not loaded yet, which is not "empty"
  const [failed, setFailed] = useState<string | null>(null);
  const [removing, setRemoving] = useState<ReadonlySet<string>>(new Set()); // gone from the screen before the server says so
  const [mixes, setMixes] = useState<Mix[] | null>(null); // null = not loaded yet, which is not "none"
  const mixesRef = useRef<Mix[] | null>(null);
  const [viewing, setViewing] = useState<string | null>(null); // the Mix you chose; gone or null = the first one
  const viewingRef = useRef(viewing);
  viewingRef.current = viewing;
  const [driveSongs, setDriveSongs] = useState<MixSong[]>([]); // when the drive plays a different Mix
  const [drive, setDrive] = useState<Drive | null>(null);
  const [queue, setQueue] = useState<QueueRow[]>([]);
  const [intent, setIntent] = useState<Intent | null>(null);
  // the session this phone was playing when sosu was opened, until she says what to do with it
  const [reopened, setReopened] = useState<{ sessionId: string; silent: boolean } | null>(null);
  const opened = useRef(false); // the first look has been had, or a session was started from here
  const [starting, setStarting] = useState(false);
  const [shuffleChoice, setShuffleChoice] = useState<boolean | null>(null); // your tap, until the server says it
  const shuffleNext = useRef(true); // what the next session starts with
  const [offline, setOffline] = useState(false);
  // the song you skipped away from, until a look shows where Spotify went
  const [skipped, setSkipped] = useState<Skip | null>(null);
  const skips = useRef(0); // so a late answer only touches its own skip
  const heading = useRef<1 | -1>(1); // which way the next change of song should slide
  const unsent = useRef<() => void>(() => {});
  const [, setSecond] = useState(0);

  const version = useRef(0); // anything read before your latest tap is out of date
  const saving = useRef(0); // queue changes the server has not answered yet
  const saved = useRef(Promise.resolve()); // and they go one at a time, so they arrive in the order you made them
  const mixesVersion = useRef(0);
  const mixesApplied = useRef(0); // the newest read on screen; an answer only has to be newer than that
  const songsVersion = useRef(0);
  // an import elsewhere fills an empty Mix a few songs at a time, so it is read until it stops growing
  const filling = useRef(false);
  if (songs?.length === 0) filling.current = true;
  const songsRef = useRef(songs);
  songsRef.current = songs;
  const songsReadAt = useRef(0);
  const grewAt = useRef(0);
  const reading = useRef(false); // one at a time, so an older, shorter list never lands last
  const homeRef = useRef(home);
  homeRef.current = home;
  const driveRef = useRef(drive);
  driveRef.current = drive;
  const intentRef = useRef(intent);
  intentRef.current = intent;
  const alive = useRef(true);

  const want = (next: Intent | null) => {
    intentRef.current = next;
    setIntent(next);
  };

  async function refresh(songOnly = false) {
    const at = homeRef.current;
    if (!at) return;
    if (!songOnly) readMixes().catch(() => {});
    // every poll while an import is filling the Mix, and now and then for what the other phone changes
    if (!songOnly && (filling.current || Date.now() - songsReadAt.current >= SONGS_AGAIN_MS)) readAgain();
    const mine = ++version.current;
    try {
      const nextDrive = await within(server.drive(current() ?? ''));
      const nextQueue = nextDrive ? await within(server.queue(nextDrive.sessionId)) : [];
      let found: typeof reopened = null;
      if (!opened.current && player && nextDrive?.service === SERVICE.apple && at.me.service === SERVICE.apple && nextDrive.hostId === at.me.id) {
        const sounding = await within(player.state(), STATE_GIVE_UP_MS).then((state) => state.playing, () => false);
        found = { sessionId: nextDrive.sessionId, silent: nextDrive.isPlaying && !sounding };
      }
      // Spotify plays on without sosu, so there is nothing to hold back while he answers
      if (!opened.current && nextDrive?.service === SERVICE.spotify && at.me.service === SERVICE.spotify && nextDrive.hostId === at.me.id) {
        found = { sessionId: nextDrive.sessionId, silent: false };
      }
      if (mine !== version.current || !alive.current) return;
      if (found && !opened.current) setReopened(found);
      // once that session is gone or on the other phone, the question is never worth asking again
      else setReopened((was) => (was && nextDrive?.sessionId === was.sessionId && nextDrive.hostId === at.me.id ? was : null));
      opened.current = true;
      driveRef.current = nextDrive;
      setDrive(nextDrive);
      if (!saving.current) setQueue(nextQueue); // until then the server still has the old order
      setOffline(false);
      const pending = intentRef.current;
      if (pending && (!nextDrive || agrees(pending, nextDrive) || Date.now() > pending.until)) want(null);
    } catch {
      if (mine === version.current && alive.current) setOffline(true); // keep what we had
    }
  }

  async function readAgain() {
    const id = current();
    const mine = songsVersion.current;
    if (!id || reading.current || !songsRef.current) return; // the first read is load's
    reading.current = true;
    songsReadAt.current = Date.now();
    const list = await within(server.songs(id), SONGS_GIVE_UP_MS).catch(() => null);
    reading.current = false;
    const had = songsRef.current;
    if (!list || !had || mine !== songsVersion.current || !alive.current) return;
    if (list.length !== had.length) grewAt.current = Date.now();
    else if (Date.now() - grewAt.current > FILLED_MS) filling.current = false;
    setSongs(keep(had, list));
  }

  // names, descriptions and photos: asked for again and again, so the other phone's changes turn up
  async function readMixes(reload = true) {
    const mine = ++mixesVersion.current;
    const all = await within(server.mixes());
    // not "newest asked": on a slow connection a newer read is always on its way, and nothing would ever show
    if (mine <= mixesApplied.current || !alive.current) return;
    mixesApplied.current = mine;
    const before = current();
    mixesRef.current = all;
    setMixes(all);
    // the Mix on screen went, or the first one arrived
    if (reload && current() !== before) {
      setSongs(null);
      load();
    }
  }

  // the Mix on screen, worked out from the list so it can never be one that is gone
  function current() {
    const all = mixesRef.current;
    return (all?.find((m) => m.id === viewingRef.current) ?? all?.[0])?.id;
  }

  // hands back the songs it read, when it read them
  async function load() {
    const mine = ++songsVersion.current;
    filling.current = false;
    try {
      const at = homeRef.current ?? (await within(server.home()));
      if (!homeRef.current) {
        homeRef.current = at;
        setHome(at);
      }
      if (!mixesRef.current) await readMixes(false);
      if (!mixesRef.current) return; // a newer read got there first, and it loads the songs itself
      const check = refresh(); // the drive matters most, so it does not wait for the songs
      const id = current();
      const list = id ? await within(server.songs(id), SONGS_GIVE_UP_MS) : [];
      if (mine === songsVersion.current && alive.current) {
        songsReadAt.current = Date.now();
        setSongs((had) => keep(had, list));
        setFailed(null);
      }
      await check;
      return list;
    } catch (error) {
      if (mine === songsVersion.current && alive.current) setFailed((error as Error).message);
    }
  }

  function openMix(id: string) {
    const same = id === current();
    viewingRef.current = id;
    setViewing(id);
    if (same) return;
    setSongs(null);
    load();
  }

  const viewed = (mixes?.find((m) => m.id === viewing) ?? mixes?.[0])?.id;
  useEffect(() => {
    if (!drive || drive.mixId === viewed) return setDriveSongs([]);
    server.songs(drive.mixId).then((list) => alive.current && setDriveSongs(list), () => {});
  }, [drive?.mixId, viewed]);

  // what to start when you come back from Spotify. It is given the session as it was when you left
  const wake = useRef<{ until: number; left: boolean; again: (was: Drive | null) => void } | null>(null);
  const trips = useRef<{ count: number; out: boolean; was: Drive | null }>({ count: 0, out: false, was: null }); // times you left sosu
  const waking = useRef<Promise<void> | null>(null); // until such a start is answered or given up
  function startWaking() {
    let done = () => {};
    waking.current = new Promise<void>((resolve) => (done = resolve));
    return () => {
      waking.current = null;
      done();
    };
  }
  // one poll at a time, and none while the app is away
  useEffect(() => {
    alive.current = true;
    let timer: ReturnType<typeof setTimeout>;
    let running = true;
    let turn = 0;
    const poll = (mine: number) => {
      timer = setTimeout(async () => {
        await (homeRef.current ? refresh() : load());
        if (running && mine === turn) poll(mine);
      }, DRIVE_POLL_MS);
    };
    load();
    poll(0);
    const watch = AppState.addEventListener('change', (state) => {
      if (state === 'background') {
        if (wake.current) wake.current.left = true;
        trips.current.count++;
        trips.current.out = true;
        turn++;
        clearTimeout(timer);
        running = false;
      } else if (state === 'active' && !running) {
        running = true;
        const mine = ++turn;
        const was = driveRef.current;
        trips.current.out = false;
        trips.current.was = was;
        load();
        poll(mine);
        const waiting = wake.current;
        if (waiting?.left) {
          wake.current = null;
          if (Date.now() < waiting.until) waiting.again(was);
        }
      }
    });
    return () => {
      running = false;
      alive.current = false;
      turn++;
      clearTimeout(timer);
      watch.remove();
    };
  }, []);

  // the bar moves between looks, starting from what Spotify last reported
  const anchor = useRef({ key: '', ms: 0, at: 0, running: false });
  const trackId = intent?.kind === 'track' ? intent.trackId : (drive?.trackId ?? null);
  const asking = !!reopened && drive?.sessionId === reopened.sessionId && drive.hostId === home?.me.id;
  const onHold = asking && reopened!.silent; // nothing was playing, so nothing starts until she answers
  const isPlaying = !!drive && !onHold && (intent?.kind === 'paused' ? false : intent?.kind === 'playing' || intent?.kind === 'track' ? true : drive.isPlaying);
  const elapsed = () => anchor.current.ms + (anchor.current.running ? Date.now() - anchor.current.at : 0);
  const newSong = intent?.kind === 'track';
  // where you just dragged to, until a look has had time to agree
  const sought = useRef<{ trackId: string; ms: number; at: number; until: number } | null>(null);
  const held = sought.current?.trackId === trackId && Date.now() < sought.current.until ? sought.current : null;
  const key = `${trackId}|${newSong ? 'tapped' : held ? `sought${held.at}` : drive?.isPlaying ? drive.lookedAt : 'still'}`;
  if (held && key !== anchor.current.key) {
    anchor.current = { key, ms: held.ms, at: held.at, running: isPlaying };
  } else if (key !== anchor.current.key) {
    const sameSong = anchor.current.key.startsWith(`${trackId}|`);
    // a paused look reports no progress, so the bar stays where it got to
    const ms = newSong ? 0 : drive?.isPlaying ? drive.progressMs : sameSong ? elapsed() : (drive?.progressMs ?? 0);
    anchor.current = { key, ms, at: Date.now(), running: isPlaying };
  } else if (anchor.current.running !== isPlaying) {
    anchor.current = { key, ms: elapsed(), at: Date.now(), running: isPlaying };
  }
  useEffect(() => {
    if (!isPlaying) return;
    const timer = setInterval(() => setSecond((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, [isPlaying]);

  useEffect(() => {
    if (!skipped) return;
    const timer = setTimeout(() => setSkipped(null), skipped.until - Date.now());
    return () => clearTimeout(timer);
  }, [skipped]);

  // while we wait, look often, so the new song shows as soon as it is known
  // "previous" may only restart the song, so a fresh look showing it barely begun counts as arrived too
  const restarted = !!skipped?.back && drive?.lookedAt !== skipped.looked && (drive?.progressMs ?? 0) <= Date.now() - skipped.tapped + 1000;
  const changing = !!skipped && (trackId === skipped.from || trackId === skipped.was) && Date.now() < skipped.until && !restarted;
  // once it has slid, later changes go forwards again
  useEffect(() => {
    if (!changing) heading.current = 1;
  }, [changing, trackId]);
  useEffect(() => {
    if (!changing || !skipped?.sent) return;
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    const look = (turn: number) => {
      timer = setTimeout(async () => {
        await server.tick().catch(() => {});
        if (stopped) return;
        await refresh(true); // a skip cannot change the list of Mixes
        if (!stopped && turn + 1 < CHANGING_LOOKS_MS.length) look(turn + 1); // one at a time, so a slow signal never piles them up
      }, CHANGING_LOOKS_MS[turn]);
    };
    look(0);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [changing && skipped?.sent]);

  // ---- looking sooner: when the bar fills up, and when you come back to sosu ----
  const peeking = useRef<Promise<void> | null>(null); // one at a time: whoever asks meanwhile waits for the same one
  const peek = () =>
    (peeking.current ??= (async () => {
      // her phone tells the server itself, so then there is no Spotify to look at
      const spotify = driveRef.current?.service === SERVICE.spotify;
      // a look can hand Spotify a queued song just as that start empties Spotify's queue
      if (waking.current) await waking.current;
      if (spotify) await within(server.tick()).catch(() => {});
      if (alive.current) await refresh(true);
    })().finally(() => (peeking.current = null)));

  const [away, setAway] = useState(false);
  const length = useMemo(() => {
    const isIt = (song: { trackId: string }) => song.trackId === trackId;
    return ((songs?.find(isIt) ?? driveSongs.find(isIt) ?? queue.find(isIt))?.seconds ?? 0) * 1000;
  }, [trackId, songs, driveSongs, queue]);
  // One round of looks each time a song is played, or a wrong length would have us asking for ever.
  // The clock back in the first half is the same song starting again.
  const round = useRef({ trackId, sought: sought.current, id: 0, begun: false, turn: 0 });
  const last = round.current;
  if (last.trackId !== trackId || last.sought !== sought.current || (last.begun && elapsed() < length / 2)) {
    round.current = { trackId, sought: sought.current, id: last.id + 1, begun: false, turn: 0 };
  }
  const [full, setFull] = useState(-1); // the round whose bar has filled up
  const playingOn = isPlaying && !changing && !away;
  useEffect(() => {
    const mine = round.current;
    if (!playingOn || !length || mine.begun) return;
    const timer = setTimeout(() => {
      mine.begun = true;
      setFull(mine.id);
    }, length - elapsed());
    return () => clearTimeout(timer);
  }, [playingOn, length, round.current.id, anchor.current.key]);
  const ended = playingOn && full === round.current.id;
  useEffect(() => {
    if (!ended) return;
    const mine = round.current;
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    const look = () => {
      if (mine.turn >= CHANGING_LOOKS_MS.length) return;
      timer = setTimeout(async () => {
        mine.turn++;
        await peek();
        if (!stopped) look();
      }, CHANGING_LOOKS_MS[mine.turn]);
    };
    look();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [ended, full]);

  useEffect(() => {
    let left = false; // Control Center over sosu counts too, and never says 'background'
    let visit = 0;
    let again: ReturnType<typeof setTimeout>;
    const watch = AppState.addEventListener('change', async (state) => {
      if (state === 'background') setAway(true);
      if (state !== 'active') {
        left = true;
        visit++;
        clearTimeout(again);
        return;
      }
      setAway(false);
      if (!left) return;
      left = false;
      const before = driveRef.current;
      if (!before) return;
      const mine = ++visit;
      await peek();
      if (mine !== visit || !alive.current) return;
      again = setTimeout(() => driveRef.current?.trackId === before.trackId && void peek(), BACK_AGAIN_MS);
    });
    return () => {
      visit++;
      clearTimeout(again);
      watch.remove();
    };
  }, []);

  function lookSoon() {
    for (const ms of LOOKS_MS) {
      setTimeout(async () => {
        if (!alive.current) return;
        await server.tick().catch(() => {});
        await refresh();
      }, ms);
    }
  }

  // taps go to the Mix that is playing; with nothing on, to the one on screen
  const mixNow = () => driveRef.current?.mixId ?? current() ?? '';

  async function openSpotify() {
    try {
      await Linking.openURL('spotify:');
      return true;
    } catch {
      return false;
    }
  }

  // "I'm on aux", then the song you tapped, if you tapped one. takeOver moves a running session here.
  async function start(songId?: string, woken = false, takeOver = false) {
    const at = homeRef.current;
    if (!at) return;
    wake.current = null; // the newest tap wins
    const trip = trips.current.count;
    const until = Date.now() + WAKE_MS;
    let done = woken ? startWaking() : null;
    setStarting(true);
    opened.current = true; // a session she has just started is not one to ask about
    version.current++;
    try {
      // asked first: a refusal after the server has moved the session would end it for both of us
      if (player && at.me.service === SERVICE.apple && !(await player.authorize())) {
        return warn('sosu needs your permission and an Apple Music subscription to play.');
      }
      let started = false; // the server can begin on the tapped song itself
      for (let attempt = 1; ; attempt++) {
        try {
          const reply = await server.onAux(mixNow(), shuffleNext.current, takeOver, songId);
          started = !!reply?.started_song;
          if (reply?.warning) warn(reply.warning);
          break;
        } catch (error) {
          const noDevice = (error as ServerError).code === CODE.noDevice;
          if (noDevice && woken && attempt < WAKE_TRIES) {
            await wait(2000); // Spotify takes a moment to show up after opening
            continue;
          }
          if (noDevice && woken) throw new ServerError(CODE.noDevice, "Press play in Spotify, then come back and tap I'm on aux.");
          if (noDevice) {
            const left = trips.current.count !== trip; // before the answer came
            if (left && !trips.current.out && Date.now() < until) { // and back already
              woken = true;
              done = startWaking();
              continue;
            }
            wake.current = { until, left, again: () => void start(songId, true, takeOver) };
            if (left || (await openSpotify())) return;
            wake.current = null;
          }
          throw error;
        }
      }
      if (songId && !started) await server.player(mixNow(), 'play', { song_id: songId });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      lookSoon();
    } catch (error) {
      say(error);
    } finally {
      setStarting(false);
      await refresh();
      done?.();
    }
  }

  // this phone is the one playing Apple Music: its own buttons need no signal
  const playsHere = () => (player && driveRef.current?.service === SERVICE.apple && driveRef.current.hostId === homeRef.current?.me.id ? player : null);

  // Nothing has happened while you were in Spotify: the session is still this phone's, and no music has played since
  async function untouched(was: Drive) {
    const now = await within(server.drive(current() ?? ''));
    return now?.sessionId === was.sessionId && now.hostId === homeRef.current?.me.id && now.trackId === was.trackId && now.progressMs === was.progressMs;
  }

  // Controls go one at a time, so an older tap cannot land after a newer one. Only the newest waits.
  const sending = useRef(false);
  const waiting = useRef<(() => Promise<void>) | null>(null);
  async function control(next: Intent | null, action: 'pause' | 'resume' | 'next' | 'previous' | 'play' | 'seek', what?: { song_id: string } | { position_ms: number; track_id: string }, was?: Drive) {
    const at = homeRef.current;
    if (!at) return;
    wake.current = null; // the newest tap wins
    if (asking) setReopened(null); // closing the card is no answer, but using the player is
    if (onHold) {
      if (action !== 'play' && action !== 'seek') return; // letting go of the hold starts the music
    }
    version.current++;
    if (action === 'next' || action === 'previous' || action === 'play') sought.current = null; // that was for the song being left
    if (!was) want(next); // coming back shows nothing until it is sure to ask
    const back = action === 'previous';
    const skip: Skip | null = action !== 'next' && !back ? null
      : { id: ++skips.current, from: trackId, was: driveRef.current?.trackId ?? null, back, sent: false, tapped: Date.now(), looked: driveRef.current?.lookedAt ?? null, until: Date.now() + CHANGING_MS };
    if (skip) setSkipped(skip);
    else if (action === 'play') {
      skips.current++; // a skip still on its way no longer gets to start the wait again
      setSkipped(null);
    }
    // kept apart from the wait, which can end in the same redraw that brings the new song
    if (skip || action === 'play') heading.current = back ? -1 : 1;
    const forget = () => skip && setSkipped((now) => (now?.id === skip.id ? null : now));
    // asking before the server has passed the skip on would only hear the old song. A slow answer finds the
    // wait already over, so it starts again, unless a newer tap has taken its place
    const watch = () => {
      if (skip && skip.id === skips.current) setSkipped({ ...skip, sent: true, until: Date.now() + CHANGING_MS });
    };
    const failed = (error: unknown) => {
      forget();
      if (next && intentRef.current === next) want(null); // a newer tap keeps its own
      say(error);
    };
    if (action !== 'play' && !was) Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const here = playsHere();
    if (here && action !== 'play' && action !== 'seek') { // those two need the server's say
      try {
        await here[action === 'resume' ? 'play' : action]();
      } catch (error) {
        return failed(error);
      }
      return skip ? watch() : lookSoon();
    }
    // back from Spotify: null = no longer wanted
    const wakeUp = async (left: Drive) => {
      const giveUp = Date.now() + WAKING_MS;
      const noSpotify = () => new ServerError(CODE.noDevice, 'Press play in Spotify, then come back.');
      for (let attempt = 1; ; attempt++) {
        let asked = false;
        try {
          const same = await untouched(left);
          if (waiting.current) return null;
          if (!same) {
            want(null);
            return null;
          }
          if (Date.now() > giveUp) throw noSpotify();
          if (next) next.until = Date.now() + INTENT_MS; // a slow try before this one has used it up
          if (intentRef.current !== next) want(next);
          asked = true;
          return await within(server.player(mixNow(), action, { ...(what as { song_id: string }), woken: true }), TAP_GIVE_UP_MS);
        } catch (error) {
          const noDevice = (error as ServerError).code === CODE.noDevice;
          // a lost answer may have played, so only a certain "no", or a look that failed before asking, is tried again
          if (asked && !noDevice) throw error;
          if (waiting.current) return null;
          if (attempt === WAKE_TRIES || Date.now() > giveUp) throw noDevice ? noSpotify() : error;
          await wait(2000); // Spotify takes a moment to show up after opening
          if (waiting.current) return null;
        }
      }
    };
    unsent.current(); // a tap still waiting its turn is replaced, so nothing will come of it
    const trip = trips.current.count;
    const until = Date.now() + WAKE_MS;
    const done = was ? startWaking() : null;
    unsent.current = () => {
      forget();
      done?.();
    };
    waiting.current = async () => {
      try {
        const reply = was ? await wakeUp(was) : await within(server.player(mixNow(), action, what), TAP_GIVE_UP_MS);
        if (reply === null) return;
        if (reply?.warning) warn(reply.warning); // the same words still on screen are not said again
        if (reply?.left_alone && intentRef.current === next) want(null); // his own music is on, not the song he tapped
        // the server has already written down where "previous" went, even if that is the same song again
        if (back) {
          await refresh(true);
          forget();
        } else if (skip) return void watch();
        lookSoon();
      } catch (error) {
        if (action === 'seek') sought.current = null; // it did not move, so show where it really is
        if ((error as ServerError).code === CODE.noDevice && at.me.service === SERVICE.spotify && !was) {
          const again = action === 'resume' || action === 'play';
          if (again && waiting.current) return; // a newer tap is about to ask for itself
          if (!again) await openSpotify();
          else {
            const left = trips.current.count !== trip; // before the answer came
            const startAgain = (at: Drive | null) => void (at && control(next && { ...next, until: Date.now() + INTENT_MS }, action, what, at));
            if (left && !trips.current.out && Date.now() < until) return startAgain(trips.current.was); // and back already
            wake.current = { until, left, again: startAgain };
            if (left || (await openSpotify())) return void (intentRef.current === next && want(null));
            wake.current = null;
          }
        }
        failed(error);
      } finally {
        done?.();
      }
    };
    if (sending.current) return;
    sending.current = true;
    while (waiting.current) {
      const send = waiting.current;
      waiting.current = null;
      unsent.current = () => {}; // on its way now
      await send();
    }
    sending.current = false;
    await refresh();
  }

  // a tap made with no session on has done its work once one starts: from then on the server says
  useEffect(() => {
    if (!drive) return;
    setShuffleChoice(null);
    shuffleNext.current = true; // turning it off was for this session only
  }, [drive?.sessionId]);

  // the songs go from the screen at once, and come back if the server would not take them
  async function remove(ids: string[], send: () => Promise<void>) {
    const gone = new Set(ids);
    const back = () => setRemoving((now) => new Set([...now].filter((id) => !gone.has(id))));
    songsVersion.current++; // a read already on its way still has them
    setRemoving((now) => new Set([...now, ...ids]));
    const from = current();
    let lost: unknown; // no answer: it may have worked all the same
    try {
      await within(send(), TAP_GIVE_UP_MS);
      setSongs((had) => had && had.filter((song) => !gone.has(song.id)));
      await refresh();
    } catch (error) {
      if ((error as ServerError).code === CODE.offline) lost = error;
      else {
        say(error);
        back();
      }
    }
    const list = await load(); // either way: a lost answer may still have removed them
    if (lost && !(list && current() === from && !list.some((song) => gone.has(song.id)))) say(lost);
    back();
  }

  // the same list until something changes, for whoever watches it
  const shownSongs = useMemo(() => (removing.size && songs ? songs.filter((song) => !removing.has(song.id)) : songs), [songs, removing]);

  const until = () => Date.now() + INTENT_MS;
  const shuffle = shuffleChoice ?? (drive ? drive.shuffle : shuffleNext.current);

  const shuffleTaps = useRef(0);
  const shuffleSent = useRef(Promise.resolve());
  async function toggleShuffle() {
    const at = homeRef.current;
    const on = !shuffle;
    if (!driveRef.current) shuffleNext.current = on;
    setShuffleChoice(on);
    if (!driveRef.current || !at) return;
    version.current++;
    // one at a time and only the newest, so a slow earlier tap cannot undo a later one
    const tap = ++shuffleTaps.current;
    shuffleSent.current = shuffleSent.current.then(async () => {
      if (tap !== shuffleTaps.current) return;
      try {
        await server.player(mixNow(), 'shuffle', { on });
      } catch (error) {
        say(error);
      }
      await refresh();
      if (tap === shuffleTaps.current) setShuffleChoice(null);
    });
  }

  return {
    home,
    songs: shownSongs,
    driveSongs,
    failed,
    mixes: mixes ?? [],
    noMixes: mixes?.length === 0,
    mixId: viewed,
    openMix,
    shown: mixes?.find((m) => m.id === viewed),
    async describe(mixId: string, text: string) {
      mixesApplied.current = ++mixesVersion.current; // a read already on its way has the old words
      setMixes((all) => all && all.map((m) => (m.id === mixId ? { ...m, description: text } : m)));
      try {
        await server.describeMix(mixId, text);
        return true;
      } catch (error) {
        say(error);
        return false;
      } finally {
        await readMixes().catch(() => {});
      }
    },
    async setPhoto(mixId: string, file: string) {
      try {
        const path = await server.setMixPhoto(mixId, file);
        await readMixes().catch(() => {});
        return path;
      } catch (error) {
        say(error);
        return null;
      }
    },
    photoLink: (path: string) => server.photoLink(path),
    async deleteMix(mixId: string) {
      try {
        await server.deleteMix(mixId);
      } catch (error) {
        say(error);
      }
      await readMixes().catch(() => {});
    },
    // false = no Mix was made, so the name is worth asking for again
    async createMix(name: string, then?: (mixId: string) => void) {
      let id: string;
      try {
        id = await server.createMix(name);
      } catch (error) {
        say(error);
        return false;
      }
      try {
        await readMixes();
        then ? then(id) : openMix(id);
      } catch (error) {
        say(error);
      }
      return true;
    },
    removeSong: (song: MixSong) => remove([song.id], () => server.removeSong(song.id)),
    removeSongs: (ids: string[]) => remove(ids, () => server.removeSongs(ids)),
    async addToMix(song: MixSong, mixId: string, mixName: string) {
      try {
        const added = await server.addToMix(song.id, mixId);
        notice(added ? `Added to ${mixName}` : `Already in ${mixName}`);
      } catch (error) {
        say(error);
      }
    },
    takeOver: () => start(undefined, false, true),
    stillOn: asking ? reopened!.sessionId : null,
    onHold,
    keepPlaying() {
      setReopened(null);
      // on hold, hers starts once that is let go. Anything else that is paused has to be told
      if (!(onHold && home?.me.service === SERVICE.apple) && drive && !drive.isPlaying) void control({ kind: 'playing', until: until() }, 'resume');
    },
    drive,
    queue,
    offline,
    starting,
    trackId,
    isPlaying,
    skipping: intent?.kind === 'skip',
    changing,
    way: heading.current,
    seconds: Math.floor(elapsed() / 1000),
    reload: load,
    start,
    shuffle,
    toggleShuffle,
    // the server decides what "previous" means: the song again, or the one before
    previous: () => control(null, 'previous'),
    togglePause: () => control({ kind: isPlaying ? 'paused' : 'playing', until: until() }, isPlaying ? 'pause' : 'resume'),
    next() {
      // the first tap is still on its way. This phone's own player needs no waiting, and no look is waited for for ever
      if (!playsHere() && intentRef.current?.kind === 'skip' && Date.now() < intentRef.current.until) return;
      control({ kind: 'skip', from: driveRef.current?.trackId ?? null, until: until() }, 'next');
    },
    seek(seconds: number) {
      if (!trackId) return;
      const ms = seconds * 1000;
      sought.current = { trackId, ms, at: Date.now(), until: Date.now() + INTENT_MS };
      setSecond((n) => n + 1);
      return control(intentRef.current, 'seek', { position_ms: ms, track_id: trackId });
    },
    play: (song: MixSong) => control({ kind: 'track', trackId: song.trackId, until: until() }, 'play', { song_id: song.id }),
    async end() {
      const at = homeRef.current;
      if (!at) return;
      setReopened(null); // ending answers it
      version.current++;
      const apple = driveRef.current?.service === SERVICE.apple;
      await playsHere()?.pause().catch(() => {});
      try {
        const on = driveRef.current?.sessionId;
        const reply = await server.player(mixNow(), 'end', on ? { session_id: on } : undefined);
        driveRef.current = null;
        setDrive(null);
        setQueue([]);
        want(null);
        if (reply.paused === false) warn(`Session ended, but ${apple ? 'the other phone' : 'Spotify'} may still be playing`);
      } catch (error) {
        say(error);
        await refresh();
        return false;
      }
      await refresh();
      return true;
    },
    async queueAdd(song: MixSong) {
      const at = homeRef.current;
      if (!at) return false;
      version.current++;
      let added = false;
      try {
        await within(server.queueAdd(mixNow(), song.id));
        added = true;
      } catch (error) {
        // with no answer it may be there already, so don't invite a second try
        say((error as ServerError).code === CODE.offline ? new Error('It may have been added. Check the queue') : error);
      }
      // hand it to Spotify now rather than waiting for the timer, without making you wait for it too
      if (added) server.tick().catch(() => {}).then(() => refresh());
      else refresh();
      return added;
    },
    // shown at once, then the server's order replaces it
    async queueChange(next: QueueRow[], change: () => Promise<void>) {
      version.current++;
      setQueue(next);
      saving.current++;
      const sent = saved.current.then(() => within(change())).catch(say);
      saved.current = sent;
      await sent;
      saving.current--;
      await refresh();
    },
  };
}
