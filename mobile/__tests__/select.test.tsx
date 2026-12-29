// Picking several songs and removing them at once.
import { fireEvent, screen } from '@testing-library/react-native';
import { ServerError } from '../server';
import { manySongs, standInServer } from '../standIn';
import { choose, openAppFresh, press, server, startApp, wait } from '../test-utils/helpers';

afterEach(() => jest.useRealTimers());

const select = () => press(screen.getByText('Select'));
const tap = async (title: string) => {
  await fireEvent.press(screen.getByTestId(`row-${title}`));
  await wait(10);
};
const askRemove = () => press(screen.getByText(/^Remove \d+$/));
const row = (title: string) => screen.queryByTestId(`row-${title}`);
const removals = () => server.state.calls.filter((call) => call.startsWith('removeSongs'));

test('Select turns the page into a list to tick, and Cancel turns it back', async () => {
  await openAppFresh();
  await select();
  expect(screen.getByText('0 selected')).toBeTruthy();
  expect(screen.getByText("I'm on aux")).toBeTruthy(); // the bottom of the screen stays as it was
  expect(screen.queryByLabelText('Add songs')).toBeNull();
  expect(screen.queryByText(/^Remove \d+$/)).toBeNull();
  await tap('Calm Down');
  await tap('Essence');
  expect(screen.getByText('2 selected')).toBeTruthy();
  await tap('Essence');
  expect(screen.getByText('1 selected')).toBeTruthy();
  expect(screen.queryByText('Start a session?')).toBeNull(); // a tap ticks, it never plays
  await press(screen.getByText('Cancel'));
  expect(screen.getByText("I'm on aux")).toBeTruthy();
  expect(screen.queryByTestId('tick-Calm Down')).toBeNull();
});

test('Remove asks, and Keep it leaves everything', async () => {
  await openAppFresh();
  await select();
  await tap('Calm Down');
  await tap('Essence');
  await askRemove();
  expect(screen.getByText('Remove 2 songs?')).toBeTruthy();
  expect(screen.getByText('It leaves Car Mix for both of you.')).toBeTruthy();
  await choose('Keep it');
  expect(removals()).toEqual([]);
  expect(screen.getByText('2 selected')).toBeTruthy();
});

test('saying yes removes them in one call, and they go before the server answers', async () => {
  await openAppFresh();
  const sent = jest.spyOn(server, 'removeSongs').mockImplementation(() => new Promise(() => {}));
  await select();
  await tap('Calm Down');
  await tap('Essence');
  await askRemove();
  await choose('Remove');
  await wait(100);
  expect(sent.mock.calls).toEqual([[['s3', 's6']]]);
  expect(row('Calm Down')).toBeNull();
  expect(row('Essence')).toBeNull();
  expect(row('Great Guy')).toBeTruthy();
  expect(screen.queryByText(/selected/)).toBeNull();
});

test('a removal that fails puts the songs back and says so', async () => {
  await openAppFresh();
  server.removeSongs = async () => {
    throw new ServerError('offline', "Couldn't reach sosu. Try again.");
  };
  await select();
  await tap('Calm Down');
  await askRemove();
  expect(screen.getByText('Remove 1 song?')).toBeTruthy();
  await choose('Remove');
  await wait(100);
  expect(row('Calm Down')).toBeTruthy();
  expect(screen.getByText("Couldn't reach sosu. Try again.")).toBeTruthy();
});

test('one song removed by hand goes at once too', async () => {
  await openAppFresh();
  server.removeSong = () => new Promise(() => {});
  await fireEvent(screen.getByTestId('row-Calm Down'), 'longPress');
  await wait(100);
  await choose('Remove from Car Mix');
  await choose('Remove');
  await wait(100);
  expect(row('Calm Down')).toBeNull();
});

test('All picks everything, and a song the other phone removes drops out', async () => {
  await openAppFresh();
  const count = server.state.songs.length;
  await select();
  await press(screen.getByText('All'));
  expect(screen.getByText(`${count} selected`)).toBeTruthy();
  server.state.songs = server.state.songs.filter((song) => song.id !== 's6');
  await wait(15000);
  expect(screen.getByText(`${count - 1} selected`)).toBeTruthy();
});

test('no more than 500 are picked, which is all one call takes', async () => {
  await startApp(standInServer({ songs: manySongs(502) }));
  await select();
  await press(screen.getByText('All'));
  expect(screen.getByText('500 selected')).toBeTruthy();
  await tap('Song 501');
  expect(screen.getByText('500 selected')).toBeTruthy();
  expect(screen.getByText('You can remove 500 songs at a time')).toBeTruthy();
});

test('picking ends when another Mix takes this one’s place', async () => {
  await openAppFresh();
  server.state.mixes.push({ id: 'road', name: 'Road Mix' });
  await wait(4000);
  await select();
  await tap('Calm Down');
  server.state.mixes = server.state.mixes.filter((mix) => mix.id !== 'mix');
  await wait(5000);
  expect(screen.queryByText(/selected/)).toBeNull();
});

test('a song added by hand says so on the Mix', async () => {
  const songs = manySongs(3).map((song, i) => ({ ...song, byHand: i === 1 }));
  await startApp(standInServer({ songs }));
  await wait(100);
  expect(screen.getAllByText('by hand')).toHaveLength(1);
});

test('picking again while a removal is still on its way works', async () => {
  await openAppFresh();
  server.removeSongs = () => new Promise(() => {});
  await select();
  await tap('Calm Down');
  await askRemove();
  await choose('Remove');
  await wait(100);
  await select();
  await tap('Essence');
  expect(screen.getByText('1 selected')).toBeTruthy();
});
