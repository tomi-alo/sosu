// Resync asks before it removes; his taps answer "Still on aux?" for her; either can end the other's session.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { screen } from '@testing-library/react-native';
import type { ApplePlayer, Wanted } from '../modules/apple-player';
import { ask } from '../Cards';
import { standInServer } from '../standIn';
import { choose, press, startApp, wait } from '../test-utils/helpers';

beforeEach(() => AsyncStorage.clear());
afterEach(() => jest.useRealTimers());

async function seconds(n: number) {
  for (let i = 0; i < n; i++) await wait(1000);
}

async function resyncThatRemoves(meanwhile = () => {}) {
  const fake = standInServer();
  fake.playlists = async () => [{ id: 'p1', name: 'Drive', songs: 2 }];
  fake.importedSources = async () => [{ source: 'p1', kind: 'spotify', name: 'Drive', personId: 'tomi', picked: false, songs: 2, total: null }];
  const calls = jest.spyOn(fake, 'importSongs').mockImplementation(async (_mix, body) => {
    if (body.resync?.ok) return { sources: [{ source: 'p1', ok: true }], added: 0, matched: 0, remaining: 0, unmatched: [], removed: 40 };
    meanwhile();
    return { confirm: 40 } as never;
  });
  jest.useFakeTimers();
  await startApp(fake);
  await press(screen.getByLabelText('Open menu'));
  await press(screen.getByLabelText('Our playlists'));
  await press(screen.getByLabelText('Resync Drive'));
  return calls;
}

test('a resync that would remove songs asks, and goes ahead on Continue', async () => {
  const calls = await resyncThatRemoves();
  expect(screen.getByText('This removes 40 songs. Continue?')).toBeTruthy();
  await choose('Continue');
  await seconds(3);
  expect(calls.mock.calls.map(([, body]) => body.resync?.ok ?? false)).toEqual([false, true]);
  expect(calls.mock.calls[0][1].run_id).toBe(calls.mock.calls[1][1].run_id);
  expect(screen.getByText('0 added · 40 removed')).toBeTruthy();
});

test('with another card open when the answer comes, the question waits for it', async () => {
  const calls = await resyncThatRemoves(() => void ask({ title: 'Something else', yes: 'OK' }));
  await seconds(2);
  expect(screen.getByText('Something else')).toBeTruthy();
  expect(screen.queryByText('Nothing changed')).toBeNull();
  await choose('OK');
  await seconds(2);
  expect(screen.getByText('This removes 40 songs. Continue?')).toBeTruthy();
  expect(calls).toHaveBeenCalledTimes(1);
});

test('Keep them changes nothing', async () => {
  const calls = await resyncThatRemoves();
  await choose('Keep them');
  await seconds(3);
  expect(calls).toHaveBeenCalledTimes(1);
  expect(screen.getByText('Nothing changed')).toBeTruthy();
});

function pretendPlayer() {
  const at = { entries: [] as Wanted[], index: 0, playing: false };
  const player: ApplePlayer = {
    authorize: jest.fn(async () => true),
    start: jest.fn(async (songs) => {
      Object.assign(at, { entries: songs, index: 0, playing: true });
      return [];
    }),
    setUpcoming: jest.fn(async (songs) => void (at.entries = [...at.entries.slice(0, at.index + 1), ...songs])),
    play: jest.fn(async () => void (at.playing = true)),
    pause: jest.fn(async () => void (at.playing = false)),
    next: jest.fn(async () => void at.index++),
    previous: jest.fn(async () => void at.index--),
    state: jest.fn(async () => ({ trackId: at.entries[at.index]?.trackId ?? null, playing: at.playing, progressMs: 0 })),
  };
  return { player, at };
}

// her phone, opened again on a session that had gone quiet: the question is up and nothing plays
async function herAsked() {
  const fake = standInServer({ service: 'apple', driving: true });
  Object.assign(fake.state.drive!, { hostId: 'her', startedBy: 'her', service: 'apple', progressMs: 60000 });
  const before = { ...fake.state.drive! };
  const pretend = pretendPlayer();
  jest.useFakeTimers();
  await startApp(fake, pretend.player);
  await seconds(3);
  expect(screen.getByText('Still on aux?')).toBeTruthy();
  expect(pretend.at.playing).toBe(false);
  return { fake, before, ...pretend };
}

test('his Next while she is being asked counts as Keep playing', async () => {
  const { fake, at, player } = await herAsked();
  fake.state.commands.push({ action: 'next', trackId: null, itemId: null });
  await seconds(5);
  expect(screen.queryByText('Still on aux?')).toBeNull();
  expect(at.playing).toBe(true);
  expect(player.next).toHaveBeenCalledTimes(1);
});

test('while she is asked and he does nothing, the session says what it said before', async () => {
  const { fake, before, at } = await herAsked();
  const reports = jest.spyOn(fake, 'hostReport');
  await seconds(5);
  expect(reports).toHaveBeenCalled();
  for (const [, , report] of reports.mock.calls) {
    expect(report).toEqual({ playing: before.isPlaying, trackId: before.trackId, progressMs: before.progressMs, played: [] });
  }
  expect(at.playing).toBe(false);
  expect(fake.state.drive).toMatchObject({ isPlaying: before.isPlaying, trackId: before.trackId, progressMs: before.progressMs });
});

test('he can end her session without taking it over', async () => {
  const fake = standInServer({ driving: true, startedBy: 'her' });
  Object.assign(fake.state.drive!, { hostId: 'her', service: 'apple' });
  const player = jest.spyOn(fake, 'player');
  jest.useFakeTimers();
  await startApp(fake);
  await press(screen.getByLabelText('Join session'));
  await seconds(1);
  await press(screen.getByText('Her is on aux'));
  await press(screen.getByText("End Her's session"));
  await choose('End session');
  await seconds(3);
  expect(player.mock.calls.map((call) => call[1])).toEqual(['end']);
  expect(fake.state.drive).toBeNull();
});
