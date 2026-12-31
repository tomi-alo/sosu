// Import history: what each import brought in, looked back at from "Our playlists".
import { act, screen } from '@testing-library/react-native';
import { State } from 'react-native-gesture-handler';
import { fireGestureHandler, getByGestureTestId } from 'react-native-gesture-handler/jest-utils';
import { type Imported, type ImportedSong, ServerError } from '../server';
import { standInServer } from '../standIn';
import { choose, openAppFresh, press, server, startApp, wait } from '../test-utils/helpers';

afterEach(() => jest.useRealTimers());

const song = (title: string, status: ImportedSong['status'] = 'matched'): ImportedSong => ({ title, artist: `${title} artist`, image: null, status });
const record = (over: Partial<Imported> = {}): Imported => ({
  id: 'i1', kind: 'link', source: 'https://music.apple.com/ca/playlist/x', name: 'Night drive', at: new Date().toISOString(), songs: [song('One')], ...over,
});
const christmas = new Date(2026, 11, 25, 14, 10).toISOString();

async function lists() {
  await press(screen.getByLabelText('Open menu'));
  await press(screen.getByLabelText('Our playlists'));
}
async function history(...imports: Imported[]) {
  await openAppFresh();
  server.state.imports = imports;
  await lists();
  await press(screen.getByLabelText('Import history'));
}
async function swipeAway(id: string) {
  await act(async () => {
    fireGestureHandler(getByGestureTestId(id), [{ state: State.BEGAN }, { state: State.ACTIVE, translationX: 0 }, { translationX: 120 }, { state: State.END, translationX: 120 }]);
  });
  await wait(900);
}

test('each import is one line saying how many songs it added and when', async () => {
  await history(
    record({ id: 'a', name: 'Hers', songs: [song('One'), song('Two'), song('Lost', 'unmatched')] }),
    record({ id: 'b', name: 'Single', kind: 'spotify', songs: [song('Three')], at: christmas }),
    record({ id: 'c', name: 'Old news', songs: [] }),
    record({ id: 'd', name: 'Halfway', songs: [song('Wait', 'pending')] }),
    record({ id: 'e', name: 'All lost', songs: [song('Gone', 'unmatched'), song('Twin', 'duplicate')] }),
  );
  expect(screen.getAllByText('Car Mix')).toHaveLength(2); // the page behind, and the history's own
  expect(screen.getByText('2 songs added · Today')).toBeTruthy();
  expect(screen.getByText('1 song added · Dec 25')).toBeTruthy();
  expect(screen.getAllByText('Nothing new · Today')).toHaveLength(2);
  expect(screen.getByText('Not finished · Today')).toBeTruthy();
});

test('the dot is blue for her link and orange for his Spotify', async () => {
  await history(record({ id: 'a' }), record({ id: 'b', kind: 'spotify' }));
  expect(screen.getByTestId('dot-a')).toHaveStyle({ backgroundColor: '#8ad4f5' });
  expect(screen.getByTestId('dot-b')).toHaveStyle({ backgroundColor: '#f5943a' });
});

test('a playlist from her iPhone is blue, and has no link to show', async () => {
  await history(record({ id: 'a', kind: 'library', source: 'library:a1' }));
  expect(screen.getByTestId('dot-a')).toHaveStyle({ backgroundColor: '#8ad4f5' });
  await press(screen.getByLabelText('Night drive'));
  expect(screen.queryByText('library:a1')).toBeNull();
});

test('nothing imported yet says so', async () => {
  await history();
  expect(screen.getByText('Nothing imported yet')).toBeTruthy();
});

test('a history that will not load can be tried again', async () => {
  await openAppFresh();
  server.state.imports = [record()];
  const imports = jest.spyOn(server, 'imports').mockRejectedValue(new ServerError('offline', "Couldn't reach sosu. Try again."));
  await lists();
  await press(screen.getByLabelText('Import history'));
  expect(screen.getByText("Couldn't reach sosu. Try again.")).toBeTruthy();
  expect(screen.queryByText('Nothing imported yet')).toBeNull();
  imports.mockRestore();
  await press(screen.getByText('Try again'));
  expect(screen.getByText('Night drive')).toBeTruthy();
});

test('one import shows its link, its first five songs, the rest on asking, and what could not be matched', async () => {
  const added = ['A', 'B', 'C', 'D', 'E', 'F', 'G'].map((t) => song(t));
  await history(record({ at: christmas, songs: [...added, song('Lost', 'unmatched'), song('Twin', 'duplicate'), song('Wait', 'pending')] }));
  await press(screen.getByLabelText('Night drive'));
  expect(screen.getByText('7 songs added · Dec 25, 2:10')).toBeTruthy();
  expect(screen.getByText('music.apple.com/ca/playlist/x')).toBeTruthy();
  expect(screen.getByText('E artist')).toBeTruthy();
  expect(screen.queryByText('F')).toBeNull();
  expect(screen.getByText("Couldn't be matched")).toBeTruthy();
  expect(screen.getByText('Lost · Lost artist')).toBeTruthy();
  expect(screen.queryByText(/Twin|Wait/)).toBeNull();
  await press(screen.getByText('Show all 7'));
  expect(screen.getByText('G')).toBeTruthy();
});

test('a Spotify import shows no link, and no lists it has nothing for', async () => {
  await history(record({ kind: 'spotify', source: 'p1', songs: [song('One')] }));
  await press(screen.getByLabelText('Night drive'));
  expect(screen.queryByText('p1')).toBeNull();
  expect(screen.queryByText("Couldn't be matched")).toBeNull();
  expect(screen.queryByText(/Show all/)).toBeNull();
});

test('the back arrow goes one step at a time', async () => {
  await history(record());
  await press(screen.getByLabelText('Night drive'));
  await press(screen.getByLabelText('Back'));
  expect(screen.getByText('Import history')).toBeTruthy();
  expect(screen.getByLabelText('Night drive')).toBeTruthy();
  await press(screen.getByLabelText('Back'));
  expect(screen.getByText('Songs go into Car Mix')).toBeTruthy();
  await press(screen.getByLabelText('Back'));
  expect(screen.getByText('Appearance')).toBeTruthy();
});

test('a swipe to the right goes one step at a time', async () => {
  await history(record());
  await press(screen.getByLabelText('Night drive'));
  await swipeAway('detail-swipe');
  expect(screen.getByLabelText('Night drive')).toBeTruthy();
  await swipeAway('history-swipe');
  expect(screen.getByText('Songs go into Car Mix')).toBeTruthy();
});

test('an import made now is in the history', async () => {
  await openAppFresh();
  await lists();
  await press(screen.getByLabelText('Drive'));
  await press(screen.getByText('Import 1 playlist'));
  await choose('Yes, import all');
  await press(screen.getByLabelText('Import history'));
  expect(screen.getByLabelText('Drive')).toBeTruthy();
});

test('every call for one source carries the same run_id, and each source its own', async () => {
  await openAppFresh();
  const reply = { sources: [{ source: 'x', ok: true }], added: 1, matched: 1, remaining: 0, unmatched: [] };
  const imports = jest.spyOn(server, 'importSongs').mockResolvedValueOnce({ ...reply, remaining: 9 }).mockRejectedValueOnce(new ServerError('offline', 'x')).mockResolvedValue(reply);
  await lists();
  await press(screen.getByLabelText('Drive'));
  await press(screen.getByLabelText('Gym'));
  await press(screen.getByText('Import 2 playlists'));
  await choose('Yes, import all');
  await wait(6000);
  const sent = imports.mock.calls.map(([, source]) => source);
  expect(sent.map((s) => s.name)).toEqual(['Drive', 'Drive', 'Drive', 'Gym']);
  expect(sent[0].run_id).toMatch(/^[0-9a-f-]{36}$/);
  expect(new Set(sent.slice(0, 3).map((s) => s.run_id)).size).toBe(1);
  expect(sent[3].run_id).not.toBe(sent[0].run_id);
});

test('her phone reaches the history too', async () => {
  const fake = standInServer({ service: 'apple' });
  fake.state.imports = [record()];
  jest.useFakeTimers();
  await startApp(fake);
  await lists();
  await press(screen.getByLabelText('Import history'));
  expect(screen.getByText('Night drive')).toBeTruthy();
});
