// On the Apple Music phone while it is on aux: play the music here, tell the server what is playing, and
// carry out the other phone's taps. The server holds the queue; this keeps the player matching it.
import { useEffect, useRef } from 'react';
import { Alert } from 'react-native';
import type { ApplePlayer, Wanted } from './modules/apple-player';
import type { Drive, Home, HostCommand, MixSong, QueueRow, Server } from './server';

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
  const hosting = !!player && !!now.drive && now.drive.service === 'apple' && now.home?.me.service === 'apple' && now.drive.hostId === now.home.me.id;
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

    async function load(drive: Drive) {
      if (drive.mixId === mixId && drive.shuffle === mixedUp && Date.now() - loadedAt < SONGS_AGAIN_MS) return;
      const reorder = drive.mixId !== mixId || drive.shuffle !== mixedUp;
      songs = await server.songs(drive.mixId);
      mixId = drive.mixId;
      mixedUp = drive.shuffle;
      loadedAt = Date.now();
      const added = songs.filter((song) => !order.some((old) => old.id === song.id));
      order = reorder ? (mixedUp ? shuffled(songs) : songs) : [...order.filter((old) => songs.some((s) => s.id === old.id)), ...added];
    }

    // the queue first, then on down the Mix from the last song of it that was reached
    function upcoming(current: string | null): Wanted[] {
      const queue = latest.current.queue.filter((item) => item.status === 'waiting' && !played.has(item.id) && item.trackId !== current);
      const at = order.findIndex((song) => song.trackId === anchor);
      const rest = [...order.slice(at + 1), ...order.slice(0, Math.max(at, 0))].filter(
        (song) => song.trackId !== current && !queue.some((item) => item.trackId === song.trackId),
      );
      return [...queue, ...rest].slice(0, AHEAD).map(wanted);
    }

    async function jump(trackId: string | null, positionMs: number) {
      const item = latest.current.queue.find((row) => row.trackId === trackId && row.status === 'waiting');
      const song = order.find((s) => s.trackId === trackId) ?? item ?? order[0];
      if (!song) return;
      if (item) played.add(item.id);
      else anchor = song.trackId;
      ahead = upcoming(song.trackId);
      await player!.start([wanted(song), ...ahead], positionMs);
    }

    async function run(command: HostCommand) {
      if (command.action === 'pause') await player!.pause();
      if (command.action === 'resume') await player!.play();
      if (command.action === 'next') await player!.next();
      if (command.action === 'previous') await player!.previous();
      if (command.action === 'play') await jump(command.trackId, 0);
    }

    // Songs the player went past, even while this app was asleep.
    function notice(current: string | null) {
      const at = ahead.findIndex((song) => song.trackId === current);
      if (at < 0) return;
      for (const passed of ahead.slice(0, at + 1)) {
        const item = latest.current.queue.find((row) => row.trackId === passed.trackId && row.status === 'waiting' && !played.has(row.id));
        if (item) played.add(item.id);
        else if (order.some((song) => song.trackId === passed.trackId)) anchor = passed.trackId;
      }
      ahead = ahead.slice(at + 1);
    }

    async function turn() {
      const { drive } = latest.current;
      if (!drive) return;
      await load(drive);
      const state = await player!.state();
      notice(state.trackId);
      const reply = await server.hostReport(sessionId, epoch, {
        playing: state.playing,
        trackId: state.trackId,
        progressMs: state.progressMs,
        played: [...played],
      });
      if (!running) return;
      if (!reply.host) return void (await player!.pause());
      for (const command of reply.commands) await run(command);
      const next = upcoming((await player!.state()).trackId);
      if (next.map((s) => s.trackId).join() !== ahead.map((s) => s.trackId).join()) {
        ahead = next;
        await player!.setUpcoming(next);
      }
    }

    const loop = async () => {
      try {
        await turn();
      } catch {
        // no signal or a slow reply: the music carries on, and the next turn catches up
      }
      if (running) timer = setTimeout(loop, HOST_LOOP_MS);
    };

    (async () => {
      try {
        if (!(await player.authorize())) throw new Error('sosu needs your permission and an Apple Music subscription to play.');
        const drive = latest.current.drive!;
        await load(drive);
        await jump(drive.trackId ?? order[0]?.trackId ?? null, drive.progressMs);
      } catch (error) {
        Alert.alert((error as Error).message);
        await server.player(latest.current.drive?.mixId ?? mixId, 'end').catch(() => {});
        return;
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
