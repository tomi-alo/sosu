// Swipes and drags.
import { act, screen } from '@testing-library/react-native';
import { State } from 'react-native-gesture-handler';
import { fireGestureHandler, getByGestureTestId } from 'react-native-gesture-handler/jest-utils';
import { dragSong, looked, miniTitle, openApp, openPlayer, openQueue, server, swipe, wait } from '../test-utils/helpers';

beforeEach(openApp);
afterEach(() => jest.useRealTimers());

const playerOpen = () => screen.queryByTestId('player-title') !== null;
const queueOpen = () => screen.queryByLabelText('Spin to browse the queue') !== null;

async function swipeMini(x: number, speed = 0) {
  await act(async () => {
    fireGestureHandler(getByGestureTestId('mini-swipe'), [
      { state: State.BEGAN },
      { state: State.ACTIVE, translationX: 0 },
      { translationX: x },
      { state: State.END, translationX: x, velocityX: speed },
    ]);
  });
  await wait(900);
}

test('swiping the mini player left plays the next song', async () => {
  await swipeMini(-150);
  await looked();
  expect(miniTitle()).toBe('Dance For You');
  expect(playerOpen()).toBe(false);
});

test('swiping the mini player right goes back a song', async () => {
  await swipeMini(-150);
  await looked();
  await swipeMini(150);
  await looked();
  expect(miniTitle()).toBe('Great Guy');
  expect(server.state.calls).toContain('previous');
});

test('a small swipe on the mini player changes nothing', async () => {
  await swipeMini(-30);
  await looked();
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

test('dragging a queued song to the top makes it play next', async () => {
  await openQueue();
  await dragSong(2, -2); // third row, up two rows
  expect(screen.getByTestId('circle-caption').props.children).toBe('Essence');
  expect(server.state.calls).toEqual([expect.stringMatching(/^queueMove q\d+ 1$/)]);
  expect(queueOpen()).toBe(true);
});

test('spinning the circle shows later songs and does not close anything', async () => {
  await openQueue();
  expect(screen.getByTestId('circle-place').props.children).toBe('Next');
  // one notch clockwise: from the top of the circle to the next cover
  const step = (2 * Math.PI) / 20;
  // where the finger is inside the wheel; the test screen is 750 by 1334
  const middle = Math.min(750 - 96, 1334 * 0.32) / 2;
  const top = { x: middle, y: middle - 100 };
  const next = { x: middle + 100 * Math.sin(step), y: middle - 100 * Math.cos(step) };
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
