// The small line under Add and Select: how many songs, and how long they play.
import { screen } from '@testing-library/react-native';
import { type MixSong } from '../server';
import { manySongs, standInServer } from '../standIn';
import { press, startApp } from '../test-utils/helpers';

afterEach(() => jest.useRealTimers());

const songs = (...seconds: number[]): MixSong[] => manySongs(seconds.length).map((song, i) => ({ ...song, seconds: seconds[i] }));
async function open(list: MixSong[]) {
  jest.useFakeTimers();
  await startApp(standInServer({ songs: list }));
}
const line = () => screen.queryByTestId('mix-stats')?.props.children;

test.each<[string, number[], string]>([
  ['an hour or more', Array(128).fill(216), '128 songs · 7h 41m'],
  ['exactly on the hour', [3600, 3600], '2 songs · 2h'],
  ['under an hour', Array(12).fill(210), '12 songs · 42 min'],
  ['one song', [180], '1 song · 3 min'],
  ['a few seconds of a song', [5], '1 song · 1 min'],
  ['seconds that only add up to a minute together', [20, 20, 20], '3 songs · 1 min'],
  ['no length known for any song', [0, 0], '2 songs'],
])('%s', async (_, seconds, expected) => {
  await open(songs(...seconds));
  expect(line()).toBe(expected);
});

test("with a face tapped, it counts only that person's songs", async () => {
  await open(songs(60, 600, 60, 600)); // the first and third are his
  await press(screen.getAllByLabelText(/^Show .*'s songs$/)[0]);
  expect(line()).toBe('2 songs · 2 min');
});

test('a Mix with no songs has no line', async () => {
  await open([]);
  expect(screen.queryByTestId('mix-stats')).toBeNull();
});
