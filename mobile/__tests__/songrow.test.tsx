// The song row: it only redraws when its own song changes, swipes left to remove, and can be picked.
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { createElement, type ComponentProps } from 'react';
import { GestureHandlerRootView, State } from 'react-native-gesture-handler';
import { fireGestureHandler, getByGestureTestId } from 'react-native-gesture-handler/jest-utils';
import { dark } from '../colors';
import type { MixSong } from '../server';
import { choose, openApp, server, wait } from '../test-utils/helpers';

// every row draws one Still, so counting those counts the rows drawn
const mockDrawn: string[] = [];
jest.mock('../Motion', () => {
  const real = jest.requireActual('../Motion');
  return {
    ...real,
    Still: (props: { testID?: string }) => {
      if (props.testID?.startsWith('row-')) mockDrawn.push(props.testID);
      return require('react').createElement(real.Still, props);
    },
  };
});

afterEach(() => jest.useRealTimers());

// required late, so the tests that go through the whole app do not depend on the row's file
const row = () => (require('../SongRow') as typeof import('../SongRow')).SongRow;
type Props = ComponentProps<ReturnType<typeof row>>;

const song = (id: string, title: string) => ({ id, title, artist: 'Rema', seconds: 200, trackId: `t-${id}`, ownerId: 'a' }) as MixSong;
const songs = [song('1', 'Calm Down'), song('2', 'Essence')];
const calls = () => ({ onPress: jest.fn(), onLongPress: jest.fn(), onQueue: jest.fn(), onRemove: jest.fn(), onToggle: jest.fn() });
const props = (one: MixSong, more: Partial<Props>): Props => ({
  song: one, where: '', colors: dark, warm: true, owner: 'Tomi', now: false, paused: false, queueColour: dark.me, ...calls(), ...more,
});

// gestures only work under this
const show = (ui: Parameters<typeof render>[0]) => render(ui, { wrapper: GestureHandlerRootView });

async function drag(id: string, x: number, y = 0, end: State = State.END) {
  await act(async () => {
    fireGestureHandler(getByGestureTestId(`swipe-${id}`), [
      { state: State.BEGAN },
      { state: State.ACTIVE, translationX: 0, translationY: 0 },
      { translationX: x, translationY: y },
      { state: end, translationX: x, translationY: y },
    ]);
  });
}

const redStrip = (id: string) => screen.queryByTestId(`swipe-remove-${id}`, { includeHiddenElements: true });
const flat = (node: { props: Record<string, any> }) => Object.assign({}, ...[node.props.style].flat(Infinity));

test('no row is drawn again while the playback clock ticks', async () => {
  await openApp();
  await wait(5000); // covers and recent songs have arrived
  const progress = () => flat(screen.getByTestId('mini-progress')).width;
  const before = progress();
  mockDrawn.length = 0;
  await wait(10000); // ten ticks and a few looks at the server
  expect(progress()).not.toBe(before);
  expect(mockDrawn).toEqual([]);
});

test('reading the songs again redraws only the rows that changed', async () => {
  await openApp();
  await wait(5000);
  const real = server.songs.bind(server);
  server.songs = async (mixId) => (await real(mixId)).map((one) => ({ ...one })); // fresh objects, as a database gives
  await wait(30000);
  mockDrawn.length = 0;
  server.state.songs = server.state.songs.map((one) => (one.id === 's3' ? { ...one, artist: 'Someone else' } : one));
  await wait(15000);
  expect(screen.getByText(/Someone else/)).toBeTruthy();
  expect(mockDrawn).toEqual(['row-Essence']);
});

test('picking one song draws only its row again', async () => {
  const SongRow = row();
  const stable = calls();
  const list = (picked: string) => songs.map((one) => createElement(SongRow, { key: one.id, ...props(one, { ...stable, selecting: true, selected: one.id === picked }) }));
  const drawn = await show(<>{list('')}</>);
  mockDrawn.length = 0;
  await drawn.rerender(<>{list('2')}</>);
  expect(mockDrawn).toEqual(['row-Essence']);
});

test('swiping a song left asks, and Remove takes it out of the Mix', async () => {
  await openApp();
  await drag('s6', -120);
  await wait(900);
  expect(screen.getByText('Remove Calm Down?')).toBeTruthy();
  expect(screen.getByText('It leaves Car Mix for both of you.')).toBeTruthy();
  expect(screen.getByTestId('row-Calm Down', { includeHiddenElements: true })).toBeTruthy(); // nothing goes before you say yes
  await choose('Remove');
  await wait(900);
  expect(screen.queryByTestId('row-Calm Down')).toBeNull();
});

test('swiping left never queues or plays', async () => {
  await openApp();
  const queued = server.state.queue.length;
  await drag('s6', -120);
  await wait(900);
  expect(server.state.queue.length).toBe(queued);
  expect(server.state.calls.filter((call) => call.startsWith('play'))).toEqual([]);
});

test('a swipe right queues and does not remove, a swipe left removes and does not queue', async () => {
  const SongRow = row();
  const on = calls();
  await show(<SongRow {...props(songs[0], on)} />);
  await drag('1', 120);
  expect(on.onQueue.mock.calls).toEqual([[songs[0]]]);
  expect(on.onRemove).not.toHaveBeenCalled();
  await drag('1', -120);
  expect(on.onRemove.mock.calls).toEqual([[songs[0]]]);
  expect(on.onQueue).toHaveBeenCalledTimes(1);
  expect(on.onPress).not.toHaveBeenCalled();
});

test('a short, vertical or taken-away drag does nothing', async () => {
  const SongRow = row();
  const on = calls();
  await show(<SongRow {...props(songs[0], on)} />);
  await drag('1', -40);
  await drag('1', 40);
  await drag('1', 0, 200);
  await drag('1', -120, 0, State.CANCELLED);
  await drag('1', 120, 0, State.CANCELLED);
  expect([on.onRemove, on.onQueue, on.onPress].map((call) => call.mock.calls.length)).toEqual([0, 0, 0]);
});

test('the red strip is only there once a drag goes left', async () => {
  const SongRow = row();
  await show(<SongRow {...props(songs[0], {})} />);
  await drag('1', 120);
  expect(redStrip('1')).toBeNull();
  await drag('1', -40);
  expect(flat(redStrip('1')!).backgroundColor).toBe('#b3372f');
});

// a changing width lays the row out again on every frame
test('the strips slide, and never change their width', async () => {
  const SongRow = row();
  await show(<SongRow {...props(songs[0], {})} />);
  await drag('1', -40);
  const widths = () => [screen.getByTestId('swipe-colour-1', { includeHiddenElements: true }), redStrip('1')!].map((strip) => flat(strip).width);
  const before = widths();
  await screen.rerender(<SongRow {...props(songs[0], { now: true })} />); // the test's animated styles are read on a redraw
  expect(widths()).toEqual(before);
  expect(before.every((width) => width > 0)).toBe(true);
});

test('while picking, a tap picks and never plays, and swipes and holding are off', async () => {
  const SongRow = row();
  const on = calls();
  await show(<SongRow {...props(songs[0], { ...on, selecting: true })} />);
  await fireEvent.press(screen.getByTestId('row-Calm Down'));
  await fireEvent(screen.getByTestId('row-Calm Down'), 'longPress');
  await drag('1', 120);
  await drag('1', -120);
  expect(on.onToggle.mock.calls).toEqual([[songs[0]]]);
  expect([on.onPress, on.onLongPress, on.onQueue, on.onRemove].map((call) => call.mock.calls.length)).toEqual([0, 0, 0, 0]);
});

test('while picking, a tick takes the heart place and a picked row gets a card', async () => {
  const SongRow = row();
  await show(<SongRow {...props(songs[0], { selecting: true })} />);
  expect(screen.queryByLabelText('added by Tomi')).toBeNull();
  expect(screen.getByTestId('tick-Calm Down')).toBeTruthy();
  expect(flat(screen.getByTestId('row-Calm Down')).backgroundColor).toBeUndefined();
  await screen.rerender(<SongRow {...props(songs[0], { selecting: true, selected: true })} />);
  expect(flat(screen.getByTestId('row-Calm Down')).backgroundColor).toBe(dark.card);
  expect(screen.getByTestId('row-Calm Down').props.accessibilityState).toMatchObject({ selected: true });
});

test('a song added by hand says so', async () => {
  const SongRow = row();
  await show(<SongRow {...props(songs[0], {})} />);
  expect(screen.queryByText('by hand')).toBeNull();
  await screen.rerender(<SongRow {...props(songs[0], { byHand: true })} />);
  expect(screen.getByText('by hand')).toBeTruthy();
});

// its icon is held still while the strip is slid away, so only clipping keeps it off the row
test('the swipe strips cut off their icons', async () => {
  await openApp();
  const id = server.state.songs[0].id;
  expect(flat(screen.getByTestId(`swipe-colour-${id}`, { includeHiddenElements: true })).overflow).toBe('hidden');
});
