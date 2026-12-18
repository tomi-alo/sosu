// Swipes and drags.
import { screen, fireEvent } from '@testing-library/react-native';
import { drag, miniTitle, openApp, openPlayer, openQueue, playerTitle, wait } from '../test-utils/helpers';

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

test('swiping down on the player closes it', async () => {
  await openPlayer();
  await drag(screen.getByTestId('player-title'), [0, 300]);
  expect(playerOpen()).toBe(false);
});

test('a small swipe down leaves the player open', async () => {
  await openPlayer();
  await wait(100);
  await drag(screen.getByTestId('player-title'), [0, 30]);
  expect(playerOpen()).toBe(true);
});

test('swiping down on the queue goes back to the player, not out', async () => {
  await openQueue();
  await drag(screen.getByText('Up next'), [0, 300]);
  expect(queueOpen()).toBe(false);
  expect(playerOpen()).toBe(true);
});

test('dragging the time bar jumps there and never closes the player', async () => {
  await openPlayer();
  const bar = screen.getByTestId('time-bar');
  await fireEvent(bar, 'layout', { nativeEvent: { layout: { width: 300 } } });
  await drag(bar, [60, 200], { from: [20, 600], locationX: 0 }); // a fifth along, drifting well downwards
  expect(screen.getByText(/^0:4\d$/)).toBeTruthy(); // a fifth of 3:20
  expect(playerOpen()).toBe(true);
  expect(playerTitle()).toBe('Great Guy');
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
  const step = (2 * Math.PI) / 14;
  const from: [number, number] = [0, -100];
  await drag(screen.getByLabelText('Spin to browse the queue'), [100 * Math.sin(step), 100 - 100 * Math.cos(step)], { from });
  expect(screen.getByTestId('circle-place').props.children).toBe('#2');
  expect(screen.getByTestId('circle-caption').props.children).toBe('Run the World (Girls)');
  expect(queueOpen()).toBe(true);
});
