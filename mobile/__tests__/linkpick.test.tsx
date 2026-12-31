// A pasted Apple Music link shows its songs, to tick the ones to bring in.
import { fireEvent, screen } from '@testing-library/react-native';
import { type PlaylistSong, ServerError } from '../server';
import { standInServer } from '../standIn';
import { choose, press, server, startApp, wait } from '../test-utils/helpers';

afterEach(() => jest.useRealTimers());

const LINK = 'https://music.apple.com/ca/playlist/road/pl.u-1';
const song = (id: string, title: string): PlaylistSong => ({ id, title, artist: 'Band', isrc: null, seconds: 200, image: null });
const done = { sources: [{ source: 'apple', ok: true }], added: 2, matched: 1, remaining: 0, unmatched: [{ title: 'Rush', artist: 'Band' }] };

async function openLink(service: 'spotify' | 'apple' = 'spotify') {
  const fake = standInServer({ service });
  jest.spyOn(fake, 'linkSongs').mockResolvedValue({ name: 'Road trip', songs: [song('0', 'Halo'), song('1', 'Rush'), song('2', 'Essence')] });
  jest.spyOn(fake, 'mixKeys').mockResolvedValue([{ title: 'Essence', artist: 'Band', isrc: null }]);
  jest.spyOn(fake, 'importSongs').mockResolvedValue(done);
  jest.useFakeTimers();
  await startApp(fake);
  await press(screen.getByLabelText('Open menu'));
  await press(screen.getByLabelText('Our playlists'));
  if (service === 'spotify') await press(screen.getByText('Apple Music link'));
}
async function show(link = LINK) {
  await fireEvent.changeText(screen.getByPlaceholderText('Paste a playlist link'), link);
  await press(screen.getByLabelText('Show songs'));
}
const sent = () => jest.mocked(server.importSongs).mock.calls.map(([, body]) => body);

test('the tab is called Apple Music link, and says who must be able to view it', async () => {
  await openLink();
  expect(screen.getByText('Apple Music link')).toBeTruthy();
  expect(screen.queryByText('Her link')).toBeNull();
  expect(screen.getByText('The playlist has to be viewable by anyone with the link.')).toBeTruthy();
});

test('Show songs lists the link, and only the ticked ones are imported, without a second question', async () => {
  await openLink();
  await show();
  expect(server.linkSongs).toHaveBeenCalledWith('mix', LINK);
  expect(screen.getByText('3 songs · 1 in Mix · 0 ticked')).toBeTruthy();
  expect(screen.getByLabelText('Essence, Band').props.accessibilityState.disabled).toBe(true);
  expect(sent()).toEqual([]);
  await press(screen.getByLabelText('Halo, Band'));
  await press(screen.getByText('Import 1 song'));
  expect(sent()).toEqual([expect.objectContaining({ apple_link: LINK, only: [{ title: 'Halo', artist: 'Band' }] })]);
});

test('taking all of them asks first, and only a yes sends them', async () => {
  await openLink();
  await show();
  await press(screen.getByText('All 2'));
  await press(screen.getByText('Import 2 songs'));
  expect(screen.getByText('Import all 2 songs?')).toBeTruthy();
  await choose('Cancel');
  await wait(900);
  expect(sent()).toEqual([]);
  expect(screen.getByText('Import 2 songs')).toBeTruthy(); // the ticks are kept
  await press(screen.getByText('Import 2 songs'));
  await choose('Yes, import all');
  await wait(900);
  expect(sent().map((body) => body.only?.length)).toEqual([2]);
});

test('after importing you are back on the link, with the unmatched song named', async () => {
  await openLink();
  await show();
  await press(screen.getByLabelText('Rush, Band'));
  await press(screen.getByText('Import 1 song'));
  expect(screen.getByDisplayValue(LINK)).toBeTruthy();
  expect(screen.getByText('Rush · Band')).toBeTruthy();
});

test('her phone picks from a link the same way', async () => {
  await openLink('apple');
  await show();
  await press(screen.getByLabelText('Halo, Band'));
  await press(screen.getByText('Import 1 song'));
  expect(sent()).toEqual([expect.objectContaining({ apple_link: LINK, only: [{ title: 'Halo', artist: 'Band' }] })]);
});

test('a link that will not open says why, and can be tried again', async () => {
  await openLink();
  jest.mocked(server.linkSongs).mockRejectedValueOnce(new ServerError('bad_link', 'That is not an Apple Music playlist link.'));
  await show();
  expect(screen.getByText('That is not an Apple Music playlist link.')).toBeTruthy();
  await press(screen.getByText('Try again'));
  expect(screen.getByLabelText('Halo, Band')).toBeTruthy();
});

test('an empty box opens nothing', async () => {
  await openLink();
  await press(screen.getByLabelText('Show songs'));
  expect(screen.queryByPlaceholderText('Search this playlist')).toBeNull();
  expect(server.linkSongs).not.toHaveBeenCalled();
});

test('the page changes whole: the box is gone the moment the songs page starts sliding in', async () => {
  await openLink();
  await fireEvent.changeText(screen.getByPlaceholderText('Paste a playlist link'), LINK);
  await fireEvent.press(screen.getByLabelText('Show songs'));
  expect(screen.queryByPlaceholderText('Paste a playlist link')).toBeNull();
  expect(screen.queryByText('Songs go into Car Mix')).toBeNull();
});

test('the songs page is titled with the playlist name, and the history keeps it', async () => {
  await openLink();
  await show();
  expect(screen.getByText('Road trip')).toBeTruthy();
  await press(screen.getByLabelText('Halo, Band'));
  await press(screen.getByText('Import 1 song'));
  expect(sent()).toEqual([expect.objectContaining({ name: 'Road trip' })]);
});

test('a link whose page gives no name keeps the general title', async () => {
  await openLink();
  jest.mocked(server.linkSongs).mockResolvedValueOnce({ songs: [song('0', 'Halo')] });
  await show();
  expect(screen.getByText('Apple Music playlist')).toBeTruthy();
});

test('a cut-off link says Apple shows only the first 300', async () => {
  await openLink();
  jest.mocked(server.linkSongs).mockResolvedValueOnce({ cut: true, songs: [song('0', 'Halo')] });
  await show();
  expect(screen.getByText('Apple shows only the first 300 songs')).toBeTruthy();
});

test('a link that is all there says nothing about 300', async () => {
  await openLink();
  await show();
  expect(screen.queryByText('Apple shows only the first 300 songs')).toBeNull();
});
