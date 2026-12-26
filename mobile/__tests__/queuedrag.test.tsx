import { act, screen } from '@testing-library/react-native';
import { getByGestureTestId } from 'react-native-gesture-handler/jest-utils';
import { edgeSpeed } from '../CircleQueue';
import { dragSong, openApp, openQueue, server, wait } from '../test-utils/helpers';

test('a refresh that lands while a move is still saving does not put the old order back', async () => {
  await openApp();
  await openQueue();
  let save = () => {};
  const real = server.queueMove.bind(server);
  jest.spyOn(server, 'queueMove').mockImplementation((...args) => new Promise((resolve) => (save = () => resolve(real(...args)))));
  await dragSong(2, -2);
  expect(screen.getByTestId('circle-caption').props.children).toBe('Essence');
  await wait(4000); // the 3 second look reads the server, which has not saved yet
  expect(screen.getByTestId('circle-caption').props.children).toBe('Essence');
  await act(async () => save());
  await wait(100);
  expect(screen.getByTestId('circle-caption').props.children).toBe('Essence');
});

test('holding a song near either edge of the list scrolls it, and the middle does not', () => {
  const [top, height] = [200, 600];
  expect(edgeSpeed(210, top, height)).toBeLessThan(0);
  expect(edgeSpeed(100, top, height)).toBeLessThan(0); // dragged past the edge, onto the player
  expect(edgeSpeed(790, top, height)).toBeGreaterThan(0);
  expect(edgeSpeed(500, top, height)).toBe(0);
});

test('touching the handle without moving saves nothing', async () => {
  await openApp();
  await openQueue();
  await dragSong(2, 0);
  expect(server.state.calls).toEqual([]);
});

test('a song starting while you only hold another does not move the one you hold', async () => {
  await openApp();
  await openQueue();
  const grip = getByGestureTestId(`drag-${server.state.queue[2].id}`) as any;
  await act(async () => grip.config.onBegin({ absoluteY: 400 }));
  server.state.queue.shift(); // the top song starts playing
  await wait(4000);
  await act(async () => grip.config.onFinalize({}));
  expect(server.state.calls).toEqual([]);
});
