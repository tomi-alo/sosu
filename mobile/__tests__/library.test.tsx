// The real songs: showing them, importing playlists and searching.
import { act, fireEvent, screen } from '@testing-library/react-native';
import { ActionSheetIOS, Alert } from 'react-native';
import { type ImportReply, ServerError, type Track } from '../server';
import { standInServer } from '../standIn';
import { openAppFresh, press, server, startApp, wait } from '../test-utils/helpers';

afterEach(() => jest.useRealTimers());

const open = async (fake: ReturnType<typeof standInServer>) => {
  jest.useFakeTimers();
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  global.fetch = jest.fn(async () => ({ json: async () => ({ results: [] }) })) as unknown as typeof fetch;
  await startApp(fake);
};
const reply = (over: Partial<ImportReply> = {}): ImportReply => ({ sources: [{ source: 'x', ok: true }], added: 1, matched: 1, remaining: 0, unmatched: [], ...over });
async function pick(...names: string[]) {
  await press(screen.getByLabelText('Open menu'));
  await press(screen.getByLabelText('Our playlists'));
  for (const name of names) await press(screen.getByLabelText(name));
  await press(screen.getByText(`Import ${names.length}`));
}

test('an empty Mix offers the playlists instead of crashing', async () => {
  await open(standInServer({ songs: [] }));
  expect(screen.getByText('No songs yet')).toBeTruthy();
  await press(screen.getByText('Add your playlists'));
  expect(screen.getByLabelText('Drive')).toBeTruthy();
});

test('a failed load is not shown as an empty Mix, and can be tried again', async () => {
  const fake = standInServer();
  const songs = jest.spyOn(fake, 'songs').mockRejectedValue(new ServerError('offline', "Couldn't reach sosu. Try again."));
  await open(fake);
  expect(screen.queryByText('No songs yet')).toBeNull();
  songs.mockRestore();
  await press(screen.getByText('Try again'));
  expect(screen.getByText('Great Guy')).toBeTruthy();
});

test('playlists go one at a time, and a bad one does not stop the next', async () => {
  await openAppFresh();
  const imports = jest.spyOn(server, 'importSongs').mockRejectedValueOnce(new ServerError('playlist_closed', 'Spotify would not open that playlist.')).mockResolvedValue(reply());
  await pick('Drive', 'Gym');
  expect(imports.mock.calls.map((c) => c[1])).toMatchObject([{ spotify_playlist_ids: ['p1'] }, { spotify_playlist_ids: ['p2'] }]);
  expect(screen.getByText('Spotify would not open that playlist.')).toBeTruthy();
  expect(screen.getByText('1 new')).toBeTruthy();
});

test('it repeats until nothing is left, and lists what could not be matched', async () => {
  await openAppFresh();
  const imports = jest.spyOn(server, 'importSongs')
    .mockResolvedValueOnce(reply({ remaining: 60 }))
    .mockResolvedValueOnce(reply({ remaining: 10 }))
    .mockResolvedValue(reply({ unmatched: [{ title: 'Lost', artist: 'Nobody' }] }));
  await pick('Drive');
  expect(imports).toHaveBeenCalledTimes(3);
  expect(screen.getByText('Lost · Nobody')).toBeTruthy();
});

test('it stops when nothing is moving', async () => {
  await openAppFresh();
  const imports = jest.spyOn(server, 'importSongs').mockResolvedValue(reply({ remaining: 10 }));
  await pick('Drive');
  expect(imports).toHaveBeenCalledTimes(2);
  expect(screen.getByText('10 songs still to match. Import again to carry on.')).toBeTruthy();
});

test('an import still running on the server is waited for', async () => {
  await openAppFresh();
  const imports = jest.spyOn(server, 'importSongs').mockRejectedValueOnce(new ServerError('import_running', 'Wait.')).mockResolvedValue(reply());
  await pick('Drive');
  await wait(6000);
  expect(imports).toHaveBeenCalledTimes(2);
  expect(screen.getByText('1 new')).toBeTruthy();
});

test('her phone has the link box and no Spotify picker', async () => {
  await open(standInServer({ service: 'apple' }));
  await press(screen.getByLabelText('Open menu'));
  await press(screen.getByLabelText('Our playlists'));
  expect(screen.getByPlaceholderText('Paste a playlist link')).toBeTruthy();
  expect(screen.queryByText('Your Spotify')).toBeNull();
});

const lists = async () => {
  await press(screen.getByLabelText('Open menu'));
  await press(screen.getByLabelText('Our playlists'));
};
const many = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `id${i}`, name: `List ${i + 1}`, songs: i }));

test('his playlists are there without asking, five of them, and the rest behind Show more', async () => {
  const fake = standInServer();
  jest.spyOn(fake, 'playlists').mockResolvedValue(many(8));
  await open(fake);
  await lists();
  expect(screen.getByLabelText('List 5')).toBeTruthy();
  expect(screen.queryByLabelText('List 6')).toBeNull();
  await press(screen.getByText('Show 3 more'));
  expect(screen.getByLabelText('List 8')).toBeTruthy();
});

test('her link is its own side of the switch', async () => {
  await open(standInServer());
  await lists();
  expect(screen.queryByPlaceholderText('Paste a playlist link')).toBeNull();
  await press(screen.getByText('Her link'));
  expect(screen.getByPlaceholderText('Paste a playlist link')).toBeTruthy();
  expect(screen.queryByLabelText('Drive')).toBeNull();
});

test('opening the page again shows the last list while a new one is fetched', async () => {
  const fake = standInServer();
  await open(fake);
  await lists();
  await press(screen.getByLabelText('Back'));
  const fetch = jest.spyOn(fake, 'playlists').mockImplementation(() => new Promise(() => {}));
  await press(screen.getByLabelText('Our playlists'));
  expect(screen.getByLabelText('Drive')).toBeTruthy();
  expect(fetch).toHaveBeenCalled();
});

test('a ticked playlist stays on screen when the fresh list pushes it past five', async () => {
  const fake = standInServer();
  const playlists = jest.spyOn(fake, 'playlists').mockResolvedValue(many(5));
  await open(fake);
  await lists();
  await press(screen.getByLabelText('Back'));
  let arrive = () => {};
  playlists.mockImplementation(() => new Promise((done) => (arrive = () => done([{ id: 'new', name: 'Newest', songs: 1 }, ...many(5)]))));
  await press(screen.getByLabelText('Our playlists'));
  await press(screen.getByLabelText('List 5'));
  await act(async () => arrive());
  expect(screen.getByLabelText('List 5')).toBeTruthy();
  expect(screen.getByText('Import 1')).toBeTruthy();
});

test('no playlists says so instead of showing nothing', async () => {
  const fake = standInServer();
  jest.spyOn(fake, 'playlists').mockResolvedValue([]);
  await open(fake);
  await lists();
  expect(screen.getByText('No playlists in your Spotify yet')).toBeTruthy();
});

test('Add is off while an import is running', async () => {
  const fake = standInServer();
  const imports = jest.spyOn(fake, 'importSongs').mockImplementation(() => new Promise(() => {}));
  await open(fake);
  await pick('Drive');
  await press(screen.getByText('Her link'));
  expect(screen.getByLabelText('Add link').props.accessibilityState.disabled).toBe(true);
  expect(imports).toHaveBeenCalledTimes(1);
});

test('a list that will not load can be tried again', async () => {
  const fake = standInServer();
  const playlists = jest.spyOn(fake, 'playlists').mockRejectedValue(new ServerError('offline', "Couldn't reach sosu. Try again."));
  await open(fake);
  await lists();
  expect(screen.getByText("Couldn't reach sosu. Try again.")).toBeTruthy();
  playlists.mockRestore();
  await press(screen.getByText('Try again'));
  expect(screen.getByLabelText('Drive')).toBeTruthy();
});

async function search(words: string) {
  await fireEvent.changeText(screen.getByPlaceholderText('Song or artist'), words);
  await fireEvent(screen.getByPlaceholderText('Song or artist'), 'submitEditing');
  await wait(10);
}

test('search adds to the Mix, and offers Queue only during a drive', async () => {
  await openAppFresh();
  await press(screen.getByLabelText('Add songs'));
  await search('  ');
  expect(server.state.calls).toEqual([]);
  await search('essence');
  expect(screen.queryByLabelText('Queue essence song')).toBeNull();
  await press(screen.getByLabelText('Add essence song to Car Mix'));
  expect(server.state.calls).toContain('addSong mix found');
  expect(Alert.alert).toHaveBeenCalledWith('Added to Car Mix');
});

test('an older search cannot replace a newer one', async () => {
  await openAppFresh();
  let late = () => {};
  const track = (title: string): Track => ({ spotify_track_id: title, isrc: null, title, artist: 'a', duration_ms: 1, image: null });
  jest.spyOn(server, 'search')
    .mockImplementationOnce(() => new Promise((resolve) => (late = () => resolve([track('Old')]))))
    .mockResolvedValue([track('New')]);
  await press(screen.getByLabelText('Add songs'));
  await search('one');
  await search('two');
  await act(async () => late());
  expect(screen.getByText('New')).toBeTruthy();
  expect(screen.queryByText('Old')).toBeNull();
});

test('a lost reply, as when the phone locks, is waited out', async () => {
  await openAppFresh();
  const imports = jest.spyOn(server, 'importSongs')
    .mockRejectedValueOnce(new ServerError('offline', "Couldn't reach sosu. Try again."))
    .mockRejectedValueOnce(new ServerError('import_running', 'Wait.'))
    .mockResolvedValue(reply());
  await pick('Drive');
  await wait(20000);
  expect(imports).toHaveBeenCalledTimes(3);
  expect(screen.getByText('1 new')).toBeTruthy();
});

test('an import that cannot get through says some songs may be saved', async () => {
  await openAppFresh();
  jest.spyOn(server, 'importSongs').mockRejectedValue(new ServerError('offline', 'x'));
  await pick('Drive');
  await wait(60000);
  expect(screen.getByText('Some songs may be saved. Import again to carry on.')).toBeTruthy();
});

test('during a drive search can queue a song, and says where it went', async () => {
  await open(standInServer({ driving: true }));
  await press(screen.getByLabelText('Add songs'));
  await search('essence');
  await press(screen.getByLabelText('Queue essence song'));
  expect(Alert.alert).toHaveBeenCalledWith('Added to the queue');
});

test('a queue add that gets no answer does not invite a second one', async () => {
  const fake = standInServer({ driving: true });
  await open(fake);
  jest.spyOn(fake, 'addSong').mockRejectedValue(new ServerError('offline', "Couldn't reach sosu. Try again."));
  await press(screen.getByLabelText('Add songs'));
  await search('essence');
  await press(screen.getByLabelText('Queue essence song'));
  expect(Alert.alert).toHaveBeenCalledWith('It may have been added. Check the queue');
});

test('adding while another Mix is on screen names that Mix', async () => {
  await open(standInServer({ driving: true }));
  await server.createMix('Chill');
  await wait(4000); // the list of Mixes is read again
  jest.spyOn(ActionSheetIOS, 'showActionSheetWithOptions').mockImplementation((options, chosen) => chosen(options.options.indexOf('Chill')));
  await press(screen.getByLabelText('Change Mix'));
  await press(screen.getByLabelText('Add songs'));
  await search('essence');
  await press(screen.getByLabelText('Add essence song to Chill'));
  expect(Alert.alert).toHaveBeenCalledWith('Added to Chill');
  jest.spyOn(server, 'addSong').mockResolvedValueOnce({ already: true } as never);
  await press(screen.getByLabelText('Add essence song to Chill'));
  expect(Alert.alert).toHaveBeenCalledWith('Already in Chill');
  await press(screen.getByLabelText('Close search'));
  await press(screen.getByLabelText('Open menu'));
  await press(screen.getByLabelText('Our playlists'));
  expect(screen.getByText('Songs go into Chill')).toBeTruthy();
});
