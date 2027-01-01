// On the Apple Music phone while it is on aux: play the music here, tell the server what is playing, and
// carry out the other phone's taps. The server holds the queue; this keeps the player matching it.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useRef } from 'react';
import { notice as tell } from './Cards';
import type { Wanted } from './modules/apple-player';
import type { Remembering } from './remembering';
import type { Drive, Home, HostCommand, MixSong, QueueRow, Server } from './server';
import { within } from './useMix';
import { SERVICE } from './words';

export const HOST_LOOP_MS = 1000;
const SONGS_AGAIN_MS = 30000; // songs added to the Mix during the drive
const AHEAD = 50; // loaded into the player, so music carries on if this app is asleep
const SKIPPED = 3; // the most songs taken to have passed between two looks
const FITS_MS = 5000; // listed lengths can be a little off. Any wider and a pause could pass for songs played
const START_MS = 30000; // a lookup that never answers must not leave her in silence
const TRIES = 6; // songs in a row Apple Music may lack before giving up
const FAILURES = 3; // the first ones can be a weak signal
const FIRST_FEW = 5; // lined up at once, before anything that needs a signal
const PLACE = 'mixPlace'; // where the Mix had got to, kept for when sosu is closed and opened again
const PLACE_MS = 500; // storage that does not answer must not keep the music waiting

type Place = { sessionId: string; mixId: string; anchor: string };
type Now = { home: Home | null; drive: Drive | null; queue: QueueRow[]; held?: boolean; keep?: () => void };

const shuffled = <T,>(list: T[]) => {
  const mixed = [...list];
  for (let i = mixed.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [mixed[i], mixed[j]] = [mixed[j], mixed[i]];
  }
  return mixed;
};
const wanted = (song: MixSong | QueueRow): Wanted => ({ trackId: song.trackId, isrc: song.isrc, title: song.title, artist: song.artist });

export function useAppleHost(server: Server, player: Remembering | null, now: Now) {
  const latest = useRef(now);
  latest.current = now;
  const hosting = !!player && !!now.drive && now.drive.service === SERVICE.apple && now.home?.me.service === SERVICE.apple && now.drive.hostId === now.home.me.id;
  const runs = useRef(0); // the newest hosting loop: the player is shared, so only it may silence it
  const lastSession = useRef<string | null>(null);
  const key = hosting ? `${now.drive!.sessionId}:${now.drive!.epoch}` : null;

  useEffect(() => {
    if (!key || !player) return;
    const { sessionId, epoch } = latest.current.drive!;
    let running = true;
    const mine = ++runs.current;
    if (lastSession.current && lastSession.current !== sessionId) player.forget();
    lastSession.current = sessionId;
    const quiet = () => (runs.current === mine ? player.pause() : Promise.resolve());
    let sounding = false; // the last song seen was playing, not paused
    let ranOut: string | null = null; // the song the player stopped after, until another is going
    let empty = 0; // looks in a row that found no song: one can be the gap between two
    let timer: ReturnType<typeof setTimeout>;
    let songs: MixSong[] = [];
    let order: MixSong[] = [];
    let loadedAt = 0;
    let mixId = '';
    let mixedUp = latest.current.drive!.shuffle;
    let ahead: Wanted[] = []; // what the player was last told comes next
    let lacking: string[] = []; // the ones of those Apple Music does not have, so the player skipped them
    let spot: { list: number; place: number; count: number } | null = null; // where in its list the player last was. Null: an older build, or not known
    let stale = false; // the player's list was changed from a song that had just ended, so it has to be sent again
    let anchor: string | null = null; // the last Mix song reached, which the Mix carries on from
    let kept: string | null = null; // the anchor as last saved
    const saved: Promise<Place | null> = AsyncStorage.getItem(PLACE).then((text) => text && JSON.parse(text)).catch(() => null);
    const played = new Set<string>(); // queue items this phone has started
    const seen = new Set<string>(); // queue items noticed so far
    const again = new Set<string>(); // ones asking for the song that was playing when they were added
    let at = 0; // how far into the song the last look was
    let lookedAt = 0; // and when that was
    let moves = 0; // taps that had moved the clock by then
    let backTo: string | null = null; // where a Previous since the look before went, so it need not be guessed
    let playing: string | null = null;
    const heard: string[] = []; // the songs behind this one, so going back to any of them is seen as going back
    // read here, not taken from the screen: the screen stops asking when the app is put away
    let drive: Drive | null = latest.current.drive;
    let queue: QueueRow[] = latest.current.queue;

    let unlined = 0;
    const failed = (words: string, error: unknown) => tell(`${words} ${error instanceof Error ? error.message : ''}`, { bad: true });

    // not awaited: the music never waits on storage
    function keep() {
      if (!running || !anchor || anchor === kept) return;
      kept = anchor;
      AsyncStorage.setItem(PLACE, JSON.stringify({ sessionId, mixId, anchor })).catch(() => {});
    }

    async function recall() {
      const place = await within(saved, PLACE_MS).catch(() => null);
      if (place?.sessionId === sessionId && place.mixId === mixId && songs.some((s) => s.trackId === place.anchor)) anchor ??= place.anchor;
    }

    async function read() {
      drive = await within(server.drive(drive?.mixId ?? mixId));
      if (drive?.sessionId === sessionId) queue = await within(server.queue(sessionId));
    }

    async function load(drive: Drive, again = false) {
      if (!again && drive.mixId === mixId && drive.shuffle === mixedUp && Date.now() - loadedAt < SONGS_AGAIN_MS) return;
      const reorder = drive.mixId !== mixId || drive.shuffle !== mixedUp;
      songs = await within(server.songs(drive.mixId), SONGS_AGAIN_MS);
      mixId = drive.mixId;
      mixedUp = drive.shuffle;
      loadedAt = Date.now();
      // the song the Mix was up to has been removed: carry on from the one before it, not from the start
      if (!reorder && anchor && !songs.some((s) => s.trackId === anchor)) {
        const before = order.slice(0, Math.max(0, order.findIndex((s) => s.trackId === anchor))).reverse();
        anchor = before.find((old) => songs.some((s) => s.id === old.id))?.trackId ?? null;
      }
      const added = songs.filter((song) => !order.some((old) => old.id === song.id));
      order = reorder ? (mixedUp ? shuffled(songs) : songs) : [...order.filter((old) => songs.some((s) => s.id === old.id)), ...added];
    }

    // the queue first, then on down the Mix from the last song of it that was reached
    function upcoming(current: string | null): Wanted[] {
      const waiting = queue.filter((item) => item.status === 'waiting' && !played.has(item.id) && (item.trackId !== current || again.has(item.id)));
      const at = order.findIndex((song) => song.trackId === anchor);
      const rest = [...order.slice(at + 1), ...order.slice(0, Math.max(at, 0))].filter(
        (song) => song.trackId !== current && !waiting.some((item) => item.trackId === song.trackId),
      );
      return [...waiting, ...rest].slice(0, AHEAD).map(wanted);
    }

    async function lineUp(next: Wanted[]) {
      const list = player!.lists();
      const cut = await within(player!.setUpcoming(next), START_MS);
      const place = player!.lists() === list ? (cut?.place ?? null) : null;
      if (place !== null && !stale && spot?.list === list && place > spot.place) {
        // a song ended meanwhile: the next look still has to count it, in the songs as they were.
        // Only once in a row, or a place that keeps disagreeing would stop the list from ever being sent
        spot.count = cut!.count;
        stale = true;
        return;
      }
      spot = place === null ? null : { list, place, count: cut!.count };
      lacking = cut?.missing ?? [];
      stale = false;
      ahead = next;
    }

    // anyFirst: with no such song, start the Mix. Never for a song someone asked for.
    async function jump(trackId: string | null, positionMs: number, anyFirst = false) {
      const item = queue.find((row) => row.trackId === trackId && row.status === 'waiting') ?? queue.find((row) => row.trackId === trackId);
      const next = order[(order.findIndex((s) => s.trackId === anchor) + 1) % order.length]; // the top, with nowhere reached yet
      const song = order.find((s) => s.trackId === trackId) ?? item ?? (anyFirst || !trackId ? next : undefined);
      if (!song || !running) return;
      // moved first, so that a stand-in for a missing song is the one after it
      if (item?.status !== 'waiting' && order.some((s) => s.trackId === song.trackId)) anchor = song.trackId;
      // One at a time: Apple looks each song up, so sound must not wait for the fifty behind it,
      // or be lost because one of them cannot be found. A few follow at once, and the next turn loads the rest.
      for (const [place, one] of [wanted(song), ...upcoming(song.trackId)].slice(0, TRIES).entries()) {
        const from = place === 0 && one.trackId === trackId ? positionMs : 0; // a stand-in starts at its beginning
        ahead = []; // the player is about to drop what it had, even if this fails
        const missing = await within(player!.start([one], from), START_MS);
        if (!running) return void (await quiet()); // the session ended while the song was loading
        const queued = queue.find((row) => row.trackId === one.trackId && row.status === 'waiting');
        if (queued) played.add(queued.id);
        else if (order.some((s) => s.trackId === one.trackId)) anchor = one.trackId;
        if (missing.includes(one.trackId)) continue;
        // a song someone chose is a step forward, even one heard before
        if (playing && playing !== one.trackId) heard.push(playing);
        playing = one.trackId;
        keep();
        await lineUp(upcoming(one.trackId).slice(0, FIRST_FEW)).catch(() => {}); // the next turn tries again
        return;
      }
      throw new Error('Apple Music has none of these songs.');
    }

    async function run(command: HostCommand) {
      if (command.action === 'pause') await player!.pause();
      if (command.action === 'resume') await player!.play();
      if (command.action === 'next' || command.action === 'previous') {
        const was = playing;
        await player![command.action]();
        const list = player!.lists();
        const state = await player!.state();
        const now = state.trackId;
        const steps = stepped(state, list);
        backTo = player!.wentBackTo();
        if (command.action === 'next') {
          // a new start: left near the end, the clock would count as one more repeat
          at = 0;
          lookedAt = Date.now();
          moves = player!.moves(); // or an older move would put the clock back where it was
        }
        // before the list is lined up again for the new song
        if (!byPlace(now, steps)) {
          // Next onto a queued copy of the same song: the track does not change, so nothing else would see it
          if (command.action === 'next' && now === was) reachedRepeat(now);
          notice(now);
        }
      }
      if (command.action === 'seek') {
        // the same songs from a new place, so nothing in the queue counts as played or skipped
        const state = await player!.state();
        const song = order.find((s) => s.trackId === state.trackId) ?? queue.find((row) => row.trackId === state.trackId);
        if (!song || state.trackId !== command.trackId) return;
        ahead = [];
        await within(player!.start([wanted(song)], command.positionMs!), START_MS);
        if (!running) return void (await quiet());
        if (!state.playing) await player!.pause();
      }
      if (command.action === 'play') {
        await read(); // the song may be in a Mix the drive has only just moved to
        if (drive) await load(drive, true);
        await jump(command.trackId, 0);
      }
    }

    const lengthOf = (trackId: string | null) => ((order.find((s) => s.trackId === trackId) ?? queue.find((row) => row.trackId === trackId))?.seconds ?? 0) * 1000;

    // How many songs on the player is since the last look, below 0 for back. Null: it cannot be told
    function stepped(state: Awaited<ReturnType<Remembering['state']>>, list: number) {
      if (!state.trackId) return null; // between two songs: the next look counts from where the last one was
      const was = spot;
      const known = typeof state.place === 'number' && typeof state.count === 'number' && player!.lists() === list;
      spot = known ? { list, place: state.place!, count: state.count! } : null;
      return was && spot && was.list === list && was.count === spot.count ? spot.place - was.place : null;
    }

    // The player's own word for what passed, when it fits the song that is on. False: the clock has to tell
    function byPlace(current: string | null, steps: number | null) {
      if (steps === null || !current) return false;
      if (steps > 0) {
        const reached = ahead.filter((song) => !lacking.includes(song.trackId))[steps - 1];
        if (reached?.trackId !== current) return false;
        notice(current, ahead.indexOf(reached));
        return true;
      }
      if (steps === 0) return current === playing;
      if (!heard.includes(current)) return false;
      if (current !== playing) wentBack(current);
      return true;
    }

    // what was seen in one look: by the place if it can be told, by the clock if not
    function see(current: string | null, progressMs: number, tapped: boolean, steps: number | null) {
      if (byPlace(current, steps)) {
        at = progressMs; // kept for a later look that has only the clock
        lookedAt = Date.now();
        return;
      }
      repeated(current, progressMs, tapped);
      notice(current);
    }

    function wentBack(current: string) {
      const left = playing;
      playing = current;
      heard.length = Math.max(heard.lastIndexOf(current), 0); // only what is behind it now
      // with the song left as the next of the Mix. One that came from the queue left no mark on the Mix
      const from = order.findIndex((song) => song.trackId === left);
      if (from >= 0 && anchor === left) anchor = order[(from - 1 + order.length) % order.length].trackId;
    }

    // The song that was playing, or one behind it, can be on because she went back or because the queue came
    // round to it while sosu slept. Only the time tells: it has to be what the songs in between take.
    // Unsure means she went back: a song that stays too long is better than one lost unheard.
    function cameRound(current: string | null, progressMs: number) {
      if (!current || (current !== playing && !heard.includes(current))) return -1;
      const passed = Date.now() - lookedAt;
      return ahead.findIndex((song, place) => {
        if (song.trackId !== current) return false;
        const lengths = [playing, ...ahead.slice(0, place).map((s) => s.trackId)].map(lengthOf);
        return lengths.every(Boolean) && Math.abs(lengths.reduce((a, b) => a + b) - at + progressMs - passed) <= FITS_MS;
      });
    }

    // Songs the player went past, even while this app was asleep. round: where in what comes next it was found
    function notice(current: string | null, round = -1) {
      if (current === playing && round < 0) return; // nothing new was reached; a queued repeat is for repeated() to see
      // Previous lands on a song that, with the Mix wrapped round, is also at the far end of what comes next.
      // Taken as moving forward, it would mark the whole queue played
      const back = current ? heard.lastIndexOf(current) : -1;
      const reach = ahead.findIndex((song) => song.trackId === current);
      // The song just before is going back. An older one is too, unless it is close ahead: then songs passed unseen
      const guessed = round < 0 && back >= 0 && reach !== 0 && (back === heard.length - 1 || reach < 0 || reach >= SKIPPED);
      if (current && (guessed || current === backTo)) return wentBack(current);
      const left = playing;
      playing = current;
      const at = round < 0 ? reach : round;
      // the ones that passed unseen too, or going back to one would look like moving on. A repeat counts once
      const behind = [left, ...ahead.slice(0, Math.max(at, 0)).map((song) => song.trackId)];
      behind.forEach((id, i) => id && id !== (behind[i + 1] ?? current) && heard.push(id));
      heard.splice(0, heard.length - AHEAD);
      if (at < 0) return;
      for (const passed of ahead.slice(0, at + 1)) {
        const item = queue.find((row) => row.trackId === passed.trackId && row.status === 'waiting' && !played.has(row.id));
        if (item) played.add(item.id);
        else if (order.some((song) => song.trackId === passed.trackId)) anchor = passed.trackId;
      }
      ahead = ahead.slice(at + 1);
    }

    // The queued copy of the playing song has begun: the track is the same, so only the clock going
    // from the end back to the start shows it. If a tap moved the clock, it is from where that put it.
    function repeated(current: string | null, progressMs: number, tapped: boolean) {
      if (tapped) at = player!.movedTo();
      const round = tapped ? -1 : cameRound(current, progressMs);
      const over = current === playing && at > lengthOf(current) - 10000 && progressMs < 10000;
      at = progressMs;
      lookedAt = Date.now();
      if (round >= 0) notice(current, round);
      else if (over) reachedRepeat(current);
    }

    function reachedRepeat(current: string | null) {
      if (ahead[0]?.trackId !== current) return;
      const item = queue.find((row) => row.trackId === current && row.status === 'waiting' && !played.has(row.id));
      if (item) played.add(item.id);
      ahead = ahead.slice(1);
    }

    async function look() {
      const before = player!.moves();
      const list = player!.lists();
      const state = await player!.state();
      const steps = stepped(state, list);
      const tapped = before !== moves || player!.moves() !== before;
      moves = before; // a tap during the look counts for the next one too
      backTo = tapped ? player!.wentBackTo() : null;
      return { state, tapped, steps };
    }

    async function turn() {
      await read();
      if (drive?.sessionId === sessionId) await load(drive);
      const { state, tapped, steps } = await look();
      const last = playing;
      for (const item of queue) {
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        if (item.trackId === state.trackId) again.add(item.id);
      }
      see(state.trackId, state.progressMs, tapped, steps);
      keep();
      if (state.trackId) {
        sounding = state.playing;
        ranOut = null;
        empty = 0;
      } else if (!state.playing) {
        if (last && sounding) ranOut = last;
        empty++;
      }
      const reply = await within(server.hostReport(sessionId, epoch, {
        playing: state.playing,
        trackId: state.trackId,
        progressMs: state.progressMs,
        played: [...played],
      }));
      if (!running) return;
      if (!reply.host) return void (await player!.pause());
      for (const command of reply.commands) await run(command);
      if (!running) return;
      // the player ran out, so there is nothing to line songs up behind
      if (ranOut) {
        if (empty < 2 || reply.commands.length) return;
        await jump(upcoming(ranOut)[0]?.trackId ?? null, 0, true); // throws if it fails, so the next turn tries again
        ranOut = null;
        return;
      }
      const after = await look();
      const now = after.state.trackId;
      // a song can end, or its queued repeat begin, while the report is on its way
      if (now) see(now, after.state.progressMs, after.tapped, after.steps);
      const next = upcoming(now);
      if (stale || next.map((s) => s.trackId).join() !== ahead.map((s) => s.trackId).join()) {
        try {
          await lineUp(next);
          unlined = 0;
        } catch (error) {
          if (++unlined === FAILURES) failed('Apple Music could not load the next songs.', error);
        }
      }
    }

    const sleep = () => new Promise((done) => (timer = setTimeout(done, HOST_LOOP_MS)));
    const loop = async () => {
      try {
        await turn();
      } catch {
        // no signal or a slow reply: the music carries on, and the next turn catches up
      }
      if (running) timer = setTimeout(loop, HOST_LOOP_MS);
    };

    (async () => {
      // only a refusal ends the session; anything else is worth another try
      for (;;) {
        try {
          if (await player.authorize()) break;
          if (!running) return;
          tell('sosu needs your permission and an Apple Music subscription to play.', { bad: true });
          await server.player(drive!.mixId, 'end', { session_id: sessionId }).catch(() => {});
          return;
        } catch {
          await sleep();
          if (!running) return;
        }
      }
      let failures = 0;
      const asleep: Awaited<ReturnType<Server['hostReport']>>['commands'] = []; // his taps while she was being asked
      let asked = false; // she has been asked, so leaving that is someone wanting music
      let quieted = false; // he paused meanwhile
      let hisAnswer = false; // it was a tap of his that answered for her
      while (running) {
        try {
          await read();
          if (drive?.sessionId !== sessionId) break;
          await load(drive);
          await recall();
        } catch {
          await sleep(); // sosu's server, not Apple Music: nothing to tell her yet
          continue;
        }
        if (latest.current.held) {
          asked = true;
          try {
            // said back as it was, only to hear whether he has tapped something
            const reply = await within(server.hostReport(sessionId, epoch, { playing: drive.isPlaying && !quieted, trackId: drive.trackId, progressMs: drive.progressMs, played: [] }));
            asleep.push(...reply.commands);
            if (reply.commands.some((command) => command.action === 'pause')) quieted = true;
            if (reply.commands.some((command) => command.action !== 'pause')) {
              hisAnswer = true;
              latest.current.keep?.();
            }
          } catch {
            // she can still answer it herself
          }
          await sleep();
          continue;
        }
        const upTo: string | null = anchor;
        try {
          const paused = !asked && !drive.isPlaying && !(await player.state()).playing; // never stop music already going
          await jump(drive.trackId ?? order[0]?.trackId ?? null, drive.progressMs, true);
          if (paused) await player.pause(); // sosu was closed and opened again on paused music
          // her own Keep playing came after his taps, so they no longer count
          for (const command of hisAnswer ? asleep : []) await run(command).catch(() => {});
          break;
        } catch (error) {
          anchor = upTo; // or each retry would start a song further down
          if (++failures === FAILURES) failed('Apple Music could not start.', error);
          await sleep();
        }
      }
      if (running) loop();
    })();

    // the session ended or the other phone took over: stop playing here
    return () => {
      running = false;
      clearTimeout(timer);
      player.pause().catch(() => {});
    };
  }, [key]);
}
