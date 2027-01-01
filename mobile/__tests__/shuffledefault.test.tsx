// Every session starts shuffled. Turning it off counts for one session only.
import { screen } from '@testing-library/react-native';
import { looked, openAppFresh, press, server } from '../test-utils/helpers';

afterEach(() => jest.useRealTimers());

const start = async () => {
  await press(screen.getByText("I'm on aux"));
  await press(screen.getByText('Start'));
  await looked();
};
const end = async () => {
  await press(screen.getByText("You're on aux"));
  await press(screen.getByText('End session'));
  expect(server.state.drive).toBeNull();
};
const lit = () => screen.queryByTestId('shuffle-lit') !== null;

test('shuffle is lit as soon as sosu opens', async () => {
  await openAppFresh();
  expect(lit()).toBe(true);
});

test('a session starts shuffled without touching shuffle', async () => {
  await openAppFresh();
  await start();
  expect(server.state.drive!.shuffle).toBe(true);
  expect(lit()).toBe(true);
});

test('turned off just before, that session plays in order', async () => {
  await openAppFresh();
  await press(screen.getByLabelText('Turn shuffle off'));
  expect(lit()).toBe(false);
  await start();
  expect(server.state.drive!.shuffle).toBe(false);
  expect(lit()).toBe(false);
});

test('the session after one that played in order is shuffled again', async () => {
  await openAppFresh();
  await press(screen.getByLabelText('Turn shuffle off'));
  await start();
  expect(server.state.drive!.shuffle).toBe(false);
  await end();
  expect(lit()).toBe(true);
  await start();
  expect(server.state.drive!.shuffle).toBe(true);
});

test('turned off during a session, the next one is shuffled again', async () => {
  await openAppFresh();
  await start();
  await press(screen.getByLabelText('Turn shuffle off'));
  expect(server.state.drive!.shuffle).toBe(false);
  await end();
  expect(lit()).toBe(true);
  await start();
  expect(server.state.drive!.shuffle).toBe(true);
});
