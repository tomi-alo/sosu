// What the bottom player shows between your swipe and hearing which song it is now.
import { act, fireEvent, screen } from '@testing-library/react-native';
import { Alert } from 'react-native';
import { State } from 'react-native-gesture-handler';
import { fireGestureHandler, getByGestureTestId } from 'react-native-gesture-handler/jest-utils';
import type { ApplePlayer, Wanted } from '../modules/apple-player';
import { ServerError } from '../server';
import { standInServer } from '../standIn';
import { miniTitle, openApp, press, server, startApp, wait } from '../test-utils/helpers';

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
    if (call[1] !== 'previous') return real(...call);
    await new Promise((done) => setTimeout(done, 500));
    throw new ServerError('x', 'No.');
  });
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await swipe(150);
  await swipe(-150);
  for (let i = 0; i < 4; i++) await wait(600); // one step at a time, so the screen redraws in between
  expect(miniTitle()).toBe('Dance For You');
});

test('on her own phone, a next that fails puts the song back and lets her try again', async () => {
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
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
