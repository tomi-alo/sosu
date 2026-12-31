// Her phone: covers for the playlists and songs of her own library, read from the iPhone.
import { screen, within } from '@testing-library/react-native';
import type { AppleLibrary } from '../modules/apple-player';
import { standInServer } from '../standIn';
import { press, startApp, wait } from '../test-utils/helpers';

afterEach(() => jest.useRealTimers());

const songs = Array.from({ length: 200 }, (_, n) => ({ id: `s${n}`, title: `Song ${n}`, artist: 'Band', durationMs: 200000 }));
const basic: AppleLibrary = {
  authorize: async () => true,
  playlists: async () => [
    { id: '1', name: 'jazzy', songs: 200 },
    { id: '2', name: 'drive', songs: 3 },
    { id: '3', name: 'W', songs: 0 },
  ],
  songs: async () => songs,
};
async function open(library: AppleLibrary) {
  const fake = standInServer({ service: 'apple' });
  const imports = jest.spyOn(fake, 'importSongs').mockResolvedValue({ sources: [{ source: 'apple', ok: true }], added: 1, matched: 1, remaining: 0, unmatched: [] });
  jest.useFakeTimers();
  await startApp(fake, undefined, library);
  await press(screen.getByLabelText('Open menu'));
  await press(screen.getByLabelText('Our playlists'));
  await wait(500);
  return imports;
}
async function openJazzy(library: AppleLibrary) {
  const imports = await open(library);
  await press(screen.getByLabelText('Open jazzy'));
  await wait(500);
  return imports;
}
const row = (n: number) => within(screen.getByLabelText(`Song ${n}, Band`));

test('her songs show their covers, and one without a cover shows the note', async () => {
  await openJazzy({ ...basic, songCovers: async (ids) => Object.fromEntries(ids.filter((id) => id !== 's1').map((id) => [id, `file:///c/${id}.jpg`])) });
  expect(row(0).getByTestId('song-cover').props.source).toEqual({ uri: 'file:///c/s0.jpg' });
  expect(row(0).queryByTestId('no-art')).toBeNull();
  expect(row(1).getByTestId('no-art')).toBeTruthy();
  expect(row(1).queryByTestId('song-cover')).toBeNull();
});

test('only the rows near the screen ask for a cover, and each asks once', async () => {
  const songCovers = jest.fn(async (_ids: string[]) => ({}));
  await openJazzy({ ...basic, songCovers });
  await press(screen.getByLabelText('Song 2, Band'));
  await wait(500);
  const asked = songCovers.mock.calls.flatMap(([ids]) => ids);
  expect(asked).toContain('s0');
  expect(asked.length).toBeLessThan(100);
  expect(new Set(asked).size).toBe(asked.length);
});

test('songs can be ticked while covers are loading, and the import sends what it always did', async () => {
  const imports = await openJazzy({ ...basic, songCovers: () => new Promise(() => {}) });
  await press(screen.getByLabelText('Song 2, Band'));
  expect(screen.getByLabelText('Song 2, Band').props.accessibilityState.checked).toBe(true);
  await press(screen.getByText('Import 1 song'));
  await wait(500);
  expect(imports.mock.calls[0][1].apple_playlist).toStrictEqual({ id: '1', picked: true, songs: [{ title: 'Song 2', artist: 'Band', duration_ms: 200000 }] });
});

test('covers that cannot be read leave the notes, and nothing breaks', async () => {
  await openJazzy({ ...basic, songCovers: async () => Promise.reject(new Error('no')), playlistCovers: async () => Promise.reject(new Error('no')) });
  expect(row(0).getByTestId('no-art')).toBeTruthy();
});

test('a playlist shows its real cover, else its first song’s, else the note', async () => {
  await open({
    ...basic,
    playlistCovers: async () => [
      { id: '1', artId: 'k1', cover: 'file:///c/1.jpg' },
      { id: '2', artId: null, cover: 'file:///c/2.jpg' },
      { id: '3', artId: null, cover: null },
    ],
  });
  const list = (name: string) => within(screen.getByLabelText(`Open ${name}`));
  expect(list('jazzy').getByTestId('playlist-art-1').props.playlistId).toBe('k1');
  expect(list('jazzy').queryByTestId('playlist-cover-1')).toBeNull();
  expect(list('drive').getByTestId('playlist-cover-2').props.source).toEqual({ uri: 'file:///c/2.jpg' });
  expect(list('W').getByTestId('no-art')).toBeTruthy();
});

test('a build without covers shows notes everywhere', async () => {
  await openJazzy(basic);
  expect(row(0).getByTestId('no-art')).toBeTruthy();
});

test('her playlists can be used before their covers arrive', async () => {
  await openJazzy({ ...basic, playlistCovers: () => new Promise(() => {}) });
  expect(screen.getByLabelText('Song 0, Band')).toBeTruthy();
});

test('the temporary cover check is gone', async () => {
  await open({ ...basic, coverCheck: async () => [] } as AppleLibrary);
  expect(screen.queryByText('Check covers (test build)')).toBeNull();
});
