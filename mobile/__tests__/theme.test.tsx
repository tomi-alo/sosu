// Light or dark: follow the phone, unless this person chooses.
import { screen } from '@testing-library/react-native';
import * as ReactNative from 'react-native';
import { openApp, press } from '../test-utils/helpers';

const phone = jest.requireMock('react-native/Libraries/Utilities/useColorScheme').default as jest.Mock;
const isDark = () => screen.queryByLabelText('Switch to light') !== null;

afterEach(() => {
  phone.mockImplementation(() => 'dark');
  jest.useRealTimers();
});

test('a phone set to dark opens dark', async () => {
  await openApp();
  expect(isDark()).toBe(true);
});

test('a phone set to light opens light', async () => {
  phone.mockImplementation(() => 'light');
  await openApp();
  expect(isDark()).toBe(false);
});

test('once you choose, the phone changing does not undo your choice', async () => {
  await openApp();
  await press(screen.getByLabelText('Switch to light'));
  phone.mockImplementation(() => 'dark');
  await press(screen.getByLabelText('Change names')); // anything that redraws the screen
  expect(isDark()).toBe(false);
});

test('the app is allowed to see the phone setting', () => {
  expect(require('../app.json').expo.userInterfaceStyle).toBe('automatic'); // "light" would pin every phone to light
});
