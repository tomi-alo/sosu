// The sidebar and the "Our playlists" page. Nothing here reaches a server yet, so it must not pretend to.
import { fireEvent, screen } from '@testing-library/react-native';
import { Alert } from 'react-native';
import { openAppFresh, press } from '../test-utils/helpers';

beforeEach(openAppFresh);
afterEach(() => jest.useRealTimers());

const open = () => press(screen.getByLabelText('Open menu'));

test('the menu is shut until your circle is tapped, and shuts again', async () => {
  expect(screen.queryByText('Appearance')).toBeNull();
  await open();
  expect(screen.getByText('Appearance')).toBeTruthy();
  await press(screen.getByLabelText('Close menu'));
  expect(screen.queryByText('Appearance')).toBeNull();
});

test('it does not claim a Spotify connection that does not exist', async () => {
  await open();
  expect(screen.getByText('Not connected yet')).toBeTruthy();
  expect(screen.queryByText('Connected')).toBeNull();
});

test.each([
  ['Switch music service', 'Apple Music comes later'],
  ['Sign out', 'Sign-in is not set up yet'],
])('%s says it is not ready instead of doing nothing', async (button, message) => {
  await open();
  await press(screen.getByLabelText(button));
  expect(Alert.alert).toHaveBeenCalledWith(message);
});

test('a pasted link is not thrown away while importing is not connected', async () => {
  await open();
  await press(screen.getByLabelText('Our playlists'));
  const box = screen.getByPlaceholderText('Paste a playlist link');
  await fireEvent.changeText(box, 'https://music.apple.com/x');
  await press(screen.getByLabelText('Add link'));
  expect(Alert.alert).toHaveBeenCalledWith('Importing is not connected yet');
  expect(screen.getByDisplayValue('https://music.apple.com/x')).toBeTruthy();
});

test('back from the playlists page returns to the menu', async () => {
  await open();
  await press(screen.getByLabelText('Our playlists'));
  await press(screen.getByLabelText('Back'));
  expect(screen.getByText('Appearance')).toBeTruthy();
});
