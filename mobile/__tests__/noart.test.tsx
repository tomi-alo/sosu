// A song with no picture shows a music note, never an empty square.
import { act, fireEvent, screen, within } from '@testing-library/react-native';
import { dismissCard } from '../Cards';
import { standInServer } from '../standIn';
import { openQueue, press, startApp, wait } from '../test-utils/helpers';

afterEach(() => jest.useRealTimers());

// no picture to be found for any song
async function open(fake = standInServer()) {
  jest.useFakeTimers();
  await startApp(fake);
  global.fetch = jest.fn(async () => ({ json: async () => ({ results: [] }) })) as unknown as typeof fetch;
  await screen.unmount();
  const { default: App } = require('../App');
  const { render } = require('@testing-library/react-native');
  await render(<App server={fake} />);
  await wait(1000);
  return fake;
}
const noteIn = (id: string) => within(screen.getByTestId(id)).queryByTestId('no-art');

test('a song in the Mix', async () => {
  await open();
  expect(noteIn('row-Calm Down')).toBeTruthy();
});

test('a song on the page where you pick songs', async () => {
  const fake = standInServer();
  jest.spyOn(fake, 'linkSongs').mockResolvedValue({ songs: [{ id: '0', title: 'Halo', artist: 'Band', isrc: null, seconds: 200, image: null }] });
  await open(fake);
  await press(screen.getByLabelText('Open menu'));
  await press(screen.getByLabelText('Our playlists'));
  await press(screen.getByText('Apple Music link'));
  await fireEvent.changeText(screen.getByPlaceholderText('Paste a playlist link'), 'https://music.apple.com/ca/playlist/road/pl.u-1');
  await press(screen.getByLabelText('Show songs'));
  expect(within(screen.getByLabelText('Halo, Band')).getByTestId('no-art')).toBeTruthy();
});

test('the song in the bottom bar and in the queue', async () => {
  await open(standInServer({ driving: true }));
  await act(async () => dismissCard()); // "Still on aux?"
  await wait(1000);
  expect(noteIn('mini-bar')).toBeTruthy();
  await press(screen.getByTestId('mini-title'));
  await openQueue();
  expect(screen.getAllByTestId('no-art').length).toBeGreaterThan(1);
});
