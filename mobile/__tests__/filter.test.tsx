// The search icon at the top opens a page of just the songs, which narrows to what you type, by title or artist.
import { act, fireEvent, screen } from '@testing-library/react-native';
import { Keyboard } from 'react-native';
import { standInServer } from '../standIn';
import { choose, openApp, openAppFresh, press, server, startApp, wait } from '../test-utils/helpers';

beforeEach(openAppFresh);
afterEach(() => jest.useRealTimers());

const open = async () => {
  await press(screen.getByLabelText('Open search'));
};
const type = async (words: string) => {
  if (!screen.queryByLabelText('Search this Mix')) await open();
  await fireEvent.changeText(screen.getByLabelText('Search this Mix'), words);
  await wait(900);
};
const found = (title: string) => !!screen.queryByTestId(`found-${title}`);

test('there is only an icon until you tap it, and then a page of every song', async () => {
  expect(screen.queryByLabelText('Search this Mix')).toBeNull();
  await open();
  expect(screen.getByLabelText('Search this Mix')).toBeTruthy();
  expect(found('Great Guy')).toBe(true);
  expect(found('Calm Down')).toBe(true);
});

test('typing part of a title leaves only the songs that have it, whatever the capitals', async () => {
  await type('  cAlM ');
  expect(found('Calm Down')).toBe(true);
  expect(found('Great Guy')).toBe(false);
});

test('an artist name finds their songs', async () => {
  const songs = await server.songs('mix');
  await type(songs.find((s) => s.title === 'Calm Down')!.artist);
  expect(found('Calm Down')).toBe(true);
});

test('nothing matching says so, and the little cross empties the field without leaving', async () => {
  await type('zzzz');
  expect(screen.getByText('No songs match')).toBeTruthy();
  await press(screen.getByLabelText('Clear search'));
  expect(found('Great Guy')).toBe(true);
  expect(screen.getByLabelText('Search this Mix')).toBeTruthy();
});

test('closing goes back to the Mix, and the next search starts empty', async () => {
  await type('calm');
  await press(screen.getByLabelText('Close search'));
  expect(screen.queryByLabelText('Search this Mix')).toBeNull();
  await open();
  expect(found('Great Guy')).toBe(true);
});

test('scrolling the results puts the keyboard away', async () => {
  await open();
  expect(screen.getByTestId('found-list').props.keyboardDismissMode).toBe('on-drag');
});

test('searching only looks: it starts and sends nothing', async () => {
  await type('calm');
  expect(server.state.calls).toEqual([]);
});

test('a result can be played', async () => {
  await act(async () => screen.unmount());
  await openApp();
  await type('calm');
  await press(screen.getByTestId('found-Calm Down'));
  await wait(2000);
  expect(screen.getByTestId('mini-title').props.children).toBe('Calm Down');
});

test('accents, apostrophes and word order do not hide a song', async () => {
  await act(async () => screen.unmount());
  const pretend = standInServer();
  Object.assign(pretend.state.songs[0], { title: 'Don’t Stop', artist: 'Beyoncé' });
  await startApp(pretend);
  await type("dont beyonce");
  expect(found('Don’t Stop')).toBe(true);
  await type("don't");
  expect(found('Don’t Stop')).toBe(true);
});

test('queueing from the results puts the keyboard away, so you see that it worked', async () => {
  await act(async () => screen.unmount());
  await openApp();
  const dismiss = jest.spyOn(Keyboard, 'dismiss');
  await type('calm');
  await press(screen.getByTestId('found-Calm Down'));
  dismiss.mockClear();
  await fireEvent(screen.getByTestId('found-Calm Down'), 'longPress');
  await choose('Add to queue');
  await wait(900);
  expect(dismiss).toHaveBeenCalled();
});
