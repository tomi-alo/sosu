// Her phone picks from its own Apple Music playlists and sends their songs. The iPhone is faked here.
import { screen } from '@testing-library/react-native';
import { Linking } from 'react-native';
import type { AppleLibrary, LibrarySong } from '../modules/apple-player';
import { type ImportReply, ServerError } from '../server';
import { standInServer } from '../standIn';
import { choose, press, server, startApp, wait } from '../test-utils/helpers';

afterEach(() => jest.useRealTimers());

const song = (n: number): LibrarySong => ({ title: `Song ${n}`, artist: `Artist ${n}`, durationMs: 1000 * n });
const songsOf = (n: number) => Array.from({ length: n }, (_, i) => song(i + 1));
const many = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `id${i}`, name: `List ${i + 1}`, songs: i }));
const reply = (over: Partial<ImportReply> = {}): ImportReply => ({ sources: [{ source: 'x', ok: true }], added: 1, matched: 1, remaining: 0, unmatched: [], ...over });

function fakeLibrary() {
  return {
    authorize: jest.fn<Promise<boolean>, []>(async () => true),
    playlists: jest.fn<ReturnType<AppleLibrary['playlists']>, []>(async () => [{ id: 'a1', name: 'Road', songs: 2 }, { id: 'a2', name: 'Calm', songs: 1 }]),
    songs: jest.fn<Promise<LibrarySong[]>, [string]>(async () => songsOf(2)),
  };
}
const open = async (library: AppleLibrary | undefined, service: 'apple' | 'spotify' = 'apple', fake = standInServer({ service })) => {
  jest.useFakeTimers();
  await startApp(fake, undefined, library);
};
const lists = async () => {
  await press(screen.getByLabelText('Open menu'));
  await press(screen.getByLabelText('Our playlists'));
};
async function pick(...names: string[]) {
  for (const name of names) await press(screen.getByLabelText(name));
  await press(screen.getByText(`Import ${names.length} ${names.length === 1 ? 'playlist' : 'playlists'}`));
  await choose('Yes, import all');
}

test('her Apple Music playlists are listed, and permission is asked only when the page opens', async () => {
  const library = fakeLibrary();
  const fake = standInServer({ service: 'apple' });
  const spotify = jest.spyOn(fake, 'playlists');
  await open(library, 'apple', fake);
  expect(library.authorize).not.toHaveBeenCalled();
  await lists();
  expect(library.authorize).toHaveBeenCalled();
  expect(screen.getByLabelText('Road')).toBeTruthy();
  expect(screen.getByText('2 songs')).toBeTruthy();
  expect(spotify).not.toHaveBeenCalled();
});

test('a phone that cannot read the library keeps the paste box it had', async () => {
  await open(undefined);
  await lists();
  expect(screen.getByText('Her, from Apple Music')).toBeTruthy();
  expect(screen.getByPlaceholderText('Paste a playlist link')).toBeTruthy();
  expect(screen.queryByText('Your Apple Music')).toBeNull();
  expect(screen.queryByText('Apple Music link')).toBeNull();
});

test('his phone never touches an Apple Music library', async () => {
  const library = fakeLibrary();
  await open(library, 'spotify');
  await lists();
  expect(screen.getByLabelText('Drive')).toBeTruthy();
  expect(screen.queryByText('Your Apple Music')).toBeNull();
  expect(library.authorize).not.toHaveBeenCalled();
});

test('the paste box is the other side of the switch', async () => {
  await open(fakeLibrary());
  await lists();
  expect(screen.queryByPlaceholderText('Paste a playlist link')).toBeNull();
  await press(screen.getByText('Apple Music link'));
  expect(screen.getByPlaceholderText('Paste a playlist link')).toBeTruthy();
  expect(screen.queryByLabelText('Road')).toBeNull();
  await press(screen.getByText('Your Apple Music'));
  expect(screen.getByLabelText('Road')).toBeTruthy();
});

test('her ticks are blue', async () => {
  await open(fakeLibrary());
  await lists();
  await press(screen.getByLabelText('Road'));
  expect(screen.getByLabelText('Road').props.accessibilityState.checked).toBe(true);
  expect(screen.getByTestId('tick-a1')).toHaveStyle({ backgroundColor: '#8ad4f5' });
});

test('five playlists, and the rest behind Show more', async () => {
  const library = fakeLibrary();
  library.playlists.mockResolvedValue(many(8));
  await open(library);
  await lists();
  expect(screen.queryByLabelText('List 6')).toBeNull();
  await press(screen.getByText('Show 3 more'));
  expect(screen.getByLabelText('List 8')).toBeTruthy();
});

test('opening the page again shows the last list while the phone reads it anew', async () => {
  const library = fakeLibrary();
  await open(library);
  await lists();
  await press(screen.getByLabelText('Back'));
  library.playlists.mockImplementation(() => new Promise(() => {}));
  await press(screen.getByLabelText('Our playlists'));
  expect(screen.getByLabelText('Road')).toBeTruthy();
  expect(library.playlists).toHaveBeenCalledTimes(2);
});

test.each([
  ['fails', () => Promise.reject(new Error('MPMediaLibrary error 3'))],
  ['never answers', () => new Promise<never>(() => {})],
])('a library read that %s says so and can be tried again', async (_, broken) => {
  const library = fakeLibrary();
  library.playlists.mockImplementationOnce(broken);
  await open(library);
  await lists();
  await wait(20000);
  expect(screen.getByText("Couldn't read your Apple Music. Try again.")).toBeTruthy();
  await press(screen.getByText('Try again'));
  expect(screen.getByLabelText('Road')).toBeTruthy();
});

test('an empty library says so', async () => {
  const library = fakeLibrary();
  library.playlists.mockResolvedValue([]);
  await open(library);
  await lists();
  expect(screen.getByText('No playlists in your Apple Music yet')).toBeTruthy();
});

test('saying no offers Settings, and the link can still be pasted', async () => {
  const library = fakeLibrary();
  library.authorize.mockResolvedValue(false);
  const settings = jest.spyOn(Linking, 'openSettings').mockResolvedValue();
  await open(library);
  await lists();
  expect(screen.getByText('sosu needs permission to see your Apple Music playlists.')).toBeTruthy();
  expect(library.playlists).not.toHaveBeenCalled();
  await press(screen.getByText('Open Settings'));
  expect(settings).toHaveBeenCalled();
  await press(screen.getByText('Apple Music link'));
  expect(screen.getByPlaceholderText('Paste a playlist link')).toBeTruthy();
});

test('the songs are read once and sent whole with every batch and retry', async () => {
  const library = fakeLibrary();
  await open(library);
  const imports = jest.spyOn(server, 'importSongs')
    .mockResolvedValueOnce(reply({ remaining: 60 }))
    .mockRejectedValueOnce(new ServerError('offline', 'x'))
    .mockRejectedValueOnce(new ServerError('import_running', 'Wait.'))
    .mockResolvedValue(reply());
  await lists();
  await pick('Road');
  await wait(20000);
  expect(library.songs.mock.calls).toEqual([['a1']]);
  const sent = imports.mock.calls.map(([, body]) => body);
  expect(sent).toHaveLength(4);
  expect(sent[0]).toStrictEqual({
    name: 'Road',
    run_id: expect.stringMatching(/^[0-9a-f-]{36}$/),
    apple_playlist: { id: 'a1', songs: [{ title: 'Song 1', artist: 'Artist 1', duration_ms: 1000 }, { title: 'Song 2', artist: 'Artist 2', duration_ms: 2000 }] },
  });
  for (const body of sent) expect(body).toEqual(sent[0]);
  expect(screen.getByText('2 new')).toBeTruthy();
});

test.each([
  ['is gone', () => Promise.reject(new Error('no such playlist')), "Couldn't read this playlist from your iPhone. Try again."],
  ['never answers', () => new Promise<never>(() => {}), "Couldn't read this playlist from your iPhone. Try again."],
  ['is empty', async () => [], 'This playlist has no songs.'],
  ['is too long', async () => songsOf(2001), 'This playlist has more than 2000 songs, which is too many to import.'],
])('a playlist that %s is marked, and the next one still imports', async (_, first, sentence) => {
  const library = fakeLibrary();
  library.songs.mockImplementationOnce(first);
  await open(library);
  const imports = jest.spyOn(server, 'importSongs');
  await lists();
  await pick('Road', 'Calm');
  await wait(61000);
  expect(screen.getByText(sentence)).toBeTruthy();
  expect(imports.mock.calls.map(([, body]) => body.name)).toEqual(['Calm']);
  // nothing left busy: the next import is taken
  await pick('Road');
  expect(imports).toHaveBeenCalledTimes(2);
});

test('exactly 2000 songs is still imported', async () => {
  const library = fakeLibrary();
  library.songs.mockResolvedValue(songsOf(2000));
  await open(library);
  const imports = jest.spyOn(server, 'importSongs');
  await lists();
  await pick('Road');
  expect(imports.mock.calls[0][1].apple_playlist!.songs).toHaveLength(2000);
});

test('one odd song is tidied or left out, so the rest of the playlist still goes', async () => {
  const library = fakeLibrary();
  library.songs.mockResolvedValue([
    { title: 'Tab\tSong', artist: 'A', durationMs: 1000.6 },
    { title: '   ', artist: 'A', durationMs: 1000 },
    { title: 'No length', artist: 'A', durationMs: 0 },
    { title: `${'a'.repeat(299)}\u{1F3B5}`, artist: 'B', durationMs: 2000 },
  ]);
  const fake = standInServer({ service: 'apple' });
  const sent = jest.spyOn(fake, 'importSongs').mockResolvedValue(reply());
  await open(library, 'apple', fake);
  await lists();
  await pick('Road');
  expect(sent.mock.calls[0][1].apple_playlist!.songs).toEqual([
    { title: 'TabSong', artist: 'A', duration_ms: 1001 },
    { title: 'a'.repeat(299), artist: 'B', duration_ms: 2000 }, // never half a character
  ]);
});

test('an empty playlist cannot be ticked', async () => {
  const library = fakeLibrary();
  library.playlists.mockResolvedValue([{ id: 'e1', name: 'Empty', songs: 0 }]);
  await open(library);
  await lists();
  await press(screen.getByLabelText('Empty'));
  expect(screen.queryByText('Import 1 playlist')).toBeNull();
});

test('his playlist can still be ticked when Spotify leaves its count out', async () => {
  const fake = standInServer();
  jest.spyOn(fake, 'playlists').mockResolvedValue([{ id: 'p9', name: 'Uncounted', songs: 0 }]);
  await open(undefined, 'spotify', fake);
  await lists();
  await press(screen.getByLabelText('Uncounted'));
  expect(screen.getByText('Import 1 playlist')).toBeTruthy();
});
