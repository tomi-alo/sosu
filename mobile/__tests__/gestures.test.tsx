// Swipes and drags.
import { act, screen, fireEvent } from '@testing-library/react-native';
import { State } from 'react-native-gesture-handler';
import { fireGestureHandler, getByGestureTestId } from 'react-native-gesture-handler/jest-utils';
import { drag, miniTitle, openApp, openPlayer, openQueue, playerTitle, swipe, wait } from '../test-utils/helpers';

beforeEach(openApp);
afterEach(() => jest.useRealTimers());

const miniWords = () => screen.getByTestId('mini-title');
const playerOpen = () => screen.queryByTestId('player-title') !== null;
const queueOpen = () => screen.queryByLabelText('Spin to browse the queue') !== null;

test('swiping the mini player left plays the next song', async () => {
  await drag(miniWords(), [-150, 0]);
  expect(miniTitle()).toBe('Dance For You');
  expect(playerOpen()).toBe(false);
});

test('swiping the mini player right goes back a song', async () => {
  await drag(miniWords(), [-150, 0]);
  await drag(miniWords(), [150, 0]);
  expect(miniTitle()).toBe('Great Guy');
});

test('a small swipe on the mini player changes nothing', async () => {
  await drag(miniWords(), [-30, 0]);
  expect(miniTitle()).toBe('Great Guy');
});

test('pulling the player down closes it', async () => {
  await openPlayer();
  await swipe('player-swipe', 300);
  expect(playerOpen()).toBe(false);
});

test('a short slow pull down leaves the player open', async () => {
  await openPlayer();
  await swipe('player-swipe', 40);
  expect(playerOpen()).toBe(true);
});

test('a quick flick down closes it even when short', async () => {
  await openPlayer();
  await swipe('player-swipe', 40, 1500);
  expect(playerOpen()).toBe(false);
});

test('swiping up on the player opens the queue', async () => {
  await openPlayer();
  await swipe('player-swipe', -300);
  expect(queueOpen()).toBe(true);
});

test('a short slow swipe up stays on the player', async () => {
  await openPlayer();
  await swipe('player-swipe', -40);
  expect(queueOpen()).toBe(false);
});

test('pulling the top of the queue down goes back to the player, not out', async () => {
  await openQueue();
  await swipe('queue-swipe', 300);
  expect(queueOpen()).toBe(false);
  expect(playerOpen()).toBe(true);
});

test('dragging the time bar jumps there', async () => {
  await openPlayer();
  await fireEvent(screen.getByTestId('time-bar'), 'layout', { nativeEvent: { layout: { width: 300 } } });
  await act(async () => {
    fireGestureHandler(getByGestureTestId('time-bar-drag'), [
      { state: State.BEGAN, x: 0 },
      { state: State.ACTIVE, translationX: 0 },
      { translationX: 60 },
      { state: State.END, translationX: 60 },
    ]);
  });
  expect(screen.getByText(/^0:4\d$/)).toBeTruthy(); // a fifth of 3:20
  expect(playerOpen()).toBe(true);
});

test('dragging a queued song to the top makes it play next', async () => {
  await openQueue();
  const handles = screen.getAllByLabelText('Drag to reorder');
  await drag(handles[2], [0, -144]); // third row, up two rows of 72
  expect(screen.getByTestId('circle-caption').props.children).toBe('Essence');
  expect(queueOpen()).toBe(true);
});

test('spinning the circle shows later songs and does not close anything', async () => {
  await openQueue();
  expect(screen.getByTestId('circle-place').props.children).toBe('Next');
  // one notch clockwise: from the top of the circle to the next cover
  const step = (2 * Math.PI) / 20;
  const top = { absoluteX: 0, absoluteY: -100 };
  const next = { absoluteX: 100 * Math.sin(step), absoluteY: -100 * Math.cos(step) };
  await act(async () => {
    fireGestureHandler(getByGestureTestId('circle-spin'), [
      { state: State.BEGAN, ...top },
      { state: State.ACTIVE, ...top },
      { ...next },
      { state: State.END, ...next },
    ]);
  });
  await wait(900);
  expect(screen.getByTestId('circle-place').props.children).toBe('#2');
  expect(screen.getByTestId('circle-caption').props.children).toBe('Run the World (Girls)');
  expect(queueOpen()).toBe(true);
});
