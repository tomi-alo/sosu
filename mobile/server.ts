// Everything the app asks the server. The screens only know this shape, so tests can swap in a pretend one.
import type { SupabaseClient } from '@supabase/supabase-js';

export type Service = 'spotify' | 'apple';
export type Home = { me: { id: string; service: Service }; spotifyId: string; mixId: string };
export type MixSong = { id: string; trackId: string; title: string; artist: string; seconds: number; ownerId: string | null; image: string | null };
export type Drive = {
  sessionId: string;
  startedBy: string | null;
  device: string | null;
  isPlaying: boolean;
  trackId: string | null;
  progressMs: number;
  lookedAt: string | null;
  shuffle: boolean;
};
export type QueueStatus = 'waiting' | 'sent' | 'played' | 'removed' | 'refused' | 'unconfirmed';
export type QueueRow = { id: string; trackId: string; title: string; artist: string; seconds: number; ownerId: string | null; queuedBy: string | null; status: QueueStatus };
export type Track = { spotify_track_id: string; isrc: string | null; title: string; artist: string; duration_ms: number; image: string | null };
export type Playlist = { id: string; name: string; songs: number };
export type ImportReply = {
  sources: { source: string; ok: boolean; songs?: number; error?: { code: string; message: string } }[];
  added: number;
  matched: number;
  remaining: number;
  unmatched: { title: string; artist: string }[];
};
export type PlayerAction = 'pause' | 'resume' | 'next' | 'previous' | 'shuffle' | 'end' | 'play';

export interface Server {
  home(): Promise<Home>;
  songs(mixId: string): Promise<MixSong[]>;
  drive(mixId: string): Promise<Drive | null>;
  queue(sessionId: string): Promise<QueueRow[]>; // every status: a song that is playing is already "played"
  onAux(mixId: string, shuffle: boolean): Promise<void>;
  player(mixId: string, action: PlayerAction, what?: { song_id: string } | { item_id: string } | { on: boolean }): Promise<{ paused?: boolean }>;
  tick(): Promise<void>;
  queueAdd(mixId: string, songId: string): Promise<void>;
  queueMove(itemId: string, place: number): Promise<void>;
  queueRemove(itemId: string): Promise<void>;
  playlists(mixId: string): Promise<Playlist[]>;
  importSongs(mixId: string, source: { apple_link?: string; spotify_playlist_ids?: string[] }): Promise<ImportReply>;
  search(q: string): Promise<Track[]>;
  addSong(mixId: string, to: 'mix' | 'queue', track: Track): Promise<{ already?: boolean }>;
}

export class ServerError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

const NO_ANSWER = () => new ServerError('offline', "Couldn't reach sosu. Try again.");
const PAGE = 1000; // the database hands out at most this many rows at a time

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
      const tomi = people.find((p) => p.service === 'spotify');
      if (!me || !tomi) throw new ServerError('not_allowed', 'This account is not part of sosu.');
      const mixes = read(await client.from('mixes').select('id').eq('name', 'Car Mix').limit(1))!;
      if (!mixes.length) throw new ServerError('no_such_mix', 'There is no Car Mix yet.');
      return { me: { id, service: me.service as Service }, spotifyId: tomi.user_id, mixId: mixes[0].id };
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
      return rows.map((r) => ({
        id: r.id,
        trackId: r.spotify_track_id,
        title: r.title,
        artist: r.artist,
        seconds: Math.round((r.duration_ms ?? 0) / 1000),
        ownerId: r.owner_id,
        image: r.image_url ?? null,
      }));
    },

    async drive(mixId) {
      const row: any = read(await client.rpc('active_session', { p_mix: mixId }));
      if (!row) return null;
      return {
        sessionId: row.id,
        startedBy: row.started_by,
        device: row.device_name,
        isPlaying: row.is_playing,
        trackId: row.current_track_id,
        progressMs: row.progress_ms ?? 0,
        lookedAt: row.looked_at ?? null,
        shuffle: row.shuffle ?? false,
      };
    },

    async queue(sessionId) {
      const rows = read(await client.from('queue_items').select('*').eq('session_id', sessionId).order('position')) as any[];
      return rows.map((r) => ({
        id: r.id,
        trackId: r.spotify_track_id,
        title: r.title,
        artist: r.artist,
        seconds: Math.round((r.duration_ms ?? 0) / 1000),
        ownerId: r.owner_id,
        queuedBy: r.queued_by,
        status: r.status,
      }));
    },

    async onAux(mixId, shuffle) {
      await invoke('on-aux', { mix_id: mixId, shuffle });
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
    importSongs: (mixId, source) => invoke('import', { mix_id: mixId, ...source }),
    search: async (q) => (await invoke<{ results: Track[] }>('search', { q })).results,
    addSong: (mixId, to, track) => invoke('add-song', { mix_id: mixId, to, track }),
  };
}
