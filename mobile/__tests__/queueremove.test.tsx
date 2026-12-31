// Taking a song out of the queue: swipe it left. There is no button for it.
import { act, fireEvent, screen } from '@testing-library/react-native';
import { AccessibilityInfo, StyleSheet } from 'react-native';
import { dragSong, openApp, openQueue, server, swipeQueued, wait } from '../test-utils/helpers';

beforeEach(openApp);
afterEach(() => jest.useRealTimers());

const titles = () => server.state.queue.map((song) => song.title);
const removals = () => server.state.calls.filter((call) => call.startsWith('queueRemove'));
const row = (title: string) => screen.queryByTestId(`queued-${title}`);

test('swiping a queued song left takes it out at once, with no question', async () => {
  await openQueue();
  const [first, second, ...rest] = titles();
  await swipeQueued(1, -100);
  expect(row(second)).toBeNull();
  expect(row(first)).toBeTruthy();
  expect(titles()).toEqual([first, ...rest]);
  expect(screen.queryByTestId('card')).toBeNull();
});

test.each([['a short swipe left', -60], ['a long swipe right', 200]])('%s leaves the song in the queue', async (_name, x) => {
  await openQueue();
  const before = titles();
  await swipeQueued(1, x);
  expect(row(before[1])).toBeTruthy();
  expect(removals()).toEqual([]);
});

test('the song Spotify already has does not leave when swiped', async () => {
  server.state.queue[0].status = 'sent';
  await wait(4000);
  await openQueue();
  const [first] = titles();
  await swipeQueued(0, -100);
  expect(row(first)).toBeTruthy();
  expect(removals()).toEqual([]);
});

test('a song that may not have queued can still be swiped away', async () => {
  server.state.queue[0].status = 'unconfirmed';
  await wait(4000);
  await openQueue();
  await swipeQueued(0, -100);
  expect(removals()).toHaveLength(1);
});

test('no cross to tap, and every heart sits the same distance from the edge', async () => {
  server.state.queue[0].status = 'sent';
  await wait(4000);
  await openQueue();
  expect(screen.queryByLabelText('Remove')).toBeNull();
  const after = screen.getAllByLabelText(/'s song$/).map((heart) => {
    const line = heart.parent!.children as any[];
    // the handle sits in a wrapper of its own that takes the finger
    const width = (node: any): number => StyleSheet.flatten(node.props.style)?.width ?? width(node.children[0]);
    return line.slice(line.indexOf(heart) + 1).map(width);
  });
  expect(after).toEqual([[44], [44], [44], [44]]);
});

test.each([['flies off', false, [-750]], ['goes without flying off', true, []]])('a song swiped away %s when Reduce Motion is %s', async (_name, on, expected) => {
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(on);
  const timing = jest.spyOn(jest.requireMock('react-native-reanimated'), 'withTiming'); // before the rows are made, which keep the one they start with
  await openQueue();
  await swipeQueued(1, -100);
  expect(timing.mock.calls.map(([to]) => to).filter((to) => to === -750)).toEqual(expected); // the test screen is 750 wide
  expect(removals()).toHaveLength(1);
  timing.mockRestore();
});

test('a song can still be dragged to another place', async () => {
  await openQueue();
  const [first, second, third, fourth] = titles();
  await dragSong(2, -2);
  await wait(100);
  expect(titles()).toEqual([third, first, second, fourth]);
});

test('nothing can be swiped away while a song is being dragged', async () => {
  const { getByGestureTestId } = jest.requireActual('react-native-gesture-handler/jest-utils');
  await openQueue();
  await act(async () => getByGestureTestId(`drag-${server.state.queue[2].id}`).config.onBegin({ absoluteY: 400 }));
  await swipeQueued(1, -100);
  expect(removals()).toEqual([]);
});

test('VoiceOver can remove a song without swiping, except the one Spotify has', async () => {
  server.state.queue[0].status = 'sent';
  await wait(4000);
  await openQueue();
  const [first, second] = titles();
  expect(row(first)!.props.accessibilityActions).toBeUndefined();
  expect(row(second)!.props.accessibilityActions).toEqual([{ name: 'remove', label: 'Remove' }]);
  await fireEvent(row(second)!, 'accessibilityAction', { nativeEvent: { actionName: 'remove' } });
  await wait(100);
  expect(titles()).not.toContain(second);
});

test('"queued by" is not squeezed against the artist', async () => {
  await openQueue();
  for (const line of screen.getAllByText(/^queued by/)) expect(StyleSheet.flatten(line.props.style).marginTop).toBe(4);
});
