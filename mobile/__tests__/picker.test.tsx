// Tapping a playlist's name opens its songs, to tick some of them instead of bringing in all of it.
import { act, fireEvent, screen } from '@testing-library/react-native';
import { State } from 'react-native-gesture-handler';
import { fireGestureHandler, getByGestureTestId } from 'react-native-gesture-handler/jest-utils';
import type { AppleLibrary, LibrarySong } from '../modules/apple-player';
import { type ImportReply, type PlaylistSong, ServerError } from '../server';
import { standInServer } from '../standIn';
import { press, server, startApp, wait } from '../test-utils/helpers';

afterEach(() => jest.useRealTimers());

const track = (id: string, title: string, artist: string, isrc: string | null = null): PlaylistSong => ({ id, title, artist, isrc, seconds: 200, image: null });
const reply = (over: Partial<ImportReply> = {}): ImportReply => ({ sources: [{ source: 'x', ok: true }], added: 1, matched: 1, remaining: 0, unmatched: [], ...over });
const DRIVE = [
  track('a', 'Great Guy (Remaster)', 'Somebody Else', 'SAME'), // same recording, under other words
  track('b', 'ESSENCE', 'wizkid'), // same words, other case
  track('c', 'Essence', 'Tems'), // same title, someone else
  track('d', 'Déjà Vu', 'Beyoncé'),
  track('e', 'Peru', 'Fireboy DML', 'NEW'),
];
const MIX = [
  { title: 'Great Guy', artist: 'Asake', isrc: 'SAME' },
  { title: 'Essence', artist: 'Wizkid', isrc: null },
  { title: 'Deja Vu', artist: 'Beyonce', isrc: null }, // accents make it another song
];

function his(songs = DRIVE, mix = MIX) {
  const fake = standInServer();
  jest.spyOn(fake, 'playlistSongs').mockResolvedValue(songs);
  jest.spyOn(fake, 'mixKeys').mockResolvedValue(mix);
  return fake;
}
async function open(fake = his(), library?: AppleLibrary) {
  jest.useFakeTimers();
  await startApp(fake, undefined, library);
  await press(screen.getByLabelText('Open menu'));
  await press(screen.getByLabelText('Our playlists'));
}
const openPlaylist = (name = 'Drive') => press(screen.getByLabelText(`Open ${name}`));
const box = (label: string) => screen.getByLabelText(label);
const state = (label: string) => box(label).props.accessibilityState;
const type = async (words: string) => {
  await fireEvent.changeText(screen.getByPlaceholderText('Search this playlist'), words);
  await wait(10);
};

test('tapping the name opens the songs, and the circle still picks the whole playlist', async () => {
  await open();
  await press(box('Drive'));
  expect(screen.getByText('Import 1 playlist')).toBeTruthy();
  expect(screen.queryByPlaceholderText('Search this playlist')).toBeNull();
  await openPlaylist();
  expect(screen.getByText('Drive')).toBeTruthy();
  expect(screen.getByText('5 songs · 2 in Mix · 0 ticked')).toBeTruthy();
  expect(server.playlistSongs).toHaveBeenCalledWith('mix', 'p1');
  expect(server.mixKeys).toHaveBeenCalledWith('mix');
});

test('back returns to the playlists with the ticked one still ticked', async () => {
  await open();
  await press(box('Gym'));
  await openPlaylist();
  await press(screen.getByLabelText('Back'));
  expect(state('Gym').checked).toBe(true);
  expect(screen.getByText('Songs go into Car Mix')).toBeTruthy();
});

test('a song already in the Mix says so and cannot be ticked', async () => {
  await open();
  await openPlaylist();
  expect(screen.getAllByText('in Mix')).toHaveLength(2);
  for (const label of ['Great Guy (Remaster), Somebody Else', 'ESSENCE, wizkid']) {
    expect(state(label).disabled).toBe(true);
    await press(box(label));
  }
  expect(screen.getByText('5 songs · 2 in Mix · 0 ticked')).toBeTruthy();
  await press(box('Essence, Tems'));
  await press(box('Déjà Vu, Beyoncé'));
  expect(screen.getByText('5 songs · 2 in Mix · 2 ticked')).toBeTruthy();
});

test('only the ticked songs are imported, and every batch and retry carries the same ones', async () => {
  await open();
  const imports = jest.spyOn(server, 'importSongs')
    .mockResolvedValueOnce(reply({ remaining: 60 }))
    .mockRejectedValueOnce(new ServerError('offline', 'x'))
    .mockResolvedValue(reply());
  await openPlaylist();
  expect(screen.queryByText(/^Import \d/)).toBeNull();
  await press(box('Essence, Tems'));
  expect(screen.getByText('Import 1 song')).toBeTruthy();
  await press(box('Peru, Fireboy DML'));
  await press(screen.getByText('Import 2 songs'));
  await wait(20000);
  const sent = imports.mock.calls.map(([, body]) => body);
  expect(sent).toHaveLength(3);
  expect(sent[0]).toStrictEqual({ name: 'Drive', spotify_playlist_ids: ['p1'], only: ['c', 'e'], run_id: expect.any(String) });
  for (const body of sent) expect(body).toEqual(sent[0]);
  expect(screen.getByText('2 new')).toBeTruthy(); // back on the list, watching it come in
});

test('All ticks every song not already in the Mix', async () => {
  await open();
  const imports = jest.spyOn(server, 'importSongs');
  await openPlaylist();
  await press(screen.getByText('All 3'));
  expect(screen.getByText('5 songs · 2 in Mix · 3 ticked')).toBeTruthy();
  await press(screen.getByText('Import 3 songs'));
  expect(imports.mock.calls[0][1].only).toEqual(['c', 'd', 'e']);
});

test('search ignores accents and case, and hidden ticks are still imported', async () => {
  await open();
  const imports = jest.spyOn(server, 'importSongs');
  await openPlaylist();
  await press(box('Peru, Fireboy DML'));
  await type('DEJA beyonce');
  expect(screen.getByLabelText('Déjà Vu, Beyoncé')).toBeTruthy();
  expect(screen.queryByLabelText('Peru, Fireboy DML')).toBeNull();
  await press(box('Déjà Vu, Beyoncé'));
  await type('zzz');
  expect(screen.getByText('5 songs · 2 in Mix · 2 ticked')).toBeTruthy();
  await press(screen.getByText('Import 2 songs'));
  expect(imports.mock.calls[0][1].only).toEqual(['d', 'e']);
});

test('a playlist that will not load says why and can be tried again', async () => {
  const fake = his();
  jest.spyOn(fake, 'mixKeys').mockRejectedValueOnce(new ServerError('offline', "Couldn't reach sosu. Try again."));
  await open(fake);
  await openPlaylist();
  expect(screen.getByText("Couldn't reach sosu. Try again.")).toBeTruthy();
  expect(screen.queryByLabelText('Peru, Fireboy DML')).toBeNull(); // never tickable without knowing what is in the Mix
  await press(screen.getByText('Try again'));
  expect(screen.getByLabelText('Peru, Fireboy DML')).toBeTruthy();
});

const song = (n: number): LibrarySong => ({ title: `Song ${n}`, artist: `Artist ${n}`, durationMs: 1000 * n });
function hers(songs: LibrarySong[], mix: { title: string; artist: string; isrc: null }[] = []) {
  const library = {
    authorize: jest.fn(async () => true),
    playlists: jest.fn(async () => [{ id: 'a1', name: 'Road', songs: songs.length }]),
    songs: jest.fn(async () => songs),
  };
  const fake = standInServer({ service: 'apple' });
  jest.spyOn(fake, 'mixKeys').mockResolvedValue(mix);
  return { library, fake };
}

test('she sends only the ticked songs, marked as picked, the same on every call', async () => {
  const { library, fake } = hers([song(1), song(2), song(3)], [{ title: 'song 1', artist: 'ARTIST 1', isrc: null }]);
  const imports = jest.spyOn(fake, 'importSongs').mockResolvedValueOnce(reply({ remaining: 5 })).mockResolvedValue(reply());
  await open(fake, library);
  await openPlaylist('Road');
  expect(screen.getByText('3 songs · 1 in Mix · 0 ticked')).toBeTruthy();
  await press(box('Song 3, Artist 3'));
  await press(screen.getByText('Import 1 song'));
  expect(imports).toHaveBeenCalledTimes(2);
  expect(imports.mock.calls[0][1]).toStrictEqual({
    name: 'Road',
    run_id: expect.any(String),
    apple_playlist: { id: 'a1', picked: true, songs: [{ title: 'Song 3', artist: 'Artist 3', duration_ms: 3000 }] },
  });
  expect(imports.mock.calls[1][1]).toEqual(imports.mock.calls[0][1]);
  expect(library.songs).toHaveBeenCalledTimes(1);
});

test('a playlist too long to import whole still allows a small pick', async () => {
  const { library, fake } = hers(Array.from({ length: 2001 }, (_, i) => song(i + 1)));
  const imports = jest.spyOn(fake, 'importSongs');
  await open(fake, library);
  await openPlaylist('Road');
  await press(box('Song 1, Artist 1'));
  await press(screen.getByText('Import 1 song'));
  expect(imports.mock.calls[0][1].apple_playlist!.songs).toHaveLength(1);
});

test('ticking more than the server takes is said plainly and nothing is sent', async () => {
  const { library, fake } = hers(Array.from({ length: 2001 }, (_, i) => song(i + 1)));
  const imports = jest.spyOn(fake, 'importSongs');
  await open(fake, library);
  await openPlaylist('Road');
  await press(screen.getByText('All 2001'));
  await press(screen.getByText('Import 2001 songs'));
  expect(screen.getByText('More than 2000 songs are ticked, which is too many to import at once.')).toBeTruthy();
  expect(imports).not.toHaveBeenCalled();
});

test('swiping a playlist away goes back to the playlists, not the menu', async () => {
  await open();
  await openPlaylist();
  await act(async () => {
    fireGestureHandler(getByGestureTestId('songs-swipe'), [{ state: State.BEGAN }, { state: State.ACTIVE, translationX: 0 }, { translationX: 120 }, { state: State.END, translationX: 120 }]);
  });
  await wait(900);
  expect(screen.getByText('Songs go into Car Mix')).toBeTruthy();
});

test('ticks on whole playlists are dropped once you leave for the menu', async () => {
  await open();
  await press(box('Gym'));
  await press(screen.getByLabelText('Back'));
  await press(screen.getByLabelText('Our playlists'));
  expect(state('Gym').checked).toBe(false);
});
