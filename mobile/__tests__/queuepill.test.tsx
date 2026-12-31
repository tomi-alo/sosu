// Queueing a song from the Add page says so with the small pill, the same one a swipe shows.
import { act, fireEvent, screen, within } from '@testing-library/react-native';
import { Keyboard } from 'react-native';
import { ServerError } from '../server';
import { openApp, press, server, wait } from '../test-utils/helpers';

let closed: jest.SpyInstance;
beforeEach(async () => {
  await openApp();
  await press(screen.getByLabelText('Add songs'));
  await fireEvent.changeText(screen.getByPlaceholderText('Song or artist'), 'essence');
  await fireEvent(screen.getByPlaceholderText('Song or artist'), 'submitEditing');
  await wait(900);
  closed = jest.spyOn(Keyboard, 'dismiss');
  closed.mockClear();
});
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

const pill = () => within(screen.getByTestId('queued-note', { includeHiddenElements: true })).queryByText('Added to the queue');
const card = () => screen.queryByTestId('notice-place');
const tap = async (label: string) => {
  await fireEvent.press(screen.getByLabelText(label));
  await wait(300);
};

test('Queue shows the pill and no card at the top', async () => {
  await tap('Queue essence song');
  expect(pill()).toBeTruthy();
  expect(card()).toBeNull();
});

test('the pill leaves by itself after about two seconds', async () => {
  await tap('Queue essence song');
  await wait(1200);
  expect(pill()).toBeTruthy();
  await wait(400);
  await wait(300); // the fade starts once React has drawn the step above
  expect(pill()).toBeNull();
});

test('Queue closes the keyboard at once, before the server answers', async () => {
  jest.spyOn(server, 'addSong').mockImplementation(() => new Promise(() => {}));
  await tap('Queue essence song');
  expect(closed).toHaveBeenCalledTimes(1);
  expect(pill()).toBeNull(); // nothing is said to be added until it is
});

test('Add still says so on the card at the top, and leaves the keyboard open', async () => {
  await tap('Add essence song to Car Mix');
  expect(within(card()!).getByText('Added to Car Mix')).toBeTruthy();
  expect(pill()).toBeNull();
  expect(closed).not.toHaveBeenCalled();
});

test('a queue that fails says so on the card at the top, with no pill', async () => {
  jest.spyOn(server, 'addSong').mockRejectedValue(new ServerError('no_drive', 'Nobody is on aux yet.'));
  await tap('Queue essence song');
  expect(within(card()!).getByText('Nobody is on aux yet.')).toBeTruthy();
  expect(pill()).toBeNull();
});

test('an answer that comes after you leave the Add page shows the pill on the Mix', async () => {
  let answer = () => {};
  jest.spyOn(server, 'addSong').mockImplementation(() => new Promise((done) => (answer = () => done({} as never))));
  await tap('Queue essence song');
  await press(screen.getByLabelText('Close search'));
  await act(async () => answer());
  await wait(300);
  expect(screen.queryByPlaceholderText('Song or artist')).toBeNull();
  expect(pill()).toBeTruthy();
});
