// A Mix with nothing in it yet.
import { screen } from '@testing-library/react-native';
import { Alert } from 'react-native';
import { standInServer } from '../standIn';
import { startApp, wait } from '../test-utils/helpers';

afterEach(() => jest.useRealTimers());

const open = async (fake: ReturnType<typeof standInServer>) => {
  jest.useFakeTimers();
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  global.fetch = jest.fn(async () => ({ json: async () => ({ results: [] }) })) as unknown as typeof fetch;
  await startApp(fake);
};

test('the three notes sit over the words', async () => {
  await open(standInServer({ songs: [] }));
  expect(screen.getByTestId('no-songs-notes', { includeHiddenElements: true })).toBeTruthy();
  expect(screen.getByText('No songs yet')).toBeTruthy();
});

test('songs the other phone brings in turn up without reopening the app', async () => {
  const fake = standInServer({ songs: [] });
  await open(fake);
  const theirs = await standInServer().songs('mix');
  jest.spyOn(fake, 'songs').mockResolvedValue(theirs);
  await wait(4000);
  expect(screen.queryByText('No songs yet')).toBeNull();
  expect(screen.getByText(theirs[0].title)).toBeTruthy();
});
