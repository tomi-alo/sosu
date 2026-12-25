// A pretend server, for the tests and for trying screens with no mobile/.env.
// Awkward on purpose, like the real one: what is playing only changes when Spotify is "looked at" (tick).
import { type Drive, type MixSong, type QueueRow, type Server, ServerError, type Service, type Track } from './server';

const TITLES: [string, string, boolean][] = [
  ['Great Guy', 'Asake', true],
  ['Dance For You', 'Beyoncé', false],
  ['Essence', 'Wizkid', true],
  ['Run the World (Girls)', 'Beyoncé', false],
  ['Blinding Lights', 'The Weeknd', true],
  ['Calm Down', 'Rema', false],
  ['Peru', 'Fireboy DML', true],
  ['Soweto', 'Victony', false],
  ['Passionfruit', 'Drake', true],
  ['Too Sweet', 'Hozier', false],
];

export const standInSongs = (): MixSong[] =>
  TITLES.map(([title, artist, tomis], i) => ({ id: `s${i + 1}`, trackId: `t${i + 1}`, title, artist, seconds: 200, ownerId: tomis ? 'tomi' : 'her', image: null }));

type Options = { service?: Service; driving?: boolean; startedBy?: string; songs?: MixSong[] };

export function standInServer(options: Options = {}) {
  const service = options.service ?? 'spotify';
  const me = { id: service === 'spotify' ? 'tomi' : 'her', service };
  const state = {
    songs: options.songs ?? standInSongs(),
    drive: null as Drive | null,
    queue: [] as QueueRow[],
    calls: [] as string[],
    looks: [] as (() => void)[], // what the next look at Spotify will show
    history: [] as string[], // songs left behind, newest last
  };
  let made = 0;

  const startDrive = (by: string): Drive => ({ sessionId: `drive${++made}`, startedBy: by, device: 'iPhone', isPlaying: true, trackId: null, progressMs: 0, lookedAt: null, shuffle: false });
  const show = (change: Partial<Drive>) => state.looks.push(() => state.drive && Object.assign(state.drive, change, { lookedAt: `look${++made}` }));
  const row = (song: MixSong, status: QueueRow['status'] = 'waiting'): QueueRow => ({
    id: `q${++made}`, trackId: song.trackId, title: song.title, artist: song.artist, seconds: song.seconds, ownerId: song.ownerId, queuedBy: song.ownerId, status,
  });
  if (options.driving) {
    state.drive = { ...startDrive(options.startedBy ?? 'tomi'), trackId: state.songs[0]?.trackId ?? null };
    state.queue = [1, 3, 2, 4].filter((i) => state.songs[i]).map((i) => row(state.songs[i]));
  }

  const need = () => {
    if (!state.drive) throw new ServerError('no_drive', 'Nobody is on aux yet.');
    return state.drive;
  };
  const log = (call: string) => state.calls.push(call);

  const server: Server = {
    async home() {
      return { me, spotifyId: 'tomi', mixId: 'mix' };
    },
    async songs() {
      return [...state.songs];
    },
    async drive() {
      return state.drive && { ...state.drive };
    },
    async queue() {
      return state.queue.map((item) => ({ ...item }));
    },
    async onAux(_mixId, shuffle) {
      log('onAux');
      if (state.drive) return;
      state.drive = { ...startDrive(me.id), shuffle };
      show({ trackId: state.songs[0]?.trackId ?? null });
    },
    async player(_mixId, action, song) {
      log(song ? `${action} ${Object.values(song)[0]}` : action);
      if (action === 'end') {
        state.drive = null;
        state.queue = [];
        return { paused: true };
      }
      need();
      if (action === 'shuffle' && song && 'on' in song) state.drive!.shuffle = song.on;
      if (action === 'previous') show({ trackId: state.history.pop() ?? state.drive!.trackId, progressMs: 0, isPlaying: true });
      if (action === 'next' || action === 'play') state.history.push(state.drive!.trackId!);
      if (action === 'pause') show({ isPlaying: false });
      if (action === 'resume') show({ isPlaying: true });
      if (action === 'next') {
        const next = state.queue.find((item) => item.status === 'waiting' || item.status === 'sent');
        const at = state.songs.findIndex((s) => s.trackId === state.drive!.trackId);
        if (next) next.status = 'played';
        show({ trackId: next?.trackId ?? state.songs[(at + 1) % state.songs.length].trackId, progressMs: 0, isPlaying: true });
      }
      if (action === 'play' && song && 'song_id' in song) {
        show({ trackId: state.songs.find((s) => s.id === song.song_id)!.trackId, progressMs: 0, isPlaying: true });
      }
      return {};
    },
    async tick() {
      log('tick');
      state.looks.splice(0).forEach((look) => look());
    },
    async queueAdd(_mixId, songId) {
      log(`queueAdd ${songId}`);
      need();
      state.queue.push({ ...row(state.songs.find((s) => s.id === songId)!), queuedBy: me.id });
    },
    async queueMove(itemId, place) {
      log(`queueMove ${itemId} ${place}`);
      const moved = state.queue.find((item) => item.id === itemId)!;
      const waiting = state.queue.filter((item) => item.status === 'waiting' && item !== moved);
      waiting.splice(place - 1, 0, moved);
      state.queue = [...state.queue.filter((item) => item.status !== 'waiting'), ...waiting];
    },
    async queueRemove(itemId) {
      log(`queueRemove ${itemId}`);
      state.queue = state.queue.filter((item) => item.id !== itemId);
    },
    async playlists() {
      return [{ id: 'p1', name: 'Drive', songs: 2 }, { id: 'p2', name: 'Gym', songs: 3 }];
    },
    async importSongs(_mixId, source) {
      log(`import ${source.apple_link ?? source.spotify_playlist_ids?.join()}`);
      return { sources: [{ source: 'x', ok: true, songs: 2 }], added: 2, matched: 2, remaining: 0, unmatched: [] };
    },
    async search(q) {
      log(`search ${q}`);
      return [{ spotify_track_id: 'found', isrc: null, title: `${q} song`, artist: 'Someone', duration_ms: 180000, image: null }];
    },
    async addSong(_mixId, to, track: Track) {
      log(`addSong ${to} ${track.spotify_track_id}`);
      return { already: false };
    },
  };
  return Object.assign(server, { state });
}
