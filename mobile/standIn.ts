// A pretend server, for the tests and for trying screens with no mobile/.env.
// Awkward on purpose, like the real one: what is playing only changes when Spotify is "looked at" (tick).
import { type Drive, type HostCommand, type Imported, type Mix, type MixSong, type QueueRow, type Server, ServerError, type Service, type Track } from './server';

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
  TITLES.map(([title, artist, tomis], i) => ({ id: `s${i + 1}`, trackId: `t${i + 1}`, isrc: `isrc${i + 1}`, title, artist, seconds: 200, ownerId: tomis ? 'tomi' : 'her', image: null, byHand: false }));

// for trying a long list
export const manySongs = (count: number): MixSong[] =>
  Array.from({ length: count }, (_, i) => ({ id: `s${i + 1}`, trackId: `t${i + 1}`, isrc: `isrc${i + 1}`, title: `Song ${i + 1}`, artist: `Artist ${(i % 20) + 1}`, seconds: 200, ownerId: i % 2 ? 'her' : 'tomi', image: null, byHand: false }));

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
    mixes: [{ id: 'mix', name: 'Car Mix' }] as Mix[],
    added: {} as Record<string, MixSong[]>, // songs of the other Mixes
    commands: [] as HostCommand[], // taps waiting for the Apple phone
    imports: [] as Imported[], // newest first
    undone: [] as string[], // ids of imports taken back out
  };
  let made = 0;

  const startDrive = (by: string): Drive => ({ sessionId: `drive${++made}`, mixId: 'mix', startedBy: by, hostId: by, service: by === 'her' ? 'apple' : 'spotify', epoch: 0, device: by === 'her' ? 'her iPhone' : 'iPhone', isPlaying: true, trackId: null, progressMs: 0, lookedAt: null, shuffle: false });
  const show = (change: Partial<Drive>) => state.looks.push(() => state.drive && Object.assign(state.drive, change, { lookedAt: `look${++made}` }));
  const row = (song: MixSong, status: QueueRow['status'] = 'waiting'): QueueRow => ({
    id: `q${++made}`, trackId: song.trackId, isrc: song.isrc, title: song.title, artist: song.artist, seconds: song.seconds, ownerId: song.ownerId, queuedBy: song.ownerId, status,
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
      return { me, spotifyId: 'tomi' };
    },
    async removeSong(songId) {
      log(`remove ${songId}`);
      state.songs = state.songs.filter((song) => song.id !== songId);
    },
    async removeSongs(songIds) {
      log(`removeSongs ${songIds.join(' ')}`);
      const gone = new Set(songIds);
      const holds = (list: MixSong[]) => [...gone].every((id) => list.some((s) => s.id === id));
      const mixId = ['mix', ...Object.keys(state.added)].find((id) => holds(id === 'mix' ? state.songs : state.added[id]));
      if (!gone.size || songIds.length > 500 || !mixId) throw new ServerError('bad_request', 'Those songs are not all in one Mix.');
      if (mixId === 'mix') state.songs = state.songs.filter((s) => !gone.has(s.id));
      else state.added[mixId] = state.added[mixId].filter((s) => !gone.has(s.id));
    },
    async songs(mixId) {
      return [...(mixId === 'mix' ? state.songs : (state.added[mixId] ?? []))];
    },
    async mixes() {
      return state.mixes.map((m) => ({ ...m, songs: (m.id === 'mix' ? state.songs : (state.added[m.id] ?? [])).length }));
    },
    async describeMix(mixId, text) {
      log(`describe ${text}`);
      state.mixes = state.mixes.map((m) => (m.id === mixId ? { ...m, description: text } : m));
    },
    async setMixPhoto(mixId, file) {
      const path = `${mixId}/${++made}.jpg`;
      state.mixes = state.mixes.map((m) => (m.id === mixId ? { ...m, photoPath: path } : m));
      return path;
    },
    async photoLink(path) {
      return `https://photos.test/${path}`;
    },
    async deleteMix(mixId) {
      log(`deleteMix ${mixId}`);
      state.mixes = state.mixes.filter((m) => m.id !== mixId);
    },
    async createMix(name) {
      log(`createMix ${name}`);
      const id = `mix${++made}`;
      state.mixes.push({ id, name });
      return id;
    },
    async addToMix(songId, mixId) {
      log(`addToMix ${songId} ${mixId}`);
      const there = (state.added[mixId] ??= []);
      if (there.some((s) => s.id === songId)) return false;
      there.push({ ...state.songs.find((s) => s.id === songId)!, byHand: true });
      return true;
    },
    async hostReport(_sessionId, epoch, now) {
      const drive = state.drive;
      if (!drive || drive.epoch !== epoch || drive.hostId !== me.id) return { host: false, commands: [] };
      Object.assign(drive, { isPlaying: now.playing, trackId: now.trackId ?? drive.trackId, progressMs: now.progressMs, lookedAt: `look${++made}` });
      for (const item of state.queue) if (now.played.includes(item.id)) item.status = 'played';
      return { host: true, commands: state.commands.splice(0) };
    },
    async drive() {
      return state.drive && { ...state.drive };
    },
    async queue() {
      return state.queue.map((item) => ({ ...item }));
    },
    async onAux(mixId, shuffle, takeOver, songId) {
      log(takeOver ? 'takeOver' : songId ? `onAux ${songId}` : 'onAux');
      if (state.drive) {
        if (takeOver) Object.assign(state.drive, { hostId: me.id, service: me.service, epoch: state.drive.epoch + 1, isPlaying: true });
        return;
      }
      state.drive = { ...startDrive(me.id), mixId, shuffle };
      const first = songId ? state.songs.find((s) => s.id === songId)?.trackId : undefined;
      if (service === 'spotify') show({ trackId: first ?? state.songs[0]?.trackId ?? null });
      else if (first) state.drive.trackId = first;
      if (first) return { started_song: true };
    },
    async player(_mixId, action, song) {
      log(song && action !== 'end' ? `${action} ${Object.values(song)[0]}` : action);
      if (action === 'end') {
        state.drive = null;
        state.queue = [];
        return { paused: true };
      }
      if (need().service === 'apple') {
        if (action === 'shuffle' && song && 'on' in song) state.drive!.shuffle = song.on;
        else {
          const trackId = song && 'song_id' in song ? state.songs.find((s) => s.id === song.song_id)!.trackId : null;
          state.commands.push({ action: action as HostCommand['action'], trackId, itemId: null });
        }
        return {};
      }
      if (action === 'shuffle' && song && 'on' in song) state.drive!.shuffle = song.on;
      if (action === 'seek' && song && 'position_ms' in song) show({ progressMs: song.position_ms });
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
    async playlistSongs(_mixId, playlistId) {
      return state.songs.slice(0, playlistId === 'p1' ? 2 : 3).map((s) => ({ id: s.trackId, title: s.title, artist: s.artist, isrc: s.isrc, seconds: s.seconds, image: s.image }));
    },
    async linkSongs(_mixId, link) {
      log(`linkSongs ${link}`);
      return { songs: state.songs.slice(0, 4).map((s, i) => ({ id: String(i), title: s.title, artist: s.artist, isrc: null, seconds: s.seconds, image: null })) };
    },
    async mixKeys(mixId) {
      return (mixId === 'mix' ? state.songs : (state.added[mixId] ?? [])).map(({ title, artist, isrc }) => ({ title, artist, isrc }));
    },
    async importSongs(_mixId, source) {
      const from = source.apple_link ?? (source.apple_playlist ? `library:${source.apple_playlist.id}` : source.spotify_playlist_ids!.join());
      log(`import ${from}`);
      const id = `${source.run_id} ${from}`;
      if (!state.imports.some((one) => one.id === id)) {
        const songs = state.songs.slice(0, 2).map((s) => ({ title: s.title, artist: s.artist, image: s.image, status: 'matched' as const }));
        state.imports.unshift({ id, kind: source.apple_link ? 'link' : source.apple_playlist ? 'library' : 'spotify', source: from, name: source.name!, at: new Date().toISOString(), songs });
      }
      return { sources: [{ source: 'x', ok: true, songs: 2 }], added: 2, matched: 2, remaining: 0, unmatched: [] };
    },
    async importedSources() {
      return [];
    },
    async imports() {
      return [...state.imports];
    },
    async importStates() {
      return state.imports.map(({ id }) => ({ id, canUndo: !state.undone.includes(id), undone: state.undone.includes(id) }));
    },
    async undoImport(_mixId, id) {
      log(`undo ${id}`);
      state.undone.push(id);
      return { removed: state.imports.find((one) => one.id === id)?.songs.length ?? 0, blocked: [] };
    },
    async search(q) {
      log(`search ${q}`);
      return [{ spotify_track_id: 'found', isrc: null, title: `${q} song`, artist: 'Someone', duration_ms: 180000, image: null }];
    },
    async addSong(mixId, to, track: Track) {
      log(`addSong ${to} ${track.spotify_track_id}${to === 'queue' ? ` ${mixId}` : ''}`);
      if (to === 'queue' && state.drive?.mixId !== mixId) throw new ServerError('no_drive', 'Nobody is on aux yet.');
      if (to === 'queue') return { already: false };
      const list = mixId === 'mix' ? state.songs : (state.added[mixId] ??= []);
      const at = list.findIndex((s) => s.trackId === track.spotify_track_id);
      // a new object, so a screen holding the old list is not changed under it
      const song: MixSong = at >= 0 ? { ...list[at], byHand: true } : {
        id: `added${++made}`, trackId: track.spotify_track_id, isrc: track.isrc, title: track.title, artist: track.artist,
        seconds: Math.round(track.duration_ms / 1000), ownerId: me.id, image: track.image, byHand: true,
      };
      const next = at >= 0 ? list.map((s, i) => (i === at ? song : s)) : [...list, song];
      if (mixId === 'mix') state.songs = next;
      else state.added[mixId] = next;
      return { already: at >= 0 };
    },
  };
  return Object.assign(server, { state });
}

// A fuller pretend server for trying screens by hand: long lists to scroll, and playlists that are only partly in the Mix.
export function trialServer() {
  const pool = manySongs(90);
  const server = standInServer({ songs: pool.filter((_, i) => i % 3 === 0) });
  const lists = ['Drive', 'Gym', 'Late night', 'Sunday', 'Afrobeats', 'Throwbacks', 'Focus', 'Party', 'Rainy day', 'Summer', 'Road songs', 'Sleep'].map((name, i) => ({
    id: `p${i + 1}`, name, songs: i ? pool.slice(i * 5, i * 5 + 30) : pool,
  }));
  server.playlists = async () => lists.map((list) => ({ ...list, songs: list.songs.length }));
  server.playlistSongs = async (_mixId, id) => lists.find((list) => list.id === id)!.songs.map((s) => ({ id: s.trackId, title: s.title, artist: s.artist, isrc: s.isrc, seconds: s.seconds, image: s.image }));
  ['Road Trip', 'Gym Mix', 'Chill Mix', 'Party Mix', 'Morning', 'Study', 'Beach', 'Winter', 'Oldies'].forEach((name, i) => {
    server.state.mixes.push({ id: `m${i}`, name });
    server.state.added[`m${i}`] = pool.slice(i * 8, i * 8 + 20);
  });
  server.state.imports = lists.map((list, i) => ({
    id: `i${i}`, kind: i % 2 ? 'link' : 'spotify', source: list.id, name: list.name, at: new Date(Date.now() - i * 86400000).toISOString(),
    songs: list.songs.slice(0, 12).map(({ title, artist, image }) => ({ title, artist, image, status: 'matched' })),
  }));
  return server;
}
