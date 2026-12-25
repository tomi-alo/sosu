// The box above the songs narrows the list to what you type, by title or artist.
import { fireEvent, screen } from '@testing-library/react-native';
import { openAppFresh, press, server, wait } from '../test-utils/helpers';

beforeEach(openAppFresh);
afterEach(() => jest.useRealTimers());

const type = async (words: string) => {
  await fireEvent.changeText(screen.getByLabelText('Search this Mix'), words);
  await wait(900);
};
const shown = (title: string) => !!screen.queryByTestId(`row-${title}`);

test('typing part of a title leaves only the songs that have it, whatever the capitals', async () => {
  await type('  cAlM ');
  expect(shown('Calm Down')).toBe(true);
  expect(shown('Great Guy')).toBe(false);
});

test('an artist name finds their songs', async () => {
  const songs = await server.songs('mix');
  const wanted = songs.find((s) => s.title === 'Calm Down')!;
  await type(wanted.artist);
  expect(shown('Calm Down')).toBe(true);
});

test('nothing matching says so, and clearing brings every song back', async () => {
  await type('zzzz');
  expect(screen.getByText('No songs match')).toBeTruthy();
  await press(screen.getByLabelText('Clear search'));
  expect(shown('Great Guy')).toBe(true);
  expect(shown('Calm Down')).toBe(true);
});

test('searching only looks: it starts and sends nothing', async () => {
  await type('calm');
  expect(server.state.calls).toEqual([]);
});
