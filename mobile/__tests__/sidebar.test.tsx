// The sidebar and the "Our playlists" page. What is not built must not pretend to be.
import { fireEvent, screen } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { standInServer } from '../standIn';
import { choose, openAppFresh, press, server, startApp, wait } from '../test-utils/helpers';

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

test('Sign out says it is not ready instead of doing nothing', async () => {
  await open();
  await press(screen.getByLabelText('Sign out'));
  expect(screen.getByText('Sign-in is not set up yet')).toBeTruthy();
});

test('Switch music service says why it cannot, and hides it again', async () => {
  await open();
  await press(screen.getByLabelText('Switch music service'));
  expect(screen.getByText(/You play on Spotify\. It can't be switched/)).toBeTruthy();
  await press(screen.getByLabelText('Switch music service'));
  expect(screen.queryByText(/can't be switched/)).toBeNull();
});

test('a pasted link is sent to be imported, and stays in the box', async () => {
  await open();
  await press(screen.getByLabelText('Our playlists'));
  await press(screen.getByText('Apple Music link'));
  const box = screen.getByPlaceholderText('Paste a playlist link');
  await fireEvent.changeText(box, 'https://music.apple.com/x');
  jest.spyOn(server, 'mixKeys').mockResolvedValue([]); // none of the link's songs are in the Mix yet
  await press(screen.getByLabelText('Show songs'));
  await press(screen.getByText('All 4'));
  await press(screen.getByText('Import 4 songs'));
  await choose('Yes, import all');
  await wait(900);
  expect(server.state.calls).toContain('import https://music.apple.com/x');
  expect(screen.getByDisplayValue('https://music.apple.com/x')).toBeTruthy();
});

test('back from the playlists page returns to the menu', async () => {
  await open();
  await press(screen.getByLabelText('Our playlists'));
  await press(screen.getByLabelText('Back'));
  expect(screen.getByText('Appearance')).toBeTruthy();
});

test('her sidebar shows Apple Music where his shows Spotify', async () => {
  await AsyncStorage.clear();
  await startApp(standInServer({ service: 'apple' }));
  await open();
  expect(screen.getByText('Plays on this iPhone')).toBeTruthy();
  expect(screen.queryByText('Spotify')).toBeNull();
});
