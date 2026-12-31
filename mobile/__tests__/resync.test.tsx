// An imported playlist can be brought up to date: all of it, or only the songs picked from it.
import { fireEvent, screen } from '@testing-library/react-native';
import type { AppleLibrary, LibrarySong } from '../modules/apple-player';
import { type ImportedSource, type ImportReply, ServerError } from '../server';
import { standInServer } from '../standIn';
import { choose, press, server, startApp, wait } from '../test-utils/helpers';

afterEach(() => jest.useRealTimers());

const reply = (over: Partial<ImportReply> = {}): ImportReply => ({ sources: [{ source: 'x', ok: true }], added: 2, run_added: 2, removed: 1, matched: 1, remaining: 0, unmatched: [], ...over });
const source = (over: Partial<ImportedSource> = {}): ImportedSource => ({ source: 'p1', kind: 'spotify', name: 'Drive', personId: 'tomi', picked: false, songs: 2, total: 2, ...over });
const PICKED_GYM = source({ source: 'p2', name: 'Gym', picked: true, songs: 1, total: 3 });

async function open(sources: ImportedSource[], fake = standInServer(), library?: AppleLibrary) {
  jest.spyOn(fake, 'importedSources').mockResolvedValue(sources);
  jest.useFakeTimers();
  await startApp(fake, undefined, library);
  await press(screen.getByLabelText('Open menu'));
  await press(screen.getByLabelText('Our playlists'));
}
const resync = (name: string) => press(screen.getByLabelText(`Resync ${name}`));

test('imported playlists offer Resync in place of the tick, and picked ones say how many', async () => {
  await open([PICKED_GYM]);
  expect(screen.getByLabelText('Resync Gym')).toBeTruthy();
  expect(screen.queryByLabelText('Gym')).toBeNull(); // no tick box
  expect(screen.getByText('1 of 3 picked')).toBeTruthy();
  expect(screen.getByLabelText('Drive').props.accessibilityState.checked).toBe(false);
  expect(screen.queryByLabelText('Resync Drive')).toBeNull();
  expect(screen.getByLabelText('Open Gym')).toBeTruthy(); // more can still be picked
});

test('a whole playlist resyncs at once, the same run on every call, and says what changed', async () => {
  await open([source()]);
  const calls = jest.spyOn(server, 'importSongs')
    .mockResolvedValueOnce(reply({ remaining: 60 }))
    .mockRejectedValueOnce(new ServerError('offline', 'x'))
    .mockResolvedValue(reply());
  await resync('Drive');
  await wait(20000);
  const sent = calls.mock.calls.map(([, body]) => body);
  expect(sent).toHaveLength(3);
  expect(sent[0]).toStrictEqual({ run_id: expect.any(String), resync: { source: 'p1', mode: 'all' } });
  for (const body of sent) expect(body).toEqual(sent[0]);
  expect(screen.getByText('2 added · 1 removed')).toBeTruthy();
});

test('My picks runs at once', async () => {
  await open([PICKED_GYM]);
  const calls = jest.spyOn(server, 'importSongs').mockResolvedValue(reply());
  await resync('Gym');
  expect(calls).not.toHaveBeenCalled();
  await choose('My picks');
  await wait(900);
  expect(calls.mock.calls[0][1]).toStrictEqual({ run_id: expect.any(String), resync: { source: 'p2', mode: 'picks' } });
});

test('All asks first, and only a yes sends it', async () => {
  await open([PICKED_GYM]);
  const calls = jest.spyOn(server, 'importSongs').mockResolvedValue(reply());
  await resync('Gym');
  await choose('All 3 songs');
  await wait(900);
  expect(screen.getByText('Import all 3 songs?')).toBeTruthy();
  await choose('Cancel');
  await wait(900);
  expect(calls).not.toHaveBeenCalled();
  await resync('Gym');
  await choose('All 3 songs');
  await wait(900);
  expect(calls).not.toHaveBeenCalled();
  await choose('Yes, import all');
  await wait(900);
  expect(calls.mock.calls.map(([, body]) => body.resync)).toEqual([{ source: 'p2', mode: 'all' }]);
});

test('a second tap while it runs sends nothing more', async () => {
  await open([source()]);
  const calls = jest.spyOn(server, 'importSongs').mockReturnValue(new Promise(() => {}));
  await fireEvent.press(screen.getByLabelText('Resync Drive'));
  await fireEvent.press(screen.getByLabelText('Resync Drive'));
  await wait(900);
  expect(calls).toHaveBeenCalledTimes(1);
});

const song = (title: string): LibrarySong => ({ title, artist: 'Artist', durationMs: 1000 });
function hers(songs: () => Promise<LibrarySong[]>) {
  return {
    authorize: jest.fn(async () => true),
    playlists: jest.fn(async () => [{ id: 'a1', name: 'Road', songs: 2 }]),
    songs: jest.fn(songs),
  };
}
const ROAD = source({ source: 'library:a1', kind: 'library', name: 'Road', personId: 'her' });

test('her resync sends the whole playlist as it is now, counting the songs it cannot send', async () => {
  const library = hers(async () => [song('One'), song('')]);
  await open([ROAD], standInServer({ service: 'apple' }), library);
  const calls = jest.spyOn(server, 'importSongs').mockResolvedValue(reply());
  await resync('Road');
  expect(calls.mock.calls[0][1]).toStrictEqual({
    run_id: expect.any(String),
    resync: { source: 'library:a1', mode: 'all' },
    apple_playlist: { id: 'a1', total: 2, songs: [{ title: 'One', artist: 'Artist', duration_ms: 1000 }] },
  });
});

test('when her playlist cannot be read, nothing is sent', async () => {
  const library = hers(() => Promise.reject(new Error('gone')));
  await open([ROAD], standInServer({ service: 'apple' }), library);
  const calls = jest.spyOn(server, 'importSongs');
  await resync('Road');
  expect(calls).not.toHaveBeenCalled();
  expect(screen.getByText("Couldn't read this playlist from your iPhone. Try again.")).toBeTruthy();
});
