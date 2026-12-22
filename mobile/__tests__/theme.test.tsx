// Light or dark: follow the phone, unless this person chooses.
import { fireEvent, screen } from '@testing-library/react-native';
import { Animated, StyleSheet } from 'react-native';
import { openApp, press, reopenApp, wait } from '../test-utils/helpers';

const phone = jest.requireMock('react-native/Libraries/Utilities/useColorScheme').default as jest.Mock;
const isDark = () => StyleSheet.flatten(screen.getByTestId('screen').props.style).backgroundColor === '#161513';
async function choose(mode: 'Auto' | 'Light' | 'Dark') {
  await press(screen.getByLabelText('Open menu'));
  await press(screen.getByLabelText(mode));
  await press(screen.getByLabelText('Close menu'));
}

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

test('once you choose, the phone changing does not undo your choice, even after reopening', async () => {
  await openApp();
  await choose('Light');
  phone.mockImplementation(() => 'dark');
  await reopenApp();
  expect(isDark()).toBe(false);
});

test('Auto goes back to following the phone', async () => {
  await openApp();
  await choose('Light');
  await choose('Auto');
  expect(isDark()).toBe(true);
});

test('switching fades over the menu too: the colours swap only once the screen is covered', async () => {
  await openApp();
  await press(screen.getByLabelText('Open menu'));
  expect(screen.getAllByTestId('theme-veil', { includeHiddenElements: true })).toHaveLength(2); // one over the page, one over the menu
  // in tests animations finish at once, so make them take as long as on the phone
  jest.spyOn(Animated, 'timing').mockImplementation(
    (_value, config) =>
      ({ start: (done?: (result: { finished: boolean }) => void) => setTimeout(() => done?.({ finished: true }), config.duration), stop() {}, reset() {} }) as never,
  );
  await fireEvent.press(screen.getByLabelText('Light'));
  await wait(100);
  expect(isDark()).toBe(true); // still fading in
  await wait(900);
  expect(isDark()).toBe(false);
});

test('the app is allowed to see the phone setting', () => {
  expect(require('../app.json').expo.userInterfaceStyle).toBe('automatic'); // "light" would pin every phone to light
});
