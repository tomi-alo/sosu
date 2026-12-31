// Three playback faults: her Previous after a tap, a song queued while it plays, and the bar after a seek.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, screen } from '@testing-library/react-native';
import { Dimensions } from 'react-native';
import { State } from 'react-native-gesture-handler';
import { fireGestureHandler, getByGestureTestId } from 'react-native-gesture-handler/jest-utils';
import type { ApplePlayer, Wanted } from '../modules/apple-player';
import { standInServer } from '../standIn';
import { openApp, openPlayer, press, startApp, wait } from '../test-utils/helpers';

beforeEach(() => AsyncStorage.clear());
afterEach(() => jest.useRealTimers());

async function seconds(n: number) {
  for (let i = 0; i < n; i++) await wait(1000);
}

// Keeps a queue of its own, as the real one does: start() drops everything it had before.
function pretendPlayer() {
  const at = { entries: [] as Wanted[], index: 0, playing: false, ms: 0 };
  const player: ApplePlayer = {
    authorize: jest.fn(async () => true),
    start: jest.fn(async (songs, ms) => {
      Object.assign(at, { entries: songs, index: 0, playing: true, ms });
      return [];
    }),
    setUpcoming: jest.fn(async (songs) => void (at.entries = [...at.entries.slice(0, at.index + 1), ...songs])),
    play: jest.fn(async () => void (at.playing = true)),
    pause: jest.fn(async () => void (at.playing = false)),
    next: jest.fn(async () => void at.index++),
    previous: jest.fn(async () => void (at.index = Math.max(0, at.index - 1))),
    state: jest.fn(async () => ({ trackId: at.entries[at.index]?.trackId ?? null, playing: at.playing, progressMs: at.ms })),
  };
  const titles = () => at.entries.slice(at.index).map((song) => song.title);
  return { player, at, titles };
}

async function herOnAux() {
  const fake = standInServer({ service: 'apple' });
  const pretend = pretendPlayer();
  jest.useFakeTimers();
  await startApp(fake, pretend.player);
  await press(screen.getByText("I'm on aux"));
  await press(screen.getByText('Start'));
  await seconds(3);
  return { fake, ...pretend };
}
const tapsFromHim = async (fake: ReturnType<typeof standInServer>, action: 'previous') => {
  fake.state.commands.push({ action, trackId: null, itemId: null });
  await seconds(3);
};

test('after jumping to a tapped song, Previous goes back to the one before', async () => {
  const { fake, titles } = await herOnAux();
  const first = titles()[0];
  await press(screen.getByText('Essence'));
  await seconds(3);
  expect(titles()[0]).toBe('Essence');
  await tapsFromHim(fake, 'previous');
  expect(titles()[0]).toBe(first);
  expect(titles().length).toBeGreaterThan(1); // and it does not stop after that one
});

test('well into a song, Previous still starts it again', async () => {
  const { fake, at, player } = await herOnAux();
  await press(screen.getByText('Essence'));
  await seconds(3);
  at.ms = 20000;
  await tapsFromHim(fake, 'previous');
  expect(player.previous).toHaveBeenCalled();
});

test('the playing song, queued again, is next, and plays just the once more', async () => {
  const { fake, at, titles } = await herOnAux();
  const song = fake.state.songs[0];
  expect(titles()[0]).toBe(song.title);
  await fake.queueAdd('mix', song.id);
  await seconds(5);
  expect(titles()[1]).toBe(song.title);
  at.ms = (song.seconds - 3) * 1000;
  await seconds(2);
  at.index++; // the first time through ends and the queued copy begins
  at.ms = 1000;
  await seconds(5);
  expect(titles()[0]).toBe(song.title);
  expect(titles()[1]).not.toBe(song.title); // not lined up a third time
});

test('after a seek, Previous sets the bar back to the start', async () => {
  await openApp();
  await openPlayer();
  const half = (Dimensions.get('window').width - 48) / 2;
  await act(async () => {
    fireGestureHandler(getByGestureTestId('seek'), [{ state: State.BEGAN }, { state: State.ACTIVE, x: half }, { x: half }, { state: State.END, x: half }]);
  });
  await wait(500);
  expect(screen.getByTestId('time-now').props.children).toBe('1:40');
  await press(screen.getByLabelText('Previous'));
  await seconds(3);
  expect(screen.getByTestId('time-now').props.children).toMatch(/^0:0\d$/);
});
