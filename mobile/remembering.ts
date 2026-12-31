// Jumping to a song gives Apple's player a new queue, with nothing behind it. This remembers what played,
// so "previous" can still go back to it.
import type { ApplePlayer, Wanted } from './modules/apple-player';

const RESTARTS_MS = 3000; // further in than this, "previous" starts the song again, as the player does
const MOST = 100;

export function remembering(player: ApplePlayer): ApplePlayer {
  const known = new Map<string, Wanted>();
  const behind: string[] = [];
  let current: string | null = null;
  let coming: Wanted[] = [];
  let pauses = 0;
  const keep = (songs: Wanted[]) => songs.forEach((song) => known.set(song.trackId, song));
  const reached = (id: string | null) => {
    if (!id || id === current) return;
    if (current) behind.push(current);
    if (behind.length > MOST) behind.shift();
    current = id;
  };

  return {
    authorize: () => player.authorize(),
    play: () => player.play(),
    pause: () => {
      pauses++;
      return player.pause();
    },
    // picking another song means you want to hear it, so it plays even from paused
    async next() {
      const before = pauses;
      await player.next();
      if (pauses === before) await player.play(); // unless it was paused, or ended, while the skip was on its way
    },
    async start(songs, positionMs) {
      keep(songs);
      const missing = await player.start(songs, positionMs);
      const first = songs.find((song) => !missing.includes(song.trackId));
      if (first) reached(first.trackId);
      coming = songs.filter((song) => song !== first);
      return missing;
    },
    async setUpcoming(songs) {
      keep(songs);
      await player.setUpcoming(songs);
      coming = songs;
    },
    async state() {
      const state = await player.state();
      reached(state.trackId);
      return state;
    },
    async previous() {
      const state = await player.state();
      reached(state.trackId);
      const back = known.get(behind[behind.length - 1]);
      if (state.progressMs > RESTARTS_MS || !back) return player.previous(); // the same song again, paused or not
      const left = current && known.get(current);
      behind.pop();
      current = back.trackId;
      await player.start([back], 0);
      // the song just left comes next again, so she does not stop after one
      coming = left ? [left, ...coming] : coming;
      await player.setUpcoming(coming);
    },
  };
}
