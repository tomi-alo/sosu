// The app half of bugs found by reading the code paths.
import { act, renderHook } from '@testing-library/react-native';
import { type ImportReply, supabaseServer } from '../server';
import { standInServer } from '../standIn';
import { useImport } from '../useImport';

// records every call; `functions` decides how the server functions answer
function recording(added: boolean, functions: () => Promise<{ data: unknown; error: unknown }> = async () => ({ data: {}, error: null })) {
  const sent: unknown[] = [];
  const server = supabaseServer({
    functions: { invoke: async (name: string, options: { body: object }) => (sent.push([name, options.body]), functions()) },
    rpc: async (name: string, args: object) => (sent.push([name, args]), { data: added, error: null }),
  } as never);
  return { sent, server };
}

test('a song added to another Mix gets that Mix synced', async () => {
  const { sent, server } = recording(true);
  expect(await server.addToMix('s', 'other')).toBe(true);
  expect(sent).toEqual([
    ['mix_add_song', { p_song: 's', p_mix: 'other' }],
    ['add-song', { mix_id: 'other', to: 'sync' }],
  ]);
});

test('a song already there asks for nothing, and a failed sync does not fail the add', async () => {
  const there = recording(false);
  expect(await there.server.addToMix('s', 'other')).toBe(false);
  expect(there.sent).toHaveLength(1);
  const down = recording(true, async () => ({ data: null, error: { context: {} } }));
  expect(await down.server.addToMix('s', 'other')).toBe(true);
});

test('the tapped song goes with "on aux"', async () => {
  const { sent, server } = recording(true);
  await server.onAux('m', false, false, 's');
  expect(sent).toEqual([['on-aux', { mix_id: 'm', shuffle: false, song_id: 's' }]]);
});

test('the pretend server starts at the tapped song too', async () => {
  const fake = standInServer({ service: 'her' as never });
  expect(await fake.onAux('mix', false, false, 's3')).toEqual({ started_song: true });
  expect(fake.state.drive!.trackId).toBe('t3');
});

const imported = async (reply: Partial<ImportReply>) => {
  const fake = standInServer();
  jest.spyOn(fake, 'importSongs').mockResolvedValue({ sources: [{ source: 'x', ok: true }], added: 0, matched: 0, remaining: 0, unmatched: [], ...reply });
  const { result } = await renderHook(() => useImport(fake, 'mix', () => {}));
  await act(() => result.current.run([{ name: 'Drive', spotify_playlist_ids: ['p1'] }]));
  return result.current.lines[0].note;
};

test('an import shows what its run brought in, not only what the replies that arrived said', async () => {
  expect(await imported({ added: 0, run_added: 3 })).toBe('3 new');
});

test('with an older server it still adds up the replies', async () => {
  expect(await imported({ added: 2 })).toBe('2 new');
});
