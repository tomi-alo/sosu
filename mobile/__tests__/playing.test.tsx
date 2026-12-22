// Playing songs: what a tap, a skip and the end of a song do.
import { screen, fireEvent, within } from '@testing-library/react-native';
import { Animated } from 'react-native';
import { choose, last, miniTitle, openApp, openPlayer, openQueue, playerTitle, press, swipe, wait } from '../test-utils/helpers';

beforeEach(openApp);
afterEach(() => jest.useRealTimers());

const rowFor = (title: string) => screen.getAllByText(title)[0]; // the Mix list is drawn first
const queueSize = async () => {
  await openQueue();
  return screen.getAllByLabelText('Remove').length;
};

test('tapping a song plays it right away and leaves the queue alone', async () => {
  await press(rowFor('Calm Down'));
  expect(miniTitle()).toBe('Calm Down');
  expect(await queueSize()).toBe(4);
  expect(screen.queryAllByText('Calm Down')).toHaveLength(3); // Mix list, mini player, top of the queue screen: not in the queue itself
});

test('only the song that is playing is marked, and the mark follows it and shows a pause', async () => {
  const marked = (title: string) => within(screen.getByTestId(`row-${title}`)).queryByLabelText(/^(Playing|Paused)$/);
  expect(marked('Great Guy')).toBeTruthy();
  await press(rowFor('Calm Down'));
  expect(marked('Calm Down')).toBeTruthy();
  expect(marked('Great Guy')).toBeNull();
  await press(screen.getByLabelText('Pause'));
  expect(marked('Calm Down')!.props.accessibilityLabel).toBe('Paused');
});

test('holding a song offers the menu and does not play it', async () => {
  await fireEvent(rowFor('Calm Down'), 'longPress');
  await choose('Add to queue');
  expect(miniTitle()).toBe('Great Guy');
  expect(await queueSize()).toBe(5);
});

test('queueing her song keeps her heart, and says who queued it', async () => {
  await fireEvent(rowFor('Calm Down'), 'longPress');
  await choose('Add to queue');
  await openQueue();
  // the new song is the last row in the queue
  expect(last(screen.getAllByLabelText(/'s song$/)).props.accessibilityLabel).toBe("Her's song");
  expect(last(screen.getAllByText(/^queued by/)).props.children.join('')).toBe('queued by Tomi');
});

test('next takes the queue first, and removes that song from it', async () => {
  await openPlayer();
  await press(screen.getByLabelText('Next'));
  expect(playerTitle()).toBe('Dance For You');
  await press(screen.getByText(/Up next:/));
  expect(screen.getAllByLabelText('Remove')).toHaveLength(3);
});

test('with an empty queue, next carries on down the Mix', async () => {
  await openQueue();
  while (screen.queryAllByLabelText('Remove').length) await press(screen.getAllByLabelText('Remove')[0]);
  await swipe('queue-swipe', 300); // back to the player
  await press(screen.getByLabelText('Next'));
  expect(playerTitle()).toBe('Dance For You'); // second in the Mix, after Great Guy
});

test('previous restarts a song that is more than 3 seconds in, then goes back', async () => {
  await openPlayer();
  await press(screen.getByLabelText('Next'));
  await wait(6000);
  await press(screen.getByLabelText('Previous'));
  expect(playerTitle()).toBe('Dance For You'); // restarted, not gone back
  expect(screen.getByText(/^0:0[01]$/)).toBeTruthy();
  await press(screen.getByLabelText('Previous'));
  expect(playerTitle()).toBe('Great Guy');
});

test('previous with nothing before does nothing', async () => {
  await openPlayer();
  await press(screen.getByLabelText('Previous'));
  expect(playerTitle()).toBe('Great Guy');
});

test('a song that ends moves on to the next in the queue', async () => {
  await wait(202000);
  expect(miniTitle()).toBe('Dance For You');
});

test('pause stops the clock', async () => {
  await openPlayer();
  await press(last(screen.getAllByLabelText('Pause')));
  const before = screen.getByText(/^0:0\d$/).props.children;
  await wait(30000);
  expect(screen.getByText(/^0:0\d$/).props.children).toBe(before);
});

test('two quick taps on next skip only one song', async () => {
  await openPlayer();
  await fireEvent.press(screen.getByLabelText('Next'));
  await fireEvent.press(screen.getByLabelText('Next'));
  await wait(900);
  expect(playerTitle()).toBe('Dance For You');
});

test('next, then previous, then next plays the same songs: the queued one is not lost', async () => {
  await openPlayer();
  await press(screen.getByLabelText('Next'));
  await press(screen.getByLabelText('Previous'));
  expect(playerTitle()).toBe('Great Guy');
  await press(screen.getByLabelText('Next'));
  expect(playerTitle()).toBe('Dance For You');
});

test('tapping next just as a song ends does not play one song twice', async () => {
  await openPlayer();
  // in tests animations finish almost at once, so make them take as long as on the phone
  jest.spyOn(Animated, 'timing').mockImplementation(
    (_value, config) =>
      ({ start: (done?: (result: { finished: boolean }) => void) => setTimeout(() => done?.({ finished: true }), config.duration), stop() {}, reset() {} }) as never,
  );
  await wait(198900); // about a tenth of a second before the end
  await fireEvent.press(screen.getByLabelText('Next'));
  await wait(195); // the song ends now, while the old cover is still sliding away
  await wait(2000);
  await press(screen.getByText(/Up next:/));
  expect(screen.getAllByLabelText('Remove')).toHaveLength(2); // two songs went by, so two left the queue
});
