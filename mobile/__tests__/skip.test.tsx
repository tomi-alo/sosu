// What the bottom player shows between your swipe and hearing which song it is now.
import { act, fireEvent, screen } from '@testing-library/react-native';
import { Animated } from 'react-native';
import { State } from 'react-native-gesture-handler';
import { fireGestureHandler, getByGestureTestId } from 'react-native-gesture-handler/jest-utils';
import type { ApplePlayer, Wanted } from '../modules/apple-player';
import { ServerError } from '../server';
import { standInServer } from '../standIn';
import { miniTitle, openApp, openPlayer, press, server, startApp, wait } from '../test-utils/helpers';

afterEach(() => jest.useRealTimers());

const waiting = () => screen.queryByTestId('mini-empty') !== null;

async function swipe(x: number) {
  await act(async () => {
    fireGestureHandler(getByGestureTestId('mini-swipe'), [
      { state: State.BEGAN },
      { state: State.ACTIVE, translationX: 0 },
      { translationX: x },
      { state: State.END, translationX: x, velocityX: 0 },
    ]);
  });
  await wait(100);
}

test('"previous" that only restarts the song stops waiting once the server has answered', async () => {
  await openApp();
  jest.spyOn(server, 'player').mockImplementation(async () => {
    Object.assign(server.state.drive!, { progressMs: 60000, lookedAt: 'restarted' }); // heard about late
    return {};
  });
  await swipe(150);
  await wait(500);
  expect(waiting()).toBe(false);
  expect(miniTitle()).toBe('Great Guy');
});

test('an older tap that fails does not stop us waiting for the skip that came after it', async () => {
  await openApp();
  const real = server.player.bind(server);
  jest.spyOn(server, 'player').mockImplementation(async (...call) => {
    await new Promise((done) => setTimeout(done, call[1] === 'previous' ? 500 : 1500));
    if (call[1] !== 'previous') return real(...call);
    throw new ServerError('x', 'No.');
  });
  await swipe(150);
  await swipe(-150);
  await wait(800); // "previous" has failed, and "next" has no answer yet
  expect(waiting()).toBe(true);
  for (let i = 0; i < 4; i++) await wait(600); // one step at a time, so the screen redraws in between
  expect(miniTitle()).toBe('Dance For You');
});

test('on her own phone, a next that fails puts the song back and lets her try again', async () => {
  let entries: Wanted[] = [];
  const player: ApplePlayer = {
    authorize: async () => true,
    start: async (songs) => ((entries = songs), []),
    setUpcoming: async () => {},
    play: async () => {},
    pause: async () => {},
    next: jest.fn(async () => Promise.reject(new Error('no'))),
    previous: async () => {},
    state: async () => ({ trackId: entries[0]?.trackId ?? null, playing: true, progressMs: 0 }),
  };
  await startApp(standInServer({ service: 'apple' }), player);
  await press(screen.getByText("I'm on aux"));
  await press(screen.getByText('Start'));
  for (let i = 0; i < 3; i++) await wait(1000);
  await swipe(-150);
  await wait(500);
  expect(waiting()).toBe(false);
  await swipe(-150);
  expect(player.next).toHaveBeenCalledTimes(2);
});

test('tapping the song again before a slow "next" answers does not bring the empty card back', async () => {
  await openApp();
  const real = server.player.bind(server);
  jest.spyOn(server, 'player').mockImplementation(async (...call) => {
    if (call[1] !== 'next') return real(...call);
    await new Promise((done) => setTimeout(done, 500));
    return {};
  });
  await swipe(-150);
  await press(screen.getAllByText('Great Guy')[0]); // the song in the list, while "next" is still on its way
  for (let i = 0; i < 4; i++) await wait(600);
  expect(miniTitle()).toBe('Great Guy');
  expect(waiting()).toBe(false);
});

test('"previous" slides the big player backwards', async () => {
  await openApp();
  jest.spyOn(server, 'player').mockImplementation(async () => {
    Object.assign(server.state.drive!, { trackId: 't-dance', progressMs: 0, lookedAt: 'went back' });
    return {};
  });
  await openPlayer();
  const timing = jest.spyOn(Animated, 'timing');
  await press(screen.getAllByLabelText('Previous').at(-1)!);
  await wait(600);
  // the old song's way out: -1 is to the left, as for "next"; 1 is to the right
  expect(timing.mock.calls.filter(([, how]) => how.duration === 160).map(([, how]) => how.toValue)).toEqual([1]);
  timing.mockRestore();
});
