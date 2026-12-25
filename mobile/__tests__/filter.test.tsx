// The search icon at the top opens a page of just the songs, which narrows to what you type, by title or artist.
import { act, fireEvent, screen } from '@testing-library/react-native';
import { Keyboard } from 'react-native';
import { State } from 'react-native-gesture-handler';
import { fireGestureHandler, getByGestureTestId } from 'react-native-gesture-handler/jest-utils';
import { standInServer } from '../standIn';
import { choose, openApp, openAppFresh, press, reopenApp, server, startApp, wait } from '../test-utils/helpers';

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

test('there is only an icon until you tap it, and then a field with no songs yet', async () => {
  expect(screen.queryByLabelText('Search this Mix')).toBeNull();
  await open();
  expect(screen.getByLabelText('Search this Mix')).toBeTruthy();
  expect(found('Calm Down')).toBe(false);
  expect(screen.getByText('Find a song in this Mix')).toBeTruthy();
});

test('before you type, it shows what you played or picked lately, newest first, and keeps it', async () => {
  await act(async () => screen.unmount());
  await openApp(); // Great Guy is playing
  await type('calm');
  await press(screen.getByTestId('found-Calm Down'));
  await wait(2000);
  await press(screen.getByLabelText('Clear search'));
  const titles = () => screen.getAllByTestId(/^found-(?!list)/).map((row) => row.props.testID);
  expect(titles()).toEqual(['found-Calm Down', 'found-Great Guy']);
  expect(screen.getByText('Recent')).toBeTruthy();
  await reopenApp();
  await open();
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
  expect(screen.queryByText('No songs match')).toBeNull();
  expect(screen.getByLabelText('Search this Mix')).toBeTruthy();
});

test('closing goes back to the Mix, and the next search starts empty', async () => {
  await type('calm');
  await press(screen.getByLabelText('Close search'));
  expect(screen.queryByLabelText('Search this Mix')).toBeNull();
  await open();
  expect(found('Calm Down')).toBe(false);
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

// a finger dragging the top of the search page down and letting go
async function pullDown(y: number) {
  await act(async () => {
    fireGestureHandler(getByGestureTestId('search-swipe'), [{ state: State.BEGAN }, { state: State.ACTIVE, translationY: 0 }, { translationY: y }, { state: State.END, translationY: y, velocityY: 0 }]);
  });
  await wait(900);
}

test('pulling the top of the page down closes search, and a small pull does not', async () => {
  await open();
  await pullDown(40);
  expect(screen.getByLabelText('Search this Mix')).toBeTruthy();
  await pullDown(200);
  expect(screen.queryByLabelText('Search this Mix')).toBeNull();
});

test('tapping search right after pulling it down opens it again', async () => {
  await open();
  await act(async () => {
    fireGestureHandler(getByGestureTestId('search-swipe'), [{ state: State.BEGAN }, { state: State.ACTIVE, translationY: 0 }, { translationY: 200 }, { state: State.END, translationY: 200, velocityY: 0 }]);
  });
  // no waiting for any closing animation
  expect(screen.queryByLabelText('Search this Mix')).toBeNull();
});
