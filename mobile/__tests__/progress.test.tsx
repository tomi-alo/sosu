// The small player above "I'm on aux" shows how far into the song you are.
import { screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { looked, openApp, openQueue, press, server, wait } from '../test-utils/helpers';

beforeEach(openApp);
afterEach(() => jest.useRealTimers());

const filled = () => parseFloat(StyleSheet.flatten(screen.getByTestId('mini-progress').props.style).width);

test('the line moves along as the song plays, and stops when you pause', async () => {
  const early = filled();
  expect(early).toBeLessThan(10);
  await wait(50000); // a quarter of a 200 second song
  expect(filled()).toBeGreaterThan(early + 20);
  await press(screen.getByLabelText('Pause'));
  const paused = filled();
  await wait(30000);
  expect(filled()).toBe(paused);
});

test('a new song starts the line again', async () => {
  Object.assign(server.state.drive!, { progressMs: 100000, lookedAt: 'halfway' });
  await wait(4000);
  expect(filled()).toBeGreaterThan(40);
  await press(screen.getByText('Calm Down'));
  expect(filled()).toBeLessThan(10); // at once, before anyone has looked at Spotify
  await looked();
  expect(filled()).toBeLessThan(10);
});

test('the line above the circle queue moves too', async () => {
  await openQueue();
  const line = () => parseFloat(StyleSheet.flatten(screen.getByTestId('strip-progress').props.style).width);
  const early = line();
  await wait(50000);
  expect(line()).toBeGreaterThan(early + 20);
});
