import { trialServer } from '../standIn';

test('a playlist to try has songs already in the Mix and songs that are not', async () => {
  const server = trialServer();
  const inMix = new Set((await server.mixKeys('mix')).map((song) => song.isrc));
  for (const list of await server.playlists('mix')) {
    const songs = await server.playlistSongs('mix', list.id);
    const there = songs.filter((song) => inMix.has(song.isrc)).length;
    expect(songs).toHaveLength(list.songs);
    expect(there).toBeGreaterThan(0);
    expect(there).toBeLessThan(songs.length);
  }
});
