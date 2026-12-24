// The small player above "I'm on aux" shows how far into the song you are.
import { screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { looked, openApp, openQueue, press, wait } from '../test-utils/helpers';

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
  await wait(100000);
  await press(screen.getByText('Calm Down'));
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
