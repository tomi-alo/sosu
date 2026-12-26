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

// a list that has a size and can be scrolled, and a way to draw frames by hand
function realList(offset: number) {
  const reanimated = jest.requireMock('react-native-reanimated');
  const scroll = { value: offset, times: 0 };
  let frame = () => {};
  jest.spyOn(reanimated, 'useFrameCallback').mockImplementation(((callback: () => void) => (frame = callback)) as never);
  jest.spyOn(reanimated, 'measure').mockReturnValue({ pageY: 200, height: 600 } as never);
  jest.spyOn(reanimated, 'useScrollOffset').mockReturnValue(scroll as never);
  jest.spyOn(reanimated, 'scrollTo').mockImplementation(((_: unknown, _x: number, y: number) => {
    scroll.value = y;
    scroll.times++;
  }) as never);
  return { scroll, frames: () => act(async () => Array.from({ length: 10 }, () => frame())) };
}

async function holdAt(row: number, start: number, then?: number) {
  const { scroll, frames } = realList(300);
  await openApp();
  await openQueue();
  const id = `drag-${server.state.queue[row].id}`;
  const grip = () => getByGestureTestId(id) as any;
  await act(async () => grip().config.onBegin({ absoluteY: start }));
  if (then !== undefined) await act(async () => grip().config.onUpdate({ absoluteY: then }));
  await frames();
  await act(async () => grip().config.onFinalize({}));
  return { scrolled: scroll.times > 0, saved: server.state.calls.length > 0 };
}

test('resting a finger on a handle near the edge scrolls nothing and moves nothing', async () => {
  expect(await holdAt(2, 210)).toEqual({ scrolled: false, saved: false });
});

test('a finger that trembles near the edge does not scroll either', async () => {
  expect(await holdAt(2, 210, 212)).toEqual({ scrolled: false, saved: false });
});

test('dragging to the edge still scrolls the list and moves the song', async () => {
  expect(await holdAt(2, 400, 210)).toEqual({ scrolled: true, saved: true });
});
