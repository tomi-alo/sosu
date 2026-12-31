// A temporary screen for the test build: can her two Apple libraries be matched, and do the real covers draw?
import { screen } from '@testing-library/react-native';
import type { AppleLibrary } from '../modules/apple-player';
import { standInServer } from '../standIn';
import { press, startApp } from '../test-utils/helpers';

afterEach(() => jest.useRealTimers());

const basic: AppleLibrary = {
  authorize: async () => true,
  playlists: async () => [{ id: '1', name: 'jazzy', songs: 27 }],
  songs: async () => [],
};
async function open(library: AppleLibrary) {
  jest.useFakeTimers();
  await startApp(standInServer({ service: 'apple' }), undefined, library);
  await press(screen.getByLabelText('Open menu'));
  await press(screen.getByLabelText('Our playlists'));
}

test('her current build, which cannot check, shows nothing new', async () => {
  await open(basic);
  expect(screen.getByText('jazzy')).toBeTruthy();
  expect(screen.queryByText('Check covers (test build)')).toBeNull();
});

test('the test build says, for each playlist, whether it could be matched', async () => {
  const coverCheck = jest.fn(async () => [
    { id: '1', name: 'jazzy', sameId: false, sameName: 1, sameSongs: 1, kitId: 'k1', cover: 'file:///c/1.jpg' },
    { id: '2', name: 'drive', sameId: false, sameName: 2, sameSongs: 0, kitId: null, cover: null },
  ]);
  await open({ ...basic, coverCheck });
  await press(screen.getByText('Check covers (test build)'));
  expect(screen.getByText('2 playlists · same ID 0 · matched 1 · not matched 1')).toBeTruthy();
  expect(screen.getByText('same ID no · name matches 1 · songs match 1')).toBeTruthy();
  expect(screen.getByText('same ID no · name matches 2 · songs match 0')).toBeTruthy();
});

test('if the check fails, it says what went wrong', async () => {
  await open({ ...basic, coverCheck: async () => Promise.reject(new Error('not allowed')) });
  await press(screen.getByText('Check covers (test build)'));
  expect(screen.getByText('not allowed')).toBeTruthy();
});
