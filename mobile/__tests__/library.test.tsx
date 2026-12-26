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
  await press(screen.getByLabelText('Choose from your Spotify'));
  for (const name of names) await press(screen.getByLabelText(name));
  await press(screen.getByText(`Import ${names.length}`));
}

test('an empty Mix offers the playlists instead of crashing', async () => {
  await open(standInServer({ songs: [] }));
  expect(screen.getByText('No songs yet')).toBeTruthy();
  await press(screen.getByText('Add your playlists'));
  expect(screen.getByLabelText('Choose from your Spotify')).toBeTruthy();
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
  expect(imports.mock.calls.map((c) => c[1])).toEqual([{ spotify_playlist_ids: ['p1'] }, { spotify_playlist_ids: ['p2'] }]);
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
  expect(screen.queryByLabelText('Choose from your Spotify')).toBeNull();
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
  expect(screen.getByText('Their songs go into Chill')).toBeTruthy();
});
