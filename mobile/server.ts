// Everything the app asks the server. The screens only know this shape, so tests can swap in a pretend one.
import { File } from 'expo-file-system';
import type { SupabaseClient } from '@supabase/supabase-js';
import { CODE, SERVICE } from './words';

export type Service = 'spotify' | 'apple';
export type Home = { me: { id: string; service: Service }; spotifyId: string };
export type Mix = { id: string; name: string; description?: string; photoPath?: string | null; songs?: number };
export type MixSong = { id: string; trackId: string; isrc: string | null; title: string; artist: string; seconds: number; ownerId: string | null; image: string | null; byHand: boolean };
export type Drive = {
  sessionId: string;
  mixId: string;
  startedBy: string | null;
  hostId: string | null; // whose phone plays
  service: Service;
  epoch: number; // goes up when the host changes
  device: string | null;
  isPlaying: boolean;
  trackId: string | null;
  progressMs: number;
  lookedAt: string | null;
  shuffle: boolean;
  outside?: Outside | null;
};
export type QueueStatus = 'waiting' | 'sent' | 'played' | 'removed' | 'refused' | 'unconfirmed';
export type QueueRow = { id: string; trackId: string; isrc: string | null; title: string; artist: string; seconds: number; ownerId: string | null; queuedBy: string | null; status: QueueStatus };
export type Track = { spotify_track_id: string; isrc: string | null; title: string; artist: string; duration_ms: number; image: string | null };
export type Playlist = { id: string; name: string; songs: number; image?: string; artId?: string; link?: string }; // artId: her iPhone's own cover for it. link: a pasted one
export type PlaylistSong = { id: string; title: string; artist: string; isrc: string | null; seconds: number; image: string | null };
// what is needed to tell whether a song is already in a Mix
export type MixKey = { title: string; artist: string; isrc: string | null };
// what Spotify is playing when sosu has no such song
export type Outside = { trackId: string; title: string | null; artist: string | null; image: string | null };
export type ImportReply = {
  sources: { source: string; ok: boolean; songs?: number; error?: { code: string; message: string } }[];
  added: number;
  removed?: number; // by a resync
  confirm?: number; // a resync that would remove this many, so nothing has changed yet
  run_added?: number; // songs this run_id has brought in so far; absent from an older server
  matched: number;
  remaining: number;
  unmatched: { title: string; artist: string }[];
};
// a playlist read from her iPhone, sent whole with every call of its import
export type ApplePlaylist = { id: string; picked?: true; total?: number; songs: { title: string; artist: string; duration_ms: number }[] };
// one playlist the Mix has been given, and how: what Resync works from
export type ImportedSource = { source: string; kind: 'link' | 'spotify' | 'library'; name: string; personId: string; picked: boolean; songs: number; total: number | null };
// what can be done with a line of the history, and what was
export type ImportState = { id: string; canUndo: boolean; undone: boolean };
// blocked: playlists whose songs are not all known. cut: those of them that are links Apple's page cuts off, and
// cut_theirs the ones the other person imported. An older server sends neither
export type Undone = { removed: number; blocked: string[]; cut?: string[]; cut_theirs?: string[] };
export type Resync = { source: string; mode: 'picks' | 'all'; ok?: true }; // ok: the removal was agreed to
export type ImportedSong = { title: string; artist: string; image: string | null; status: 'matched' | 'unmatched' | 'pending' | 'duplicate' };
export type Imported = { id: string; kind: 'link' | 'spotify' | 'library'; source: string; name: string; at: string; songs: ImportedSong[] };
export type PlayerAction = 'pause' | 'resume' | 'next' | 'previous' | 'shuffle' | 'end' | 'play' | 'seek';

export type HostCommand = { action: 'pause' | 'resume' | 'next' | 'previous' | 'play' | 'seek'; trackId: string | null; itemId: string | null; positionMs?: number };
export type HostState = { playing: boolean; trackId: string | null; progressMs: number; played: string[] };

export interface Server {
  home(): Promise<Home>;
  songs(mixId: string): Promise<MixSong[]>;
  drive(mixId: string): Promise<Drive | null>; // the one that is on, whichever Mix it plays
  mixes(): Promise<Mix[]>;
  describeMix(mixId: string, text: string): Promise<void>;
  setMixPhoto(mixId: string, file: string): Promise<string>; // the phone's file; gives back where it went
  photoLink(path: string): Promise<string>;
  createMix(name: string): Promise<string>;
  deleteMix(mixId: string): Promise<void>;
  addToMix(songId: string, mixId: string): Promise<boolean>; // false = it was already there
  removeSong(songId: string): Promise<void>; // from its Mix, and from the Mix's Spotify copy
  removeSongs(songIds: string[]): Promise<void>; // 1 to 500 of one Mix, all or nothing
  hostReport(sessionId: string, epoch: number, state: HostState): Promise<{ host: boolean; commands: HostCommand[] }>;
  queue(sessionId: string): Promise<QueueRow[]>; // every status: a song that is playing is already "played"
  // songId: the song to start with. started_song says it did, so it need not be asked for again
  onAux(mixId: string, shuffle: boolean, takeOver?: boolean, songId?: string): Promise<{ warning?: string; started_song?: boolean } | void>;
  player(mixId: string, action: PlayerAction, what?: { song_id: string; woken?: true } | { item_id: string } | { on: boolean } | { position_ms: number; track_id: string } | { session_id: string } | { woken: true }): Promise<{ paused?: boolean; warning?: string; left_alone?: boolean }>;
  tick(): Promise<void>;
  queueAdd(mixId: string, songId: string): Promise<void>;
  queueMove(itemId: string, place: number): Promise<void>;
  queueRemove(itemId: string): Promise<void>;
  playlists(mixId: string): Promise<Playlist[]>;
  // the calls of one import share a run_id, so the history shows them as one line
  playlistSongs(mixId: string, playlistId: string): Promise<PlaylistSong[]>; // of his Spotify
  mixKeys(mixId: string): Promise<MixKey[]>; // every song not removed, matched or not
  linkSongs(mixId: string, link: string): Promise<{ name?: string; cut?: boolean; songs: PlaylistSong[] }>; // of a pasted Apple Music link
  // only: ids of his songs, or names of a link's songs, which have no id
  importSongs(mixId: string, source: { apple_link?: string; spotify_playlist_ids?: string[]; only?: string[] | { title: string; artist: string }[]; apple_playlist?: ApplePlaylist; name?: string; run_id?: string; resync?: Resync }): Promise<ImportReply>;
  importedSources(mixId: string): Promise<ImportedSource[]>;
  imports(mixId: string): Promise<Imported[]>; // newest first
  importStates(mixId: string): Promise<ImportState[]>;
  undoImport(mixId: string, importId: string): Promise<Undone>;
  search(q: string): Promise<Track[]>;
  addSong(mixId: string, to: 'mix' | 'queue', track: Track): Promise<{ already?: boolean }>;
}

export class ServerError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

const NO_ANSWER = () => new ServerError(CODE.offline, "Couldn't reach sosu. Try again.");
const PAGE = 1000; // the database hands out at most this many rows at a time
const HISTORY = 50;

export function supabaseServer(client: SupabaseClient): Server {
  async function invoke<T>(name: string, body: object): Promise<T> {
    const { data, error } = await client.functions.invoke(name, { body });
    if (!error) return data as T;
    const said = await error.context?.json?.().catch(() => null);
    throw said?.error ? new ServerError(said.error.code, said.error.message) : NO_ANSWER();
  }
  // supabase-js hands errors back beside empty data: thrown here, so a failed read is never read as "nothing"
  function read<T>(reply: { data: T; error: { message?: string; code?: string } | null }): T {
    if (!reply.error) return reply.data;
    // the database's own sentences (P0001) are written for people
    throw reply.error.code === 'P0001' ? new ServerError('refused', reply.error.message!) : NO_ANSWER();
  }

  return {
    async home() {
      const { data, error } = await client.auth.getSession();
      if (error?.name === 'AuthRetryableFetchError') throw NO_ANSWER();
      if (!data.session) throw new ServerError('signed_out', 'Sign in first.');
      const id = data.session.user.id;
      const people = read(await client.from('people').select('user_id, service'))!;
      const me = people.find((p) => p.user_id === id);
      const tomi = people.find((p) => p.service === SERVICE.spotify);
      if (!me || !tomi) throw new ServerError('not_allowed', 'This account is not part of sosu.');
      return { me: { id, service: me.service as Service }, spotifyId: tomi.user_id };
    },

    async songs(mixId) {
      const rows: any[] = [];
      for (let from = 0; ; from += PAGE) {
        // "*" so this still works on a database that does not have the newer columns yet
        const page = read(
          await client.from('mix_songs').select('*').eq('mix_id', mixId).eq('match_status', 'matched').order('created_at').order('id').range(from, from + PAGE - 1),
        ) as any[];
        rows.push(...page);
        if (page.length < PAGE) break;
      }
      rows.sort((a, b) => (a.position ?? 0) - (b.position ?? 0)); // stable, so without positions the order above stays
      // filtered here, so this also works on a database that cannot mark songs as removed yet
      return rows.filter((r) => !r.removed_at).map((r) => ({
        id: r.id,
        trackId: r.spotify_track_id,
        isrc: r.isrc ?? null,
        title: r.title,
        artist: r.artist,
        seconds: Math.round((r.duration_ms ?? 0) / 1000),
        ownerId: r.owner_id,
        image: r.image_url ?? null,
        byHand: r.by_hand ?? false,
      }));
    },

    async drive(mixId) {
      let reply = await client.rpc('current_drive');
      // a database without the newer function yet
      if (reply.error?.code === 'PGRST202') reply = await client.rpc('active_session', { p_mix: mixId });
      const row: any = read(reply);
      if (!row) return null;
      return {
        sessionId: row.id,
        mixId: row.mix_id,
        startedBy: row.started_by,
        hostId: row.host_id ?? row.started_by,
        service: row.service ?? SERVICE.spotify,
        epoch: row.epoch ?? 0,
        device: row.device_name,
        isPlaying: row.is_playing,
        trackId: row.current_track_id,
        progressMs: row.progress_ms ?? 0,
        lookedAt: row.looked_at ?? null,
        shuffle: row.shuffle ?? false,
        outside: row.outside ?? null,
      };
    },

    async queue(sessionId) {
      const rows = read(await client.from('queue_items').select('*').eq('session_id', sessionId).order('position')) as any[];
      return rows.map((r) => ({
        id: r.id,
        trackId: r.spotify_track_id,
        isrc: r.isrc ?? null,
        title: r.title,
        artist: r.artist,
        seconds: Math.round((r.duration_ms ?? 0) / 1000),
        ownerId: r.owner_id,
        queuedBy: r.queued_by,
        status: r.status,
      }));
    },

    async mixes() {
      // the count is of what a Mix shows: matched and not removed
      const rows = read(
        await client.from('mixes').select('id, name, description, photo_path, mix_songs(count)').eq('mix_songs.match_status', 'matched').is('mix_songs.removed_at', null).order('created_at'),
      ) as any[];
      return rows.map((r) => ({ id: r.id, name: r.name, description: r.description, photoPath: r.photo_path, songs: r.mix_songs?.[0]?.count }));
    },
    async describeMix(mixId, text) {
      read(await client.rpc('set_mix_description', { p_mix: mixId, p_text: text }));
    },
    async setMixPhoto(mixId, file) {
      const path = `${mixId}/${Date.now()}.jpg`; // a new name each time: the bucket has no overwrite
      const bytes = await new File(file).bytes();
      const sent = await client.storage.from('mix-photos').upload(path, bytes, { contentType: 'image/jpeg' });
      if (sent.error) throw NO_ANSWER();
      read(await client.rpc('set_mix_photo', { p_mix: mixId, p_path: path }));
      return path;
    },
    async photoLink(path) {
      const signed = await client.storage.from('mix-photos').createSignedUrl(path, 600);
      if (signed.error) throw NO_ANSWER();
      return signed.data.signedUrl;
    },
    async deleteMix(mixId) {
      read(await client.rpc('delete_mix', { p_mix: mixId }));
    },
    async createMix(name) {
      return read(await client.rpc('create_mix', { p_name: name })) as string;
    },
    async addToMix(songId, mixId) {
      const added = read(await client.rpc('mix_add_song', { p_song: songId, p_mix: mixId })) as boolean;
      // the song is in the Mix either way, so its Spotify copy is not waited for, and a failure waits for the next sync
      if (added) invoke('add-song', { mix_id: mixId, to: 'sync' }).catch(() => {});
      return added;
    },
    async removeSong(songId) {
      await invoke('remove-song', { song_id: songId });
    },
    async removeSongs(songIds) {
      await invoke('remove-song', { song_ids: songIds });
    },
    async hostReport(sessionId, epoch, state) {
      return read(await client.rpc('host_report', {
        p_session: sessionId, p_epoch: epoch, p_playing: state.playing, p_track: state.trackId,
        p_progress: state.progressMs, p_played: state.played,
      })) as { host: boolean; commands: HostCommand[] };
    },

    async onAux(mixId, shuffle, takeOver, songId) {
      return invoke<{ warning?: string; started_song?: boolean }>('on-aux', { mix_id: mixId, shuffle, ...(takeOver && { take_over: true }), ...(songId && { song_id: songId }) });
    },
    player: (mixId, action, what) => invoke('player', { mix_id: mixId, action, ...what }),
    async tick() {
      await invoke('tick', {});
    },
    async queueAdd(mixId, songId) {
      read(await client.rpc('queue_add', { p_mix: mixId, p_song: songId }));
    },
    async queueMove(itemId, place) {
      read(await client.rpc('queue_move', { p_item: itemId, p_place: place }));
    },
    async queueRemove(itemId) {
      read(await client.rpc('queue_remove', { p_item: itemId }));
    },
    playlists: async (mixId) => (await invoke<{ playlists: Playlist[] }>('import', { action: 'playlists', mix_id: mixId })).playlists,
    playlistSongs: async (mixId, playlistId) =>
      (await invoke<{ songs: PlaylistSong[] }>('import', { action: 'songs', mix_id: mixId, playlist_id: playlistId })).songs,
    linkSongs: (mixId, link) => invoke('import', { action: 'songs', mix_id: mixId, apple_link: link }),
    async mixKeys(mixId) {
      const rows: MixKey[] = [];
      for (let from = 0; ; from += PAGE) {
        const page = read(
          await client.from('mix_songs').select('title, artist, isrc').eq('mix_id', mixId).is('removed_at', null).order('id').range(from, from + PAGE - 1),
        ) as MixKey[];
        rows.push(...page);
        if (page.length < PAGE) return rows;
      }
    },
    // ask: this app can put the question, so the server may hold a removal back until it is answered
    importSongs: (mixId, source) => invoke('import', { mix_id: mixId, ...source, ...(source.resync && { resync: { ...source.resync, ask: true } }) }),
    async importedSources(mixId) {
      const rows = read(await client.rpc('imported_sources', { p_mix: mixId })) as any[];
      return rows.map((r) => ({ source: r.source, kind: r.kind, name: r.name, personId: r.person_id, picked: r.picked, songs: r.songs, total: r.total }));
    },
    async imports(mixId) {
      const rows = read(
        await client.from('imports').select('id, kind, source, name, created_at, songs:mix_songs(title, artist, image_url, match_status)')
          .eq('mix_id', mixId).order('created_at', { ascending: false }).order('position', { referencedTable: 'songs' }).limit(HISTORY),
      ) as any[];
      return rows.map((r) => ({
        id: r.id,
        kind: r.kind,
        source: r.source,
        name: r.name,
        at: r.created_at,
        songs: r.songs.map((s: any) => ({ title: s.title, artist: s.artist, image: s.image_url ?? null, status: s.match_status })),
      }));
    },
    async importStates(mixId) {
      const rows = read(await client.rpc('import_states', { p_mix: mixId })) as any[];
      return rows.map((r) => ({ id: r.id, canUndo: r.can_undo, undone: r.undone }));
    },
    undoImport: (mixId, importId) => invoke('import', { mix_id: mixId, undo: importId }),
    search: async (q) => (await invoke<{ results: Track[] }>('search', { q })).results,
    addSong: (mixId, to, track) => invoke('add-song', { mix_id: mixId, to, track }),
  };
}
