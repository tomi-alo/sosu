// The real server layer, against a pretend supabase client.
import { supabaseServer } from '../server';

const rows = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => ({ id: `s${from + i}`, title: 't', artist: 'a', created_at: 'same' }));

function client(over: object) {
  return supabaseServer(over as never);
}
const table = (answer: (from: number, to: number) => object) => {
  const chain: any = { select: () => chain, eq: () => chain, order: () => chain, range: async (from: number, to: number) => answer(from, to) };
  return { from: () => chain };
};

test('more than 1000 songs all arrive once', async () => {
  const server = client(table((from, to) => ({ data: rows(from, Math.min(to + 1, 2300)), error: null })));
  const songs = await server.songs('m');
  expect(new Set(songs.map((s) => s.id)).size).toBe(2300);
});

test('a failed read is an error, never an empty Mix or no drive', async () => {
  const failed = { data: null, error: { message: 'fetch failed' } };
  await expect(client(table(() => failed)).songs('m')).rejects.toMatchObject({ code: 'offline' });
  await expect(client({ rpc: async () => failed }).drive('m')).rejects.toMatchObject({ code: 'offline' });
  expect(await client({ rpc: async () => ({ data: null, error: null }) }).drive('m')).toBeNull();
});

test('a server refusal keeps its code and sentence, and silence gets a plain one', async () => {
  const answer = (context: object) => client({ functions: { invoke: async () => ({ data: null, error: { context } }) } });
  await expect(answer({ json: async () => ({ error: { code: 'no_device', message: 'Open Spotify.' } }) }).onAux('m', false)).rejects.toMatchObject({ code: 'no_device', message: 'Open Spotify.' });
  await expect(answer({}).onAux('m', false)).rejects.toMatchObject({ code: 'offline' });
});

test('each call sends the names the server expects', async () => {
  const sent: unknown[] = [];
  const server = client({
    functions: { invoke: async (name: string, options: { body: object }) => (sent.push([name, options.body]), { data: {}, error: null }) },
    rpc: async (name: string, args: object) => (sent.push([name, args]), { data: null, error: null }),
  });
  await server.onAux('m', false);
  await server.player('m', 'play', { song_id: 's' });
  await server.queueAdd('m', 's');
  await server.queueMove('q', 2);
  await server.queueRemove('q');
  await server.importSongs('m', { spotify_playlist_ids: ['p'], name: 'Drive', run_id: 'r' });
  expect(sent).toEqual([
    ['on-aux', { mix_id: 'm', shuffle: false }],
    ['player', { mix_id: 'm', action: 'play', song_id: 's' }],
    ['queue_add', { p_mix: 'm', p_song: 's' }],
    ['queue_move', { p_item: 'q', p_place: 2 }],
    ['queue_remove', { p_item: 'q' }],
    ['import', { mix_id: 'm', spotify_playlist_ids: ['p'], name: 'Drive', run_id: 'r' }],
  ]);
});

test('only matched songs are asked for', async () => {
  const asked: unknown[] = [];
  const chain: any = { select: () => chain, eq: (...args: unknown[]) => (asked.push(args), chain), order: () => chain, range: async () => ({ data: [], error: null }) };
  await client({ from: () => chain }).songs('m');
  expect(asked).toContainEqual(['match_status', 'matched']);
});

test('home knows who is who', async () => {
  const answers: Record<string, unknown> = { people: [{ user_id: 'h', service: 'apple' }, { user_id: 't', service: 'spotify' }], mixes: [{ id: 'm' }] };
  const from = (name: string) => {
    const chain: any = { select: () => chain, eq: () => chain, limit: () => chain, then: (done: (reply: object) => void) => done({ data: answers[name], error: null }) };
    return chain;
  };
  const home = await client({ auth: { getSession: async () => ({ data: { session: { user: { id: 'h' } } }, error: null }) }, from }).home();
  expect(home).toEqual({ me: { id: 'h', service: 'apple' }, spotifyId: 't' });
});

test('home works when there are no Mixes at all', async () => {
  const answers: Record<string, unknown> = { people: [{ user_id: 't', service: 'spotify' }], mixes: [] };
  const from = (name: string) => {
    const chain: any = { select: () => chain, eq: () => chain, limit: () => chain, then: (done: (reply: object) => void) => done({ data: answers[name], error: null }) };
    return chain;
  };
  await expect(client({ auth: { getSession: async () => ({ data: { session: { user: { id: 't' } } }, error: null }) }, from }).home()).resolves.toBeTruthy();
});

test('history is the newest 50 imports of this Mix, each with its songs', async () => {
  const asked: unknown[] = [];
  const row = { id: 'i', kind: 'link', source: 'l', name: 'n', created_at: 'then', songs: [{ title: 't', artist: 'a', image_url: null, match_status: 'matched' }] };
  const chain: any = {
    select: (...args: unknown[]) => (asked.push(['select', ...args]), chain),
    eq: (...args: unknown[]) => (asked.push(['eq', ...args]), chain),
    order: (...args: unknown[]) => (asked.push(['order', ...args]), chain),
    limit: (...args: unknown[]) => (asked.push(['limit', ...args]), chain),
    then: (done: (reply: object) => void) => done({ data: [row], error: null }),
  };
  const got = await client({ from: (name: string) => (asked.push(['from', name]), chain) }).imports('m');
  expect(got).toEqual([{ id: 'i', kind: 'link', source: 'l', name: 'n', at: 'then', songs: [{ title: 't', artist: 'a', image: null, status: 'matched' }] }]);
  expect(asked).toEqual([
    ['from', 'imports'],
    ['select', 'id, kind, source, name, created_at, songs:mix_songs(title, artist, image_url, match_status)'],
    ['eq', 'mix_id', 'm'],
    ['order', 'created_at', { ascending: false }],
    ['order', 'position', { referencedTable: 'songs' }],
    ['limit', 50],
  ]);
});

test('a history table that is not there yet is an error, never an empty history', async () => {
  const chain: any = { select: () => chain, eq: () => chain, order: () => chain, limit: () => chain, then: (done: (reply: object) => void) => done({ data: null, error: { code: 'PGRST205', message: 'no table' } }) };
  await expect(client({ from: () => chain }).imports('m')).rejects.toMatchObject({ code: 'offline' });
});

test('each Mix comes with the number of songs it shows', async () => {
  const asked: unknown[] = [];
  const row = { id: 'm', name: 'Car Mix', description: '', photo_path: null, mix_songs: [{ count: 351 }] };
  const chain: any = {
    select: (...args: unknown[]) => (asked.push(['select', ...args]), chain),
    eq: (...args: unknown[]) => (asked.push(['eq', ...args]), chain),
    is: (...args: unknown[]) => (asked.push(['is', ...args]), chain),
    order: () => chain,
    then: (done: (reply: object) => void) => done({ data: [row], error: null }),
  };
  expect(await client({ from: () => chain }).mixes()).toEqual([{ id: 'm', name: 'Car Mix', description: '', photoPath: null, songs: 351 }]);
  expect(asked).toEqual([
    ['select', 'id, name, description, photo_path, mix_songs(count)'],
    ['eq', 'mix_songs.match_status', 'matched'],
    ['is', 'mix_songs.removed_at', null],
  ]);
});

test('a playlist is opened by id, and ticked songs are sent as only', async () => {
  const sent: unknown[] = [];
  const songs = [{ id: 't', title: 'x', artist: 'y', isrc: null, seconds: 1, image: null }];
  const server = client({ functions: { invoke: async (name: string, options: { body: object }) => (sent.push([name, options.body]), { data: { songs }, error: null }) } });
  expect(await server.playlistSongs('m', 'p')).toEqual(songs);
  expect(sent).toEqual([['import', { action: 'songs', mix_id: 'm', playlist_id: 'p' }]]);
});

test('what is in a Mix is every song not removed, matched or not, however many', async () => {
  const asked: unknown[] = [];
  const chain: any = {
    select: (...args: unknown[]) => (asked.push(['select', ...args]), chain),
    eq: (...args: unknown[]) => (asked.push(['eq', ...args]), chain),
    is: (...args: unknown[]) => (asked.push(['is', ...args]), chain),
    order: () => chain,
    range: async (from: number, to: number) => ({ data: rows(from, Math.min(to + 1, 1200)).map((r) => ({ title: r.title, artist: r.artist, isrc: null })), error: null }),
  };
  const got = await client({ from: () => chain }).mixKeys('m');
  expect(got).toHaveLength(1200);
  expect(got[0]).toEqual({ title: 't', artist: 'a', isrc: null });
  expect(asked.slice(0, 3)).toEqual([['select', 'title, artist, isrc'], ['eq', 'mix_id', 'm'], ['is', 'removed_at', null]]);
});

test('what has been imported is read with the names the app uses', async () => {
  const asked: unknown[] = [];
  const row = { source: 'p1', kind: 'spotify', name: 'Drive', person_id: 'u', picked: true, songs: 1, total: 3 };
  const server = client({ rpc: async (name: string, args: object) => (asked.push([name, args]), { data: [row], error: null }) });
  expect(await server.importedSources('m')).toEqual([{ source: 'p1', kind: 'spotify', name: 'Drive', personId: 'u', picked: true, songs: 1, total: 3 }]);
  expect(asked).toEqual([['imported_sources', { p_mix: 'm' }]]);
});

test('undo names the import, and the states say which lines can be undone', async () => {
  const asked: unknown[] = [];
  const server = client({
    functions: { invoke: async (name: string, options: object) => (asked.push([name, options]), { data: { removed: 1, blocked: [] }, error: null }) },
    rpc: async (name: string, args: object) => (asked.push([name, args]), { data: [{ id: 'i', can_undo: true, undone: false }], error: null }),
  });
  expect(await server.undoImport('m', 'i')).toEqual({ removed: 1, blocked: [] });
  expect(await server.importStates('m')).toEqual([{ id: 'i', canUndo: true, undone: false }]);
  expect(asked).toEqual([['import', { body: { mix_id: 'm', undo: 'i' } }], ['import_states', { p_mix: 'm' }]]);
});

test('a link is listed by the server from the link itself', async () => {
  const asked: unknown[] = [];
  const client = { functions: { invoke: async (...args: unknown[]) => (asked.push(args), { data: { songs: [] }, error: null }) } };
  expect(await supabaseServer(client as never).linkSongs('m', 'https://music.apple.com/x')).toEqual({ songs: [] });
  expect(asked).toEqual([['import', { body: { action: 'songs', mix_id: 'm', apple_link: 'https://music.apple.com/x' } }]]);
});
