// Small things that differed from one list to the next: words, gaps, tick colours and room for a thumb.
import { act, fireEvent, screen, within } from '@testing-library/react-native';
import { AccessibilityInfo, Animated, StyleSheet } from 'react-native';
import { manySongs, standInServer } from '../standIn';
import { choose, openApp, openAppFresh, openQueue, press, server, startApp, wait } from '../test-utils/helpers';

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

const lists = async () => {
  await press(screen.getByLabelText('Open menu'));
  await press(screen.getByLabelText('Our playlists'));
};
const look = (node: any) => StyleSheet.flatten(node.props.style);
const THREE = ['Drive', 'Gym', 'Road'].map((name, i) => ({ id: `p${i + 1}`, name, songs: 3 }));

test('the import button says it counts playlists, and says playlist for one', async () => {
  await openAppFresh();
  jest.spyOn(server, 'playlists').mockResolvedValue(THREE);
  await lists();
  await press(screen.getByLabelText('Drive'));
  expect(screen.getByText('Import 1 playlist')).toBeTruthy();
  await press(screen.getByLabelText('Gym'));
  await press(screen.getByLabelText('Road'));
  expect(screen.getByText('Import 3 playlists')).toBeTruthy();
});

test.each([
  ['nothing', []],
  ['one song', [{ title: 'Lost', artist: 'Nobody' }]],
])('with %s unmatched, "Couldn\'t be matched" shows only if there is a song under it', async (_name, unmatched) => {
  await openAppFresh();
  jest.spyOn(server, 'importSongs').mockResolvedValue({ sources: [{ source: 'x', ok: true }], added: 1, matched: 1, remaining: 0, unmatched });
  await lists();
  expect(screen.queryByText("Couldn't be matched")).toBeNull(); // before any import
  await press(screen.getByLabelText('Drive'));
  await press(screen.getByText(/^Import 1/));
  await choose('Yes, import all');
  await wait(900);
  expect(screen.getByText('1 new')).toBeTruthy(); // the import is over
  expect(screen.queryAllByText("Couldn't be matched")).toHaveLength(unmatched.length);
  expect(screen.queryAllByText('Lost · Nobody')).toHaveLength(unmatched.length);
  expect(screen.queryByText('Nothing yet')).toBeNull();
});

// each opens its list and gives back the line under a title
const UNDER: [string, () => Promise<any>][] = [
  ['the Mix', async () => within(screen.getByTestId('row-Calm Down')).getByText(/^Rema/)],
  ['picking songs', async () => {
    jest.spyOn(server, 'playlistSongs').mockResolvedValue([{ id: 'e', title: 'Peru', artist: 'Fireboy DML', isrc: 'NEW', seconds: 200, image: null }]);
    jest.spyOn(server, 'mixKeys').mockResolvedValue([]);
    await lists();
    await press(screen.getByLabelText('Open Drive'));
    return within(screen.getByLabelText('Peru, Fireboy DML')).getByText('Fireboy DML');
  }],
  ['Our playlists', async () => {
    await lists();
    return within(screen.getByLabelText('Open Drive')).getByText(/songs$/);
  }],
  ['Import history', async () => {
    await pastImport();
    return within(screen.getByLabelText('Night drive')).getByText(/Today$/);
  }],
  ['one past import', async () => {
    await pastImport();
    await press(screen.getByLabelText('Night drive'));
    return screen.getByText('One artist');
  }],
  ['a list on a card', async () => {
    server.state.mixes.push({ id: 'road', name: 'Road Mix' });
    await wait(4000);
    await press(screen.getByLabelText('Change Mix'));
    return within(screen.getByLabelText(/^Road Mix/)).getByText('0 songs');
  }],
];
async function pastImport() {
  server.state.imports = [{ id: 'i1', kind: 'spotify', source: 'p1', name: 'Night drive', at: new Date().toISOString(), songs: [{ title: 'One', artist: 'One artist', image: null, status: 'matched' }] }];
  await lists();
  await press(screen.getByLabelText('Import history'));
}

test.each(UNDER)('the gap under a title is 4 in %s', async (_name, open) => {
  await openAppFresh();
  expect(look(await open()).marginTop).toBe(4);
});

test('the gap under a title is 4 in the queue', async () => {
  await openApp();
  await openQueue();
  const lines = within(screen.getByTestId('queue-scroll')).getAllByText(/ · \d+:\d\d$/);
  expect(lines).toHaveLength(4);
  expect(lines.map((line) => look(line).marginTop)).toEqual([4, 4, 4, 4]);
});

test.each([
  ['orange', 'spotify', '#f5943a'],
  ['blue', 'apple', '#8ad4f5'],
] as const)('ticks in Select are %s on the %s phone, whoever added the song', async (_name, service, colour) => {
  await startApp(standInServer({ service }));
  await press(screen.getByText('Select'));
  for (const title of ['Great Guy', 'Calm Down']) {
    await fireEvent.press(screen.getByTestId(`row-${title}`));
    await wait(10);
    expect(look(screen.getByTestId(`tick-${title}`)).backgroundColor).toBe(colour);
  }
});

test('remove and drag in the queue are at least 44 each way', async () => {
  await openApp();
  await openQueue();
  for (const node of [...screen.getAllByLabelText('Remove'), ...screen.getAllByLabelText('Drag to reorder')]) {
    expect(look(node).width).toBeGreaterThanOrEqual(44);
    expect(look(node).height).toBeGreaterThanOrEqual(44);
  }
});

// their words and the row make them wider than 44 already
test('Resync and the source switch are at least 44 tall', async () => {
  await openAppFresh();
  jest.spyOn(server, 'importedSources').mockResolvedValue([{ source: 'p1', songs: 3, picked: false } as never]);
  await lists();
  const sides = ['Your Spotify', 'Apple Music link'].map((words) => {
    let node: any = screen.getByText(words);
    while (!node.props.accessibilityState) node = node.parent;
    return node;
  });
  for (const node of [screen.getByLabelText('Resync Drive'), ...sides]) expect(look(node).height).toBeGreaterThanOrEqual(44);
});

test('while Select waits for the rest of a long Mix, song shapes show and no spinner', async () => {
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
  await startApp(standInServer({ songs: manySongs(100) }));
  const ends: (() => void)[] = [];
  const real = Animated.timing;
  jest.spyOn(Animated, 'timing').mockImplementation((value, config) =>
    config.duration === 320 ? ({ start: (done: (result: { finished: boolean }) => void) => ends.push(() => done({ finished: true })), stop() {}, reset() {} } as never) : real(value, config));
  await fireEvent.press(screen.getByText('Select'));
  await wait(50);
  const page = within(screen.getByTestId('select-page'));
  expect(page.getByTestId('loading')).toBeTruthy();
  expect(page.queryByLabelText('Loading songs')).toBeNull(); // the spinner
  await act(async () => ends.forEach((end) => end()));
  await wait(50);
  expect(page.queryByTestId('loading')).toBeNull();
  expect(page.getByText('End of playlist')).toBeTruthy();
});
