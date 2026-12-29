// Removing many songs, and "added by hand", on the app's side of the contract.
import { supabaseServer } from '../server';
import { manySongs, standInServer } from '../standIn';

test('many ids go to remove-song in one call', async () => {
  const sent: unknown[] = [];
  const server = supabaseServer({
    functions: { invoke: async (name: string, options: { body: object }) => (sent.push([name, options.body]), { data: {}, error: null }) },
  } as never);
  const ids = manySongs(500).map((s) => s.id);
  await server.removeSongs(ids);
  expect(sent).toEqual([['remove-song', { song_ids: ids }]]);
});

test('byHand is read, and is false on a database without the column', async () => {
  const chain: any = {
    select: () => chain,
    eq: () => chain,
    order: () => chain,
    range: async () => ({ data: [{ id: 'a', by_hand: true }, { id: 'b', by_hand: false }, { id: 'c' }], error: null }),
  };
  const songs = await supabaseServer({ from: () => chain } as never).songs('m');
  expect(songs.map((s) => s.byHand)).toEqual([true, false, false]);
});

test('the pretend server can start with 500 songs and remove many of them', async () => {
  const server = standInServer({ songs: manySongs(500) });
  const all = await server.songs('mix');
  expect(new Set(all.map((s) => s.id)).size).toBe(500);
  expect(new Set(all.map((s) => s.trackId)).size).toBe(500);
  await server.removeSongs(all.slice(0, 499).map((s) => s.id));
  expect((await server.songs('mix')).map((s) => s.id)).toEqual([all[499].id]);
  expect(server.state.calls).toEqual([`removeSongs ${all.slice(0, 499).map((s) => s.id).join(' ')}`]);
  await expect(server.removeSongs([all[499].id, 'nowhere'])).rejects.toMatchObject({ code: 'bad_request' });
  expect(await server.songs('mix')).toHaveLength(1);
});

test('a song added by search is by hand, and so is one a playlist had already brought in', async () => {
  const server = standInServer();
  expect((await server.songs('mix')).every((s) => !s.byHand)).toBe(true);
  const [found] = await server.search('New');
  expect(await server.addSong('mix', 'mix', found)).toEqual({ already: false });
  expect((await server.songs('mix')).at(-1)).toMatchObject({ trackId: 'found', title: 'New song', byHand: true });
  expect(await server.addSong('mix', 'mix', found)).toEqual({ already: true });

  const there = (await server.songs('mix'))[0];
  await server.addSong('mix', 'mix', { ...found, spotify_track_id: there.trackId });
  expect((await server.songs('mix'))[0].byHand).toBe(true);
});

test('a copy into another Mix is by hand, and leaves the first one as it was', async () => {
  const server = standInServer();
  await server.addToMix('s1', 'other');
  expect((await server.songs('other'))[0].byHand).toBe(true);
  expect((await server.songs('mix'))[0].byHand).toBe(false);
});
