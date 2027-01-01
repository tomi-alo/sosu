// Jumping to a song gives Apple's player a new queue, with nothing behind it. This remembers what played,
// so "previous" can still go back to it.
import type { ApplePlayer, Wanted } from './modules/apple-player';

const RESTARTS_MS = 3000; // further in than this, "previous" starts the song again, as the player does
const MOST = 100;

export type Remembering = ApplePlayer & {
  forget(): void; // a new session: nothing before it can be gone back to
  moves(): number; // goes up when a tap moves the clock, so that is not taken for a song beginning by itself
  movedTo(): number; // where in the song the last one put it
  lists(): number; // goes up when the player gets a new list, so places in the old one mean nothing
  wentBackTo(): string | null; // the song before, if the last one was a Previous that went to it
};

export function remembering(player: ApplePlayer): Remembering {
  const known = new Map<string, Wanted>();
  const behind: string[] = [];
  let current: string | null = null;
  let coming: Wanted[] = [];
  let pauses = 0;
  let moved = 0;
  let place = 0;
  let lists = 0;
  let backTo: string | null = null;
  let session = 0;
  let leftOver = false; // the player still holds the last session's song, until this one starts its own
  const keep = (songs: Wanted[]) => songs.forEach((song) => known.set(song.trackId, song));
  const reached = (id: string | null) => {
    if (!id || id === current) return;
    if (current) behind.push(current);
    if (behind.length > MOST) behind.shift();
    current = id;
  };
  // counted before and after: a look at the clock can fall on either side of the move itself
  const moving = async <T,>(to: number, work: () => Promise<T>, back: string | null = null) => {
    moved++;
    place = to;
    backTo = back;
    try {
      return await work();
    } finally {
      moved++;
    }
  };

  // counted before and after, as moving() does
  const startList = async (songs: Wanted[], positionMs: number) => {
    lists++;
    try {
      return await player.start(songs, positionMs);
    } finally {
      lists++;
    }
  };

  return {
    moves: () => moved,
    movedTo: () => place,
    lists: () => lists,
    wentBackTo: () => backTo,
    forget() {
      session++;
      leftOver = true;
      known.clear();
      behind.length = 0;
      current = null;
      coming = [];
    },
    authorize: () => player.authorize(),
    play: () => player.play(),
    pause: () => {
      pauses++;
      return player.pause();
    },
    // picking another song means you want to hear it, so it plays even from paused
    async next() {
      const before = pauses;
      backTo = null;
      await player.next();
      if (pauses === before) await player.play(); // unless it was paused, or ended, while the skip was on its way
    },
    async start(songs, positionMs) {
      keep(songs);
      const mine = session;
      const missing = await moving(positionMs, () => startList(songs, positionMs));
      if (mine !== session) return missing; // it was for a session that is over
      leftOver = false;
      const first = songs.find((song) => !missing.includes(song.trackId));
      if (first) reached(first.trackId);
      coming = songs.filter((song) => song !== first);
      return missing;
    },
    async setUpcoming(songs) {
      keep(songs);
      const spot = await player.setUpcoming(songs);
      coming = songs;
      return spot;
    },
    async state() {
      const mine = session;
      const state = await player.state();
      if (mine === session && !leftOver) reached(state.trackId);
      return state;
    },
    async previous() {
      const state = await player.state();
      if (!leftOver) reached(state.trackId);
      const back = known.get(behind[behind.length - 1]);
      if (state.progressMs > RESTARTS_MS || !back) return moving(0, () => player.previous()); // the same song again, paused or not
      const left = current && known.get(current);
      behind.pop();
      current = back.trackId;
      await moving(0, () => startList([back], 0), back.trackId);
      // the song just left comes next again, so she does not stop after one
      coming = left ? [left, ...coming] : coming;
      await player.setUpcoming(coming);
    },
  };
}
