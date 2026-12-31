// Importing whole playlists asks first, and an import of your own can be taken back out.
import { fireEvent, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { type Imported, ServerError } from '../server';
import { choose, openAppFresh, press, server, wait } from '../test-utils/helpers';

afterEach(() => jest.useRealTimers());

const record = (over: Partial<Imported> = {}): Imported => ({
  id: 'i1', kind: 'spotify', source: 'p1', name: 'Night drive', at: new Date().toISOString(), songs: [{ title: 'One', artist: 'A', image: null, status: 'matched' }], ...over,
});
const done = { sources: [{ source: 'x', ok: true }], added: 1, matched: 1, remaining: 0, unmatched: [] };

async function lists() {
  await press(screen.getByLabelText('Open menu'));
  await press(screen.getByLabelText('Our playlists'));
}
async function history(states: { id: string; canUndo: boolean; undone: boolean }[], ...imports: Imported[]) {
  await openAppFresh();
  server.state.imports = imports;
  jest.spyOn(server, 'importStates').mockResolvedValue(states);
  await lists();
  await press(screen.getByLabelText('Import history'));
}
const mine = { id: 'i1', canUndo: true, undone: false };
async function undo(name = 'Night drive') {
  await press(screen.getByLabelText(`Undo ${name}`));
  await wait(900);
}
async function answer(label: string) {
  await choose(label);
  await wait(900);
}

test('importing ticked playlists asks first, and only a yes sends them', async () => {
  await openAppFresh();
  const calls = jest.spyOn(server, 'importSongs').mockResolvedValue(done);
  await lists();
  await press(screen.getByLabelText('Drive'));
  await press(screen.getByLabelText('Gym'));
  await press(screen.getByText('Import 2 playlists'));
  await wait(900);
  expect(screen.getByText('Import all 5 songs?')).toBeTruthy();
  await answer('Cancel');
  expect(calls).not.toHaveBeenCalled();
  expect(screen.getByLabelText('Drive').props.accessibilityState.checked).toBe(true); // the ticks are kept
  await press(screen.getByText('Import 2 playlists'));
  await wait(900);
  await answer('Yes, import all');
  expect(calls.mock.calls.map(([, body]) => body.name)).toEqual(['Drive', 'Gym']);
});

test('only your own imports offer Undo, and an undone one says so', async () => {
  await history(
    [mine, { id: 'i2', canUndo: false, undone: false }, { id: 'i3', canUndo: false, undone: true }],
    record(), record({ id: 'i2', name: 'Theirs' }), record({ id: 'i3', name: 'Gone' }),
  );
  expect(screen.getByLabelText('Undo Night drive')).toBeTruthy();
  expect(screen.queryByLabelText('Undo Theirs')).toBeNull();
  expect(screen.queryByLabelText('Undo Gone')).toBeNull();
  expect(screen.getByText('Undone · Today')).toBeTruthy();
});

test('Undo is a round icon, and every arrow sits in the same column whether or not the row has one', async () => {
  await history([mine, { id: 'i2', canUndo: false, undone: false }], record(), record({ id: 'i2', name: 'Theirs' }));
  expect(screen.queryByText('Undo')).toBeNull();
  const button = StyleSheet.flatten(screen.getByLabelText('Undo Night drive').props.style);
  expect([button.width, button.height, button.borderRadius]).toEqual([44, 44, 22]);
  for (const id of ['i1', 'i2']) {
    expect(StyleSheet.flatten(screen.getByTestId(`undo-slot-${id}`).props.style).width).toBe(44);
    const row = screen.getByTestId(`entry-${id}`);
    expect(row.children.map((child) => (child as { props: { testID?: string } }).props.testID)).toEqual([undefined, `undo-slot-${id}`, `open-${id}`]);
  }
});

test('the arrow still opens the import', async () => {
  await history([mine], record());
  await press(screen.getByTestId('open-i1'));
  expect(screen.getByText('Added')).toBeTruthy();
});

test('Undo asks first, then takes the import out and says how many songs went', async () => {
  await history([mine], record());
  const calls = jest.spyOn(server, 'undoImport').mockResolvedValue({ removed: 2, blocked: [] });
  const songs = jest.spyOn(server, 'songs');
  await undo();
  expect(screen.getByText('Undo “Night drive”?')).toBeTruthy();
  await answer('Keep it');
  expect(calls).not.toHaveBeenCalled();
  await undo();
  jest.spyOn(server, 'importStates').mockResolvedValue([{ id: 'i1', canUndo: false, undone: true }]);
  songs.mockClear();
  await answer('Undo');
  expect(calls.mock.calls).toEqual([['mix', 'i1']]);
  expect(songs).toHaveBeenCalled(); // the Mix is read again
  expect(screen.getByText('2 songs removed')).toBeTruthy();
  expect(screen.getByText('Undone · Today')).toBeTruthy();
});

test('an undo that is held back says which playlist to import again', async () => {
  await history([mine], record());
  jest.spyOn(server, 'undoImport').mockResolvedValue({ removed: 0, blocked: ['Gym', 'Road'] });
  await undo();
  await answer('Undo');
  expect(screen.getByText("Nothing removed: sosu doesn't have every song of Gym, Road. Import it again first, then undo.")).toBeTruthy();
  expect(screen.getByLabelText('Undo Night drive')).toBeTruthy();
});

test('an undo that fails says why and can be tried again', async () => {
  await history([mine], record());
  jest.spyOn(server, 'undoImport').mockRejectedValue(new ServerError('offline', "Couldn't reach sosu. Try again."));
  await undo();
  await answer('Undo');
  expect(screen.getByText("Couldn't reach sosu. Try again.")).toBeTruthy();
  expect(screen.getByLabelText('Undo Night drive')).toBeTruthy();
});

test('nothing is undone while an import is running', async () => {
  await openAppFresh();
  server.state.imports = [record()];
  jest.spyOn(server, 'importStates').mockResolvedValue([mine]);
  jest.spyOn(server, 'importSongs').mockReturnValue(new Promise(() => {}));
  const calls = jest.spyOn(server, 'undoImport');
  await lists();
  await press(screen.getByLabelText('Drive'));
  await press(screen.getByText('Import 1 playlist'));
  await wait(900);
  await answer('Yes, import all');
  await press(screen.getByLabelText('Import history'));
  await fireEvent.press(screen.getByLabelText('Undo Night drive'));
  await wait(900);
  expect(screen.queryByText('Undo “Night drive”?')).toBeNull();
  expect(calls).not.toHaveBeenCalled();
});

test.each([
  [['Hers'], "Nothing removed: Apple only shows part of Hers. Undo that link first, then undo this."],
  [['Gym', 'Hers'], "Nothing removed: Apple only shows part of Hers. Undo that link first, then undo this. sosu doesn't have every song of Gym. Import it again first, then undo."],
])('held back by a link Apple cuts off, the message says to undo that link (%j)', async (blocked, words) => {
  await history([mine], record());
  jest.spyOn(server, 'undoImport').mockResolvedValue({ removed: 0, blocked, cut: ['Hers'] } as never);
  await undo();
  await answer('Undo');
  expect(screen.getByText(words)).toBeTruthy();
});

test('when the cut-off link is the other person\'s, the message says to ask them, by the name the app shows', async () => {
  await history([mine], record());
  jest.spyOn(server, 'undoImport').mockResolvedValue({ removed: 0, blocked: ['Hers'], cut: ['Hers'], cut_theirs: ['Hers'] } as never);
  await undo();
  await answer('Undo');
  expect(screen.getByText('Nothing removed: Apple only shows part of Hers. Ask Her to undo that link first, then undo this.')).toBeTruthy();
});
