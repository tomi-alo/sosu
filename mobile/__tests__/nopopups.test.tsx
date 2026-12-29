// The cards are the only popups, and they are drawn in whichever window is on top.
import { fireEvent, screen } from '@testing-library/react-native';
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { standInServer } from '../standIn';
import { choose, openAppFresh, press, server, startApp, swipe, wait } from '../test-utils/helpers';

afterEach(() => jest.useRealTimers());

const sources = (folder: string): string[] =>
  readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    if (['node_modules', '__tests__', '.expo', 'ios', 'android', 'dist'].includes(entry.name)) return [];
    const path = join(folder, entry.name);
    return entry.isDirectory() ? sources(path) : /\.(tsx?|jsx?)$/.test(entry.name) ? [path] : [];
  });

test("no screen uses the iPhone's own popups", () => {
  const files = sources(join(__dirname, '..'));
  expect(files.length).toBeGreaterThan(20);
  expect(files.filter((file) => /\bAlert\b|ActionSheetIOS/.test(readFileSync(file, 'utf8')))).toEqual([]);
});

// a Modal is its own window: a notice drawn under it would never be seen
const windowOf = (node: ReturnType<typeof screen.getByText>) => {
  let at: typeof node | null = node;
  while (at && at.type !== 'Modal') at = at.parent;
  return at;
};

async function search(words: string) {
  await fireEvent.changeText(screen.getByPlaceholderText('Song or artist'), words);
  await fireEvent(screen.getByPlaceholderText('Song or artist'), 'submitEditing');
  await wait(10);
}

test('a notice shows while Search is open, in the window of Search', async () => {
  await openAppFresh();
  await press(screen.getByLabelText('Add songs'));
  await search('essence');
  await press(screen.getByLabelText('Add essence song to Car Mix'));
  const notice = screen.getByText('Added to Car Mix');
  expect(windowOf(notice)).not.toBeNull();
  expect(windowOf(notice)).toBe(windowOf(screen.getByPlaceholderText('Song or artist')));
});

test('a card opened from the sidebar is drawn in the window of the sidebar', async () => {
  await openAppFresh();
  await press(screen.getByLabelText('Open menu'));
  await press(screen.getByLabelText('Change your name'));
  expect(windowOf(screen.getByLabelText('Your name'))).toBe(windowOf(screen.getByText('Appearance', { includeHiddenElements: true })));
  expect(screen.getByLabelText('Your name').props.maxLength).toBe(16);
});

const holdSong = async (title: string) => {
  await fireEvent(screen.getByTestId(`row-${title}`, { includeHiddenElements: true }), 'longPress'); // a sheet over the page hides it from VoiceOver
  await wait(100);
};

test('the menu of a song that the other phone removes goes away with it', async () => {
  await openAppFresh();
  await holdSong('Calm Down');
  expect(screen.getByText('Remove from Car Mix')).toBeTruthy();
  server.state.songs = server.state.songs.filter((song) => song.id !== 's6');
  await wait(15000);
  expect(screen.queryByText('Remove from Car Mix')).toBeNull();
});

test('a question about a Mix that the other phone deletes goes away with it', async () => {
  await openAppFresh();
  server.state.mixes.push({ id: 'road', name: 'Road Mix' });
  await wait(4000);
  await press(screen.getByLabelText('Change Mix'));
  await choose('Delete this Mix');
  expect(screen.getByText('Delete Car Mix?')).toBeTruthy();
  server.state.mixes = server.state.mixes.filter((mix) => mix.id !== 'mix');
  await wait(5000);
  expect(screen.queryByText('Delete Car Mix?')).toBeNull();
});

test('a Mix that could not be made keeps the name you typed', async () => {
  await openAppFresh();
  server.createMix = async () => {
    throw new Error('No room.');
  };
  await press(screen.getByLabelText('Change Mix'));
  await choose('+ New Mix');
  await fireEvent.changeText(screen.getByLabelText('Name your Mix'), 'Road trip');
  await press(screen.getByText('Create'));
  expect(screen.getByText('No room.', { includeHiddenElements: true })).toBeTruthy(); // VoiceOver keeps to the card
  expect(screen.getByLabelText('Name your Mix').props.value).toBe('Road trip');
});

test('the offer to join waits while a card is open', async () => {
  await startApp(standInServer({ driving: true, startedBy: 'her' }));
  await wait(1500);
  expect(screen.getByText('Her started a session')).toBeTruthy();
  await holdSong('Calm Down');
  expect(screen.queryByText('Her started a session', { includeHiddenElements: true })).toBeNull();
  await choose('Cancel');
  await wait(1000);
  expect(screen.getByText('Her started a session')).toBeTruthy();
});
