// Closing sosu on the Spotify phone and opening it again while it is on aux.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { dismissCard } from '../Cards';
import { standInServer } from '../standIn';
import { press, startApp, wait } from '../test-utils/helpers';

beforeEach(() => AsyncStorage.clear());
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

async function seconds(n: number) {
  for (let i = 0; i < n; i++) await wait(1000);
}

async function reopen(fake = standInServer({ driving: true })) {
  const player = jest.spyOn(fake, 'player');
  jest.useFakeTimers();
  await startApp(fake, undefined, undefined, true);
  await seconds(3);
  return { fake, player };
}
const actions = (player: jest.SpyInstance) => player.mock.calls.map((call) => call[1]);

test('reopening while you are on aux asks, and Spotify is left playing', async () => {
  const { player } = await reopen();
  expect(screen.getByText('Still on aux?')).toBeTruthy();
  expect(actions(player)).toEqual([]);
});

test('Keep playing changes nothing while music plays', async () => {
  const { player } = await reopen();
  await press(screen.getByText('Keep playing'));
  await seconds(3);
  expect(screen.queryByText('Still on aux?')).toBeNull();
  expect(actions(player)).toEqual([]);
});

test('End session ends it', async () => {
  const { fake, player } = await reopen();
  await press(screen.getByText('End session'));
  await seconds(3);
  expect(actions(player)).toEqual(['end']);
  expect(fake.state.drive).toBeNull();
});

test('paused, it stays paused until Keep playing starts it', async () => {
  const fake = standInServer({ driving: true });
  fake.state.drive!.isPlaying = false;
  const { player } = await reopen(fake);
  expect(screen.getByText('Still on aux?')).toBeTruthy();
  expect(actions(player)).toEqual([]);
  await press(screen.getByText('Keep playing'));
  await seconds(3);
  expect(actions(player)).toEqual(['resume']);
});

test('coming back from another app does not ask again', async () => {
  const listen = jest.spyOn(AppState, 'addEventListener');
  await reopen();
  await press(screen.getByText('Keep playing'));
  for (const state of ['background', 'active'] as const) {
    await act(async () => listen.mock.calls.forEach(([, heard]) => heard(state)));
  }
  await seconds(5);
  expect(screen.queryByText('Still on aux?')).toBeNull();
});

test('whoever is not on aux is never asked', async () => {
  const fake = standInServer({ driving: true, startedBy: 'her' });
  await reopen(fake);
  expect(screen.queryByText('Still on aux?')).toBeNull();
});

test('a session you start yourself asks nothing', async () => {
  await reopen(standInServer());
  await press(screen.getByText("I'm on aux"));
  await press(screen.getByText('Start'));
  await seconds(5);
  expect(screen.queryByText('Still on aux?')).toBeNull();
});

async function swipeAway() {
  await act(async () => dismissCard());
  await seconds(3);
}

test('swiped away, it does not come back when she takes over and hands aux back', async () => {
  const { fake } = await reopen();
  await swipeAway();
  Object.assign(fake.state.drive!, { hostId: 'her', service: 'apple' });
  await seconds(5);
  Object.assign(fake.state.drive!, { hostId: 'tomi', service: 'spotify' });
  await seconds(5);
  expect(screen.queryByText('Still on aux?')).toBeNull();
});

test('swiped away, using the player counts as keep playing', async () => {
  const { fake, player } = await reopen();
  player.mockResolvedValue({ paused: false }); // the session stays as it was
  await swipeAway();
  await press(screen.getByText("You're on aux"));
  await press(screen.getByText('End session'));
  await seconds(5);
  expect(fake.state.drive).toBeTruthy();
  expect(screen.queryByText('Still on aux?')).toBeNull();
});
