// Three playback faults: her Previous after a tap, a song queued while it plays, and the bar after a seek.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, screen } from '@testing-library/react-native';
import { Dimensions } from 'react-native';
import { State } from 'react-native-gesture-handler';
import { fireGestureHandler, getByGestureTestId } from 'react-native-gesture-handler/jest-utils';
import type { ApplePlayer, Wanted } from '../modules/apple-player';
import { remembering } from '../remembering';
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
  await press(screen.getByLabelText('Turn shuffle off')); // these tests name songs by their place in the Mix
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

const waitingFor = (fake: ReturnType<typeof standInServer>, ids: string[]) => fake.state.queue.filter((item) => ids.includes(item.id) && item.status === 'waiting').length;
// the song ends and the next begins
const ends = async (at: ReturnType<typeof pretendPlayer>['at']) => {
  at.index++;
  await seconds(4);
};

test('a queued repeat of the playing song is still there after queueing another', async () => {
  const { fake, titles } = await herOnAux();
  const song = fake.state.songs[0];
  await fake.queueAdd('mix', song.id);
  await seconds(5);
  await fake.queueAdd('mix', fake.state.songs[5].id);
  await seconds(5);
  expect(titles().slice(0, 3)).toEqual([song.title, song.title, fake.state.songs[5].title]);
  expect(fake.state.queue.map((item) => item.status)).toEqual(['waiting', 'waiting']);
});

test('Previous twice keeps what was queued, and the song just left comes next', async () => {
  const { fake, at, titles } = await herOnAux();
  for (let i = 0; i < 3; i++) await ends(at);
  await fake.queueAdd('mix', fake.state.songs[6].id);
  await fake.queueAdd('mix', fake.state.songs[7].id);
  await seconds(5);
  const ids = fake.state.queue.map((item) => item.id);
  await tapsFromHim(fake, 'previous');
  const left = titles()[0];
  await tapsFromHim(fake, 'previous');
  await seconds(5);
  expect(waitingFor(fake, ids)).toBe(2);
  expect(titles().slice(1, 4)).toContain(left);
});

test('after Previous the song just left comes next', async () => {
  const { fake, at, titles } = await herOnAux();
  for (let i = 0; i < 3; i++) await ends(at);
  const left = titles()[0];
  await tapsFromHim(fake, 'previous');
  await seconds(5);
  expect(titles()[1]).toBe(left);
});

test('his Next onto a queued song plays it once and takes it off the queue', async () => {
  const { fake, at, titles } = await herOnAux();
  const queued = fake.state.songs[6];
  await fake.queueAdd('mix', queued.id);
  await seconds(5);
  const [{ id }] = fake.state.queue;
  fake.state.commands.push({ action: 'next', trackId: null, itemId: null });
  await seconds(5);
  expect(titles()[0]).toBe(queued.title);
  expect(waitingFor(fake, [id])).toBe(0);
  await ends(at);
  expect(titles().slice(0, 2)).not.toContain(queued.title); // it is in the Mix too, so it comes round in its turn
});

const statuses = (fake: ReturnType<typeof standInServer>) => fake.state.queue.filter((item) => item.status === 'waiting').length;

test('Previous back onto a queued song has the song just left come next', async () => {
  const { fake, at, titles } = await herOnAux();
  await fake.queueAdd('mix', fake.state.songs[6].id);
  await seconds(5);
  await ends(at); // the queued one
  await ends(at); // and on down the Mix
  const left = titles()[0];
  await tapsFromHim(fake, 'previous');
  await seconds(5);
  expect(titles().slice(0, 2)).toEqual([fake.state.songs[6].title, left]);
});

test('a queued song that starts while sosu is reporting still leaves the queue', async () => {
  const { fake, at } = await herOnAux();
  await fake.queueAdd('mix', fake.state.songs[6].id);
  await seconds(5);
  const real = fake.hostReport;
  let armed = true;
  fake.hostReport = async (...args) => {
    if (armed) at.index++;
    armed = false;
    return real(...args);
  };
  await seconds(5);
  expect(statuses(fake)).toBe(0);
});

test('two songs passing unseen does not replay what was queued', async () => {
  const { fake, at, titles } = await herOnAux();
  for (let i = 0; i < 3; i++) await ends(at);
  await fake.queueAdd('mix', fake.state.songs[6].id);
  await fake.queueAdd('mix', fake.state.songs[1].id); // heard already
  await seconds(5);
  at.index += 2;
  await seconds(5);
  expect(titles()[0]).toBe(fake.state.songs[1].title);
  expect(statuses(fake)).toBe(0);
  expect(titles().slice(1, 3)).not.toContain(fake.state.songs[6].title);
});

test('his Next onto a queued copy of the playing song takes it off the queue', async () => {
  const { fake, titles } = await herOnAux();
  const song = fake.state.songs[0];
  await fake.queueAdd('mix', song.id);
  await seconds(5);
  fake.state.commands.push({ action: 'next', trackId: null, itemId: null });
  await seconds(5);
  expect(statuses(fake)).toBe(0);
  expect(titles()[1]).not.toBe(song.title);
});

test('tapping a song already heard, then Previous, keeps the queue', async () => {
  const { fake, at, titles } = await herOnAux();
  for (let i = 0; i < 3; i++) await ends(at);
  const left = titles()[0];
  await fake.queueAdd('mix', fake.state.songs[6].id);
  await fake.queueAdd('mix', fake.state.songs[7].id);
  await seconds(5);
  await press(screen.getByText(fake.state.songs[1].title));
  await seconds(5);
  await tapsFromHim(fake, 'previous');
  await seconds(5);
  expect(titles()[0]).toBe(left);
  expect(statuses(fake)).toBe(2);
});

const pausedThen = async (action: 'next' | 'previous', ms: number) => {
  const her = await herOnAux();
  await press(screen.getByText('Essence'));
  await seconds(3);
  her.fake.state.commands.push({ action: 'pause', trackId: null, itemId: null });
  await seconds(3);
  expect(her.at.playing).toBe(false);
  her.at.ms = ms;
  her.fake.state.commands.push({ action, trackId: null, itemId: null });
  await seconds(3);
  return her;
};

test('paused, Next plays the next song', async () => {
  const { at, titles } = await pausedThen('next', 0);
  expect(titles()[0]).not.toBe('Essence');
  expect(at.playing).toBe(true);
});

test('paused at the start of a song, Previous goes back and plays', async () => {
  const { at, titles } = await pausedThen('previous', 0);
  expect(titles()[0]).not.toBe('Essence');
  expect(at.playing).toBe(true);
});

test('paused well into a song, Previous restarts it and stays paused', async () => {
  const { at, player } = await pausedThen('previous', 20000);
  expect(player.previous).toHaveBeenCalled();
  expect(at.playing).toBe(false);
});

test('a pause while Next is still on its way is not undone', async () => {
  const { player, at } = pretendPlayer();
  let arrive = () => {};
  player.next = jest.fn(() => new Promise<void>((done) => (arrive = done)));
  const wrapped = remembering(player);
  at.playing = true;
  const skip = wrapped.next();
  await wrapped.pause();
  arrive();
  await skip;
  expect(at.playing).toBe(false);
});

test('paused with nothing behind it, Previous stays paused', async () => {
  const { player, at } = pretendPlayer();
  const wrapped = remembering(player);
  await wrapped.start([{ trackId: 'a', title: 'A', artist: 'B' } as Wanted], 0);
  await wrapped.pause();
  await wrapped.previous();
  expect(at.playing).toBe(false);
});

// ---- the playing song is queued again, and its repeat begins while sosu is reporting ----
// As on a phone: the clock runs on while sosu waits, and goes back to 0 when the repeat begins.
async function repeatDuringReport({ takes = 0, queuedLate = false } = {}) {
  const her = await herOnAux();
  const { fake, at, titles } = her;
  const song = fake.state.songs[0];
  const play = async (n: number) => {
    for (let i = 0; i < n; i++) {
      at.ms += 1000;
      await seconds(1);
    }
  };
  await fake.queueAdd('mix', song.id);
  await play(3);
  at.ms = (song.seconds - 6) * 1000;
  await play(3);
  expect(statuses(fake)).toBe(1); // the first time through is still playing
  expect(titles().slice(0, 2)).toEqual([song.title, song.title]);
  if (queuedLate) await fake.queueAdd('mix', fake.state.songs[6].id);
  const real = fake.hostReport;
  let armed = true;
  fake.hostReport = async (...args) => {
    if (!armed) return real(...args);
    armed = false;
    Object.assign(at, { index: at.index + 1, ms: 0 });
    if (takes) await new Promise((done) => setTimeout(done, takes));
    return real(...args);
  };
  await play(takes / 1000 + 5);
  expect(armed).toBe(false);
  expect(titles()[0]).toBe(song.title); // the repeat is playing
  return { ...her, song };
}

test('a repeat of the playing song that starts while sosu is reporting leaves the queue', async () => {
  const { fake, song, titles } = await repeatDuringReport();
  expect(statuses(fake)).toBe(0);
  expect(titles()[1]).not.toBe(song.title);
});

test('a repeat that starts during a slow report leaves the queue', async () => {
  const { fake, song, titles } = await repeatDuringReport({ takes: 9000 });
  expect(statuses(fake)).toBe(0);
  expect(titles()[1]).not.toBe(song.title);
});

test('a repeat that starts during a report, just after another song was queued, plays only once more', async () => {
  const { fake, song, titles } = await repeatDuringReport({ queuedLate: true });
  expect(titles().slice(0, 2)).toEqual([song.title, fake.state.songs[6].title]);
  expect(statuses(fake)).toBe(1); // only the other song
});
