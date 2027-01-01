// Swiping a song right queues it, starting asks first, searching shows it is working.
import { fireEvent, screen } from '@testing-library/react-native';
import { act } from '@testing-library/react-native';
import { State } from 'react-native-gesture-handler';
import { fireGestureHandler, getByGestureTestId } from 'react-native-gesture-handler/jest-utils';
import { dark } from '../colors';
import { standInServer } from '../standIn';
import { ServerError } from '../server';
import { choose, openApp, openAppFresh, press, server, startApp, wait } from '../test-utils/helpers';

afterEach(() => jest.useRealTimers());

// a finger dragged this far across "Calm Down" and let go
async function swipeSong(x: number) {
  await act(async () => {
    fireGestureHandler(getByGestureTestId('swipe-s6'), [{ state: State.BEGAN }, { state: State.ACTIVE, translationX: 0 }, { translationX: x }, { state: State.END, translationX: x }]);
  });
  await wait(900);
}
const strip = () => Object.assign({}, ...[screen.getByTestId('swipe-colour-s6').props.style].flat());

test('swiping a song right queues it, says so, and does not play it', async () => {
  await openApp();
  const before = server.state.queue.length;
  await swipeSong(120);
  expect(server.state.queue.length).toBe(before + 1);
  expect(server.state.queue.at(-1)!.title).toBe('Calm Down');
  expect(screen.getByText('Added to the queue')).toBeTruthy();
  expect(server.state.calls.filter((c) => c.startsWith('play'))).toEqual([]);
  await wait(3000);
  await wait(500);
  expect(screen.queryByText('Added to the queue')).toBeNull();
});

test('a small or leftward swipe queues nothing', async () => {
  await openApp();
  const before = server.state.queue.length;
  await swipeSong(40);
  await swipeSong(-120);
  expect(server.state.queue.length).toBe(before);
});

test('swiping with nobody on aux queues nothing and says why', async () => {
  await openAppFresh();
  await swipeSong(120);
  expect(screen.getByText('Nobody is on aux yet.')).toBeTruthy();
  expect(server.state.queue).toEqual([]);
});

test('the swipe is coloured for whoever is queueing', async () => {
  await openApp();
  expect(strip().backgroundColor).toBe(dark.me);
});

test('on her phone the swipe is blue', async () => {
  await startApp(standInServer({ service: 'apple' }));
  expect(strip().backgroundColor).toBe(dark.her);
});

test('it says "added" without waiting for Spotify to be told', async () => {
  await openApp();
  jest.spyOn(server, 'tick').mockImplementation(() => new Promise(() => {}));
  await swipeSong(120);
  expect(screen.getByText('Added to the queue')).toBeTruthy();
});

test('no answer to a queue says it may be there, so you do not queue it twice', async () => {
  await openApp();
  jest.spyOn(server, 'queueAdd').mockImplementation(() => new Promise(() => {}));
  await swipeSong(120);
  await wait(10000);
  expect(screen.getByText('It may have been added. Check the queue')).toBeTruthy();
});

test('the "added" note lets touches through to the songs under it', async () => {
  await openApp();
  await swipeSong(120);
  expect(screen.getByTestId('queued-note', { includeHiddenElements: true }).props.pointerEvents).toBe('none');
});

test('"I\'m on aux" never starts a session without a yes', async () => {
  await openAppFresh();
  await press(screen.getByText("I'm on aux"));
  expect(screen.getByText('Start a session?')).toBeTruthy();
  await press(screen.getByText('Not now'));
  expect(server.state.calls).toEqual([]);
  expect(screen.getByText("I'm on aux")).toBeTruthy();
});

test('if she starts while your question is open, saying yes plays nothing on her session', async () => {
  const motion = require('../Motion');
  const real = motion.Springy;
  let tap = () => {}; // what Start does, kept like a finger already on its way: the question goes when she starts
  const watched = jest.spyOn(motion, 'Springy').mockImplementation((props: any) => {
    if (props.children?.props?.children === 'Start') tap = props.onPress;
    return real(props);
  });
  await openAppFresh();
  await press(screen.getByText('Calm Down'));
  expect(screen.getByText('Start')).toBeTruthy();
  await server.onAux('mix', false);
  await wait(4000);
  server.state.calls.length = 0;
  await act(async () => tap());
  watched.mockRestore();
  await wait(900);
  expect(server.state.calls).toEqual([]);
  expect(server.state.commands).toEqual([]);
});

test('a search that has not answered shows that it is loading', async () => {
  await openAppFresh();
  jest.spyOn(server, 'search').mockImplementation(() => new Promise(() => {}));
  await press(screen.getByLabelText('Add songs'));
  await fireEvent.changeText(screen.getByPlaceholderText('Song or artist'), 'halo');
  await fireEvent(screen.getByPlaceholderText('Song or artist'), 'submitEditing');
  await wait(100);
  expect(screen.getByTestId('loading')).toBeTruthy();
});

// rows you scroll past must not shrink and spring back under your finger
test('touching a song or the cover to scroll does not make it bounce', async () => {
  await openAppFresh();
  for (const target of [screen.getByTestId('row-Calm Down'), screen.getByTestId('cover')]) {
    await fireEvent(target, 'pressIn');
    await wait(50);
    expect(Object.assign({}, ...[target.props.style].flat()).transform).toBeUndefined();
    expect(target.props.onPress ?? target.props.onClick).toBeDefined();
  }
});

// hold a song and choose Remove, then answer the question
async function removeSong(title: string, answer: 'Remove' | 'Keep it') {
  await fireEvent(screen.getByTestId(`row-${title}`), 'longPress');
  await choose('Remove from Car Mix');
  await choose(answer);
  await wait(900);
}

test('removing a song asks first, then takes it out of the Mix', async () => {
  await openAppFresh();
  await removeSong('Calm Down', 'Keep it');
  expect(screen.getByTestId('row-Calm Down')).toBeTruthy();
  await removeSong('Calm Down', 'Remove');
  expect(screen.queryByTestId('row-Calm Down')).toBeNull();
  expect((await server.songs('mix')).map((s) => s.title)).not.toContain('Calm Down');
});

test('removing the song that is playing keeps its name on the player and leaves the music alone', async () => {
  await openApp();
  const title = screen.getByTestId('mini-title').props.children;
  await removeSong(title, 'Remove');
  expect(screen.queryByTestId(`row-${title}`)).toBeNull();
  expect(screen.getByTestId('mini-title').props.children).toBe(title);
  expect(server.state.calls.filter((c) => /^(pause|next|play)/.test(c))).toEqual([]);
});

test('a removal that fails says so and keeps the song', async () => {
  await openAppFresh();
  server.removeSong = async () => {
    throw new ServerError('offline', "Couldn't reach sosu. Try again.");
  };
  await removeSong('Calm Down', 'Remove');
  expect(screen.getByTestId('row-Calm Down')).toBeTruthy();
  expect(screen.getByText("Couldn't reach sosu. Try again.")).toBeTruthy();
});

test('if only the answer to a removal is lost, the song still goes', async () => {
  await openAppFresh();
  const real = server.removeSong.bind(server);
  server.removeSong = async (id) => {
    await real(id);
    throw new ServerError('offline', "Couldn't reach sosu. Try again.");
  };
  await removeSong('Calm Down', 'Remove');
  expect(screen.queryByTestId('row-Calm Down')).toBeNull();
});
