// On the Apple Music phone while it is on aux: play the music here, tell the server what is playing, and
// carry out the other phone's taps. The server holds the queue; this keeps the player matching it.
import { useEffect, useRef } from 'react';
import { notice as tell } from './Cards';
import type { ApplePlayer, Wanted } from './modules/apple-player';
import type { Drive, Home, HostCommand, MixSong, QueueRow, Server } from './server';
import { within } from './useMix';
import { SERVICE } from './words';

export const HOST_LOOP_MS = 1000;
const SONGS_AGAIN_MS = 30000; // songs added to the Mix during the drive
const AHEAD = 50; // loaded into the player, so music carries on if this app is asleep

type Now = { home: Home | null; drive: Drive | null; queue: QueueRow[] };

const shuffled = <T,>(list: T[]) => {
  const mixed = [...list];
  for (let i = mixed.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [mixed[i], mixed[j]] = [mixed[j], mixed[i]];
  }
  return mixed;
};
const wanted = (song: MixSong | QueueRow): Wanted => ({ trackId: song.trackId, isrc: song.isrc, title: song.title, artist: song.artist });

export function useAppleHost(server: Server, player: ApplePlayer | null, now: Now) {
  const latest = useRef(now);
  latest.current = now;
  const hosting = !!player && !!now.drive && now.drive.service === SERVICE.apple && now.home?.me.service === SERVICE.apple && now.drive.hostId === now.home.me.id;
  const key = hosting ? `${now.drive!.sessionId}:${now.drive!.epoch}` : null;

  useEffect(() => {
    if (!key || !player) return;
    const { sessionId, epoch } = latest.current.drive!;
    let running = true;
    let timer: ReturnType<typeof setTimeout>;
    let songs: MixSong[] = [];
    let order: MixSong[] = [];
    let loadedAt = 0;
    let mixId = '';
    let mixedUp = latest.current.drive!.shuffle;
    let ahead: Wanted[] = []; // what the player was last told comes next
    let anchor: string | null = null; // the last Mix song reached, which the Mix carries on from
    const played = new Set<string>(); // queue items this phone has started
    let playing: string | null = null;
    let before: string | null = null; // the song ahead of this one
    let wentBack = false;
    // read here, not taken from the screen: the screen stops asking when the app is put away
    let drive: Drive | null = latest.current.drive;
    let queue: QueueRow[] = latest.current.queue;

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
      const waiting = queue.filter((item) => item.status === 'waiting' && !played.has(item.id) && item.trackId !== current);
      const at = order.findIndex((song) => song.trackId === anchor);
      const rest = [...order.slice(at + 1), ...order.slice(0, Math.max(at, 0))].filter(
        (song) => song.trackId !== current && !waiting.some((item) => item.trackId === song.trackId),
      );
      return [...waiting, ...rest].slice(0, AHEAD).map(wanted);
    }

    // anyFirst: with no such song, start the Mix. Never for a song someone asked for.
    async function jump(trackId: string | null, positionMs: number, anyFirst = false) {
      const item = queue.find((row) => row.trackId === trackId && row.status === 'waiting') ?? queue.find((row) => row.trackId === trackId);
      const song = order.find((s) => s.trackId === trackId) ?? item ?? (anyFirst || !trackId ? order[0] : undefined);
      if (!song || !running) return;
      if (item?.status === 'waiting') played.add(item.id);
      else if (order.some((s) => s.trackId === song.trackId)) anchor = song.trackId;
      ahead = upcoming(song.trackId);
      // standing in for a song that is gone, it starts at its beginning
      await player!.start([wanted(song), ...ahead], song.trackId === trackId ? positionMs : 0);
      if (!running) await player!.pause(); // the session ended while the songs were loading
    }

    async function run(command: HostCommand) {
      if (command.action === 'pause') await player!.pause();
      if (command.action === 'resume') await player!.play();
      if (command.action === 'next') await player!.next();
      if (command.action === 'previous') await player!.previous();
      if (command.action === 'seek') {
        // the same songs from a new place, so nothing in the queue counts as played or skipped
        const state = await player!.state();
        const song = order.find((s) => s.trackId === state.trackId) ?? queue.find((row) => row.trackId === state.trackId);
        if (!song || state.trackId !== command.trackId) return;
        await player!.start([wanted(song), ...ahead], command.positionMs!);
        if (!state.playing) await player!.pause();
      }
      if (command.action === 'play') {
        await read(); // the song may be in a Mix the drive has only just moved to
        if (drive) await load(drive, true);
        await jump(command.trackId, 0);
      }
    }

    // Songs the player went past, even while this app was asleep.
    function notice(current: string | null) {
      if (current !== playing) {
        // Previous lands on a song that, with the Mix wrapped round, is also at the far end of what comes next.
        // Taken as moving forward, it would mark the whole queue played
        wentBack = current === before && current !== ahead[0]?.trackId;
        before = playing;
        playing = current;
      }
      if (wentBack) return;
      const at = ahead.findIndex((song) => song.trackId === current);
      if (at < 0) return;
      for (const passed of ahead.slice(0, at + 1)) {
        const item = queue.find((row) => row.trackId === passed.trackId && row.status === 'waiting' && !played.has(row.id));
        if (item) played.add(item.id);
        else if (order.some((song) => song.trackId === passed.trackId)) anchor = passed.trackId;
      }
      ahead = ahead.slice(at + 1);
    }

    async function turn() {
      await read();
      if (drive?.sessionId === sessionId) await load(drive);
      const state = await player!.state();
      notice(state.trackId);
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
      const next = upcoming((await player!.state()).trackId);
      if (next.map((s) => s.trackId).join() !== ahead.map((s) => s.trackId).join()) {
        await player!.setUpcoming(next);
        ahead = next;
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
          tell('sosu needs your permission and an Apple Music subscription to play.', { bad: true, sticky: true });
          await server.player(drive!.mixId, 'end', { session_id: sessionId }).catch(() => {});
          return;
        } catch {
          await sleep();
          if (!running) return;
        }
      }
      while (running) {
        try {
          await read();
          if (drive?.sessionId !== sessionId) break;
          await load(drive);
          const paused = !drive.isPlaying;
          await jump(drive.trackId ?? order[0]?.trackId ?? null, drive.progressMs, true);
          if (paused) await player.pause(); // sosu was closed and opened again on paused music
          break;
        } catch {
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
