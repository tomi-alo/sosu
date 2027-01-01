// Her phone on aux: a queued repeat survives a restart, his Pause is kept while she is asked, and Previous
// never reaches back into an earlier session.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { screen } from '@testing-library/react-native';
import type { ApplePlayer, Wanted } from '../modules/apple-player';
import type { HostCommand } from '../server';
import { standInServer } from '../standIn';
import { openPlayer, press, startApp, wait } from '../test-utils/helpers';

beforeEach(() => AsyncStorage.clear());
afterEach(() => jest.useRealTimers());

async function seconds(n: number) {
  for (let i = 0; i < n; i++) await wait(1000);
}

// As the real one: start() drops what it had, a new song begins at 0, and Previous well into a song restarts it.
function pretendPlayer() {
  const at = { entries: [] as Wanted[], index: 0, playing: false, ms: 0 };
  const move = (by: number) => Object.assign(at, { index: Math.max(0, at.index + by), ms: 0 });
  const player: ApplePlayer = {
    authorize: jest.fn(async () => true),
    start: jest.fn(async (songs, ms) => {
      Object.assign(at, { entries: songs, index: 0, playing: true, ms });
      return [];
    }),
    setUpcoming: jest.fn(async (songs) => void (at.entries = [...at.entries.slice(0, at.index + 1), ...songs])),
    play: jest.fn(async () => void (at.playing = true)),
    pause: jest.fn(async () => void (at.playing = false)),
    next: jest.fn(async () => void move(1)),
    previous: jest.fn(async () => void move(at.ms > 3000 ? 0 : -1)),
    state: jest.fn(async () => ({ trackId: at.entries[at.index]?.trackId ?? null, playing: at.playing, progressMs: at.ms })),
  };
  const titles = () => at.entries.slice(at.index).map((song) => song.title);
  return { player, at, titles, move };
}
type Fake = ReturnType<typeof standInServer>;

async function start() {
  await press(screen.getByLabelText('Turn shuffle off')); // these tests name songs by their place in the Mix
  await press(screen.getByText("I'm on aux"));
  await press(screen.getByText('Start'));
  await seconds(3);
}
async function herOnAux(fake = standInServer({ service: 'apple' })) {
  const pretend = pretendPlayer();
  jest.useFakeTimers();
  await startApp(fake, pretend.player);
  await start();
  return { fake, ...pretend };
}
const tap = (fake: Fake, action: HostCommand['action'], more: Partial<HostCommand> = {}) => fake.state.commands.push({ action, trackId: null, itemId: null, ...more });
const waiting = (fake: Fake) => fake.state.queue.filter((item) => item.status === 'waiting').length;

// ---- the playing song is queued again, and it is in its last 10 seconds ----
async function nearTheEndOfARepeat() {
  const her = await herOnAux();
  const song = her.fake.state.songs[0];
  await her.fake.queueAdd('mix', song.id);
  await seconds(5);
  her.at.ms = (song.seconds - 5) * 1000;
  await seconds(2);
  expect(her.titles().slice(0, 2)).toEqual([song.title, song.title]);
  return { ...her, song };
}
type Her = Awaited<ReturnType<typeof nearTheEndOfARepeat>>;

test.each<[string, (her: Her) => unknown]>([
  ['his Previous', ({ fake }) => tap(fake, 'previous')],
  ['a seek', ({ fake, song }) => tap(fake, 'seek', { trackId: song.trackId, positionMs: 2000 })],
  ['her own Previous', async () => {
    await openPlayer();
    await press(screen.getByLabelText('Previous'));
  }],
])('%s near the end of a song keeps the queued repeat of it', async (_name, restart) => {
  const her = await nearTheEndOfARepeat();
  await restart(her);
  await seconds(5);
  expect(her.at.ms).toBeLessThan(10000); // it did go back to the start
  expect(waiting(her.fake)).toBe(1);
  expect(her.titles().slice(0, 2)).toEqual([her.song.title, her.song.title]);
});

test('after a restart, the queued repeat still leaves the queue when it really begins', async () => {
  const her = await nearTheEndOfARepeat();
  tap(her.fake, 'previous');
  await seconds(5);
  her.at.ms = (her.song.seconds - 3) * 1000;
  await seconds(2);
  her.move(1);
  await seconds(5);
  expect(waiting(her.fake)).toBe(0);
  expect(her.titles()[1]).not.toBe(her.song.title);
});

// ---- "Still on aux?" is on her screen and nothing plays ----
async function herAsked() {
  const fake = standInServer({ service: 'apple', driving: true });
  Object.assign(fake.state.drive!, { hostId: 'her', startedBy: 'her', service: 'apple' });
  const pretend = pretendPlayer();
  jest.useFakeTimers();
  await startApp(fake, pretend.player);
  await seconds(3);
  expect(fake.state.drive!.isPlaying).toBe(true);
  return { fake, ...pretend };
}
const asked = () => screen.queryByText('Still on aux?');

test('his Pause while she is asked makes the session say paused, and is no answer for her', async () => {
  const { fake, at } = await herAsked();
  tap(fake, 'pause');
  await seconds(3);
  for (let i = 0; i < 15; i++) {
    expect(fake.state.drive!.isPlaying).toBe(false);
    await seconds(1);
  }
  expect(asked()).toBeTruthy();
  expect(at.playing).toBe(false);
});

test('her Keep playing after his Pause plays', async () => {
  const { fake, at } = await herAsked();
  tap(fake, 'pause');
  await seconds(4);
  await press(screen.getByText('Keep playing'));
  await seconds(4);
  expect(asked()).toBeNull();
  expect(at.playing).toBe(true);
  expect(fake.state.drive!.isPlaying).toBe(true);
});

test('his Next and then Pause, picked up together, end paused', async () => {
  const { fake, at } = await herAsked();
  tap(fake, 'next');
  tap(fake, 'pause');
  await seconds(6);
  expect(at.playing).toBe(false);
  expect(fake.state.drive!.isPlaying).toBe(false);
});

// ---- Previous and sessions ----
test.each([true, false])('Previous in a new session does not go back to a song of the last one (new session says playing: %s)', async (isPlaying) => {
  const her = await herOnAux();
  await press(screen.getByText('Essence'));
  await seconds(3);
  expect(her.titles()[0]).toBe('Essence');
  her.fake.state.drive = null; // it ended
  await seconds(5);
  const onAux = her.fake.onAux;
  her.fake.onAux = async (...args) => {
    const reply = await onAux(...args);
    her.fake.state.drive!.isPlaying = isPlaying;
    return reply;
  };
  await start();
  const first = her.titles()[0];
  expect(first).toBe('Great Guy');
  tap(her.fake, 'previous');
  await seconds(4);
  expect(her.titles()[0]).toBe(first);
});

test.each<[string, (fake: Fake) => void]>([
  ['the Mix changes', (fake) => {
    fake.state.mixes.push({ id: 'chill', name: 'Chill' });
    fake.state.added.chill = fake.state.songs.slice(5);
    fake.state.drive!.mixId = 'chill';
  }],
  ['aux goes to him and back', (fake) => Object.assign(fake.state.drive!, { epoch: 2 })],
])('within one session Previous still goes back after %s', async (_name, change) => {
  const her = await herOnAux();
  const first = her.titles()[0];
  await press(screen.getByText('Essence'));
  await seconds(3);
  change(her.fake);
  await seconds(6);
  expect(her.titles()[0]).toBe('Essence');
  tap(her.fake, 'previous');
  await seconds(4);
  expect(her.titles()[0]).toBe(first);
});

// ---- found by the bug hunter ----
test('sosu closed and opened again after his Pause: her Keep playing still plays', async () => {
  const fake = standInServer({ service: 'apple', driving: true });
  Object.assign(fake.state.drive!, { hostId: 'her', startedBy: 'her', service: 'apple', isPlaying: false });
  const { player, at } = pretendPlayer();
  jest.useFakeTimers();
  await startApp(fake, player);
  await seconds(4);
  expect(asked()).toBeTruthy();
  expect(at.playing).toBe(false);
  await press(screen.getByText('Keep playing'));
  await seconds(4);
  expect(at.playing).toBe(true);
  expect(fake.state.drive!.isPlaying).toBe(true);
});

test('a seek to just before the end, then the queued repeat begins: it leaves the queue', async () => {
  const her = await nearTheEndOfARepeat();
  const real = her.player.start;
  // the last seconds play out before sosu looks again
  her.player.start = jest.fn(async (songs, ms) => {
    const missing = await real(songs, ms);
    const line = her.player.setUpcoming;
    her.player.setUpcoming = jest.fn(async (next) => {
      await line(next);
      her.player.setUpcoming = line;
      her.move(1);
    });
    return missing;
  });
  tap(her.fake, 'seek', { trackId: her.song.trackId, positionMs: (her.song.seconds - 1) * 1000 });
  await seconds(5);
  expect(her.titles()[0]).toBe(her.song.title);
  expect(waiting(her.fake)).toBe(0);
});
