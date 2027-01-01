// Closing sosu on her phone and opening it again during a session.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import type { ApplePlayer, Wanted } from '../modules/apple-player';
import { standInServer } from '../standIn';
import { press, startApp, wait } from '../test-utils/helpers';

beforeEach(() => AsyncStorage.clear());
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

// Keeps a queue of its own, as the real one does.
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

async function seconds(n: number) {
  for (let i = 0; i < n; i++) await wait(1000);
}

async function open(fake: ReturnType<typeof standInServer>, pretend = pretendPlayer()) {
  await startApp(fake, pretend.player);
  await seconds(3);
  return pretend;
}

async function keepPlaying() {
  const keep = screen.queryByText('Keep playing');
  await press(keep!);
  await seconds(3);
}

// her session, on a song someone queued that the Mix does not have
function onAnOutsideSong() {
  const fake = standInServer({ service: 'apple', driving: true });
  Object.assign(fake.state.drive!, { hostId: 'her', startedBy: 'her', service: 'apple', trackId: 'out' });
  fake.state.queue = [{ id: 'q-out', trackId: 'out', isrc: null, title: 'Outside', artist: 'X', seconds: 100, ownerId: 'her', queuedBy: 'her', status: 'played' }];
  return fake;
}
const save = (place: object) => AsyncStorage.setItem('mixPlace', JSON.stringify(place));

test('closed on a queued song the Mix does not have, she carries on down the Mix', async () => {
  const fake = standInServer({ service: 'apple' });
  const first = await open(fake);
  await press(screen.getByLabelText('Turn shuffle off')); // this test names songs by their place in the Mix
  await press(screen.getByText("I'm on aux"));
  await press(screen.getByText('Start'));
  await seconds(3);
  first.at.index = 2; // the third song
  await seconds(3);
  fake.state.queue.push({ id: 'q-out', trackId: 'out', isrc: null, title: 'Outside', artist: 'X', seconds: 100, ownerId: 'her', queuedBy: 'her', status: 'waiting' });
  await seconds(5);
  first.at.index++;
  await seconds(3);
  expect(fake.state.drive!.trackId).toBe('out');
  await screen.unmount();

  const again = await open(fake);
  await keepPlaying();
  expect(again.titles().slice(0, 2)).toEqual(['Outside', 'Run the World (Girls)']);
});

test('a place saved in another session is ignored', async () => {
  const fake = onAnOutsideSong();
  await save({ sessionId: 'yesterday', mixId: 'mix', anchor: 't3' });
  const { titles } = await open(fake);
  await keepPlaying();
  expect(titles()[1]).toBe('Great Guy');
});

test('a place saved in another Mix is ignored', async () => {
  const fake = onAnOutsideSong();
  await save({ sessionId: fake.state.drive!.sessionId, mixId: 'chill', anchor: 't3' });
  const { titles } = await open(fake);
  await keepPlaying();
  expect(titles()[1]).toBe('Great Guy');
});

test('a saved song that has left the Mix is ignored', async () => {
  const fake = onAnOutsideSong();
  await save({ sessionId: fake.state.drive!.sessionId, mixId: 'mix', anchor: 'gone' });
  const { titles } = await open(fake);
  await keepPlaying();
  expect(titles()[1]).toBe('Great Guy');
});

test('she takes over while he plays an outside song, and goes on from where she had got to', async () => {
  const fake = standInServer({ service: 'apple', driving: true });
  fake.state.drive!.trackId = 'out';
  await save({ sessionId: fake.state.drive!.sessionId, mixId: 'mix', anchor: 't3' });
  const { titles } = await open(fake);
  await press(screen.getByLabelText('Join session'));
  await press(screen.getByText('Tomi is on aux'));
  await press(screen.getByText('Take over'));
  await seconds(3);
  expect(titles()[0]).toBe('Run the World (Girls)');
});

test('a start that fails once does not move her saved place on', async () => {
  const fake = standInServer({ service: 'apple', driving: true });
  Object.assign(fake.state.drive!, { hostId: 'her', startedBy: 'her', service: 'apple', trackId: 'out' });
  fake.state.queue = [];
  await save({ sessionId: fake.state.drive!.sessionId, mixId: 'mix', anchor: 't3' });
  const pretend = pretendPlayer();
  jest.mocked(pretend.player.start).mockRejectedValueOnce(new Error('weak signal'));
  await open(fake, pretend);
  await keepPlaying();
  expect(pretend.titles()[0]).toBe('Run the World (Girls)');
});

// the storage mock is already a jest.fn, so restoreAllMocks would leave it changed
async function withStorage(method: 'getItem' | 'setItem', broken: () => Promise<never>, run: () => Promise<void>) {
  const mock = jest.mocked(AsyncStorage[method] as unknown as (...args: string[]) => Promise<unknown>);
  const real = mock.getMockImplementation()!;
  mock.mockImplementation((...args) => (args[0] === 'mixPlace' ? broken() : real(...args)));
  try {
    await run();
  } finally {
    mock.mockImplementation(real);
  }
}

test('storage that never answers does not keep the music waiting', () =>
  withStorage('getItem', () => new Promise<never>(() => {}), async () => {
    const { at } = await open(onAnOutsideSong());
    await keepPlaying();
    expect(at.playing).toBe(true);
  }));

test('storage that refuses to save does not stop the music', () =>
  withStorage('setItem', () => Promise.reject(new Error('full')), async () => {
    const { at, titles } = await open(standInServer({ service: 'apple' }));
    await press(screen.getByText("I'm on aux"));
    await press(screen.getByText('Start'));
    await seconds(5);
    expect(at.playing).toBe(true);
    expect(titles().length).toBeGreaterThan(5); // the whole Mix is lined up, not just the first few
  }));

const hers = (drive: object = {}) => {
  const fake = standInServer({ service: 'apple', driving: true });
  Object.assign(fake.state.drive!, { hostId: 'her', startedBy: 'her', service: 'apple', ...drive });
  return fake;
};
const card = () => screen.queryByText('Still on aux?');

test('opened during her session, she is asked whether she is still on aux', async () => {
  await open(hers());
  expect(card()).toBeTruthy();
  expect(screen.getByText('Car Mix was playing when sosu closed.')).toBeTruthy();
  expect(screen.getByText('Keep playing')).toBeTruthy();
  expect(screen.getByText('End session')).toBeTruthy();
});

test('with nothing playing, no music starts until she answers', async () => {
  const { player } = await open(hers());
  await seconds(20);
  expect(player.start).not.toHaveBeenCalled();
  expect(player.play).not.toHaveBeenCalled();
  expect(player.pause).not.toHaveBeenCalled();
});

test('Keep playing carries the session on', async () => {
  const fake = hers();
  const { at } = await open(fake);
  await press(screen.getByText('Keep playing'));
  await seconds(3);
  expect(card()).toBeNull();
  expect(at.playing).toBe(true);
  expect(fake.state.calls).not.toContain('end');
});

test('End session ends it, without a second note saying it ended', async () => {
  const fake = hers();
  const { player } = await open(fake);
  await press(screen.getByText('End session'));
  await seconds(8);
  expect(fake.state.drive).toBeNull();
  expect(player.start).not.toHaveBeenCalled();
  expect(screen.queryByText('The session ended')).toBeNull();
});

test('closing the card pauses nothing and ends nothing, and Play then carries on', async () => {
  const fake = hers();
  const { at, player } = await open(fake);
  await press(screen.getByLabelText('Close card'));
  await seconds(8);
  expect(card()).toBeNull();
  expect(fake.state.drive).not.toBeNull();
  expect(player.pause).not.toHaveBeenCalled();
  expect(player.start).not.toHaveBeenCalled();
  await press(screen.getByLabelText('Play Car Mix'));
  await seconds(3);
  expect(at.playing).toBe(true);
  expect(player.pause).not.toHaveBeenCalled();
});

test.each([true, false])('music still playing on reopen is not paused by the card or closing it (server says playing: %s)', async (isPlaying) => {
  const pretend = pretendPlayer();
  Object.assign(pretend.at, { entries: [{ trackId: 't1', isrc: null, title: 'Great Guy', artist: 'Asake' }], playing: true });
  await open(hers({ isPlaying }), pretend);
  expect(card()).toBeTruthy();
  await press(screen.getByLabelText('Close card'));
  await seconds(5);
  expect(pretend.at.playing).toBe(true);
  expect(pretend.player.pause).not.toHaveBeenCalled();
});

test('when he takes over while she is being asked, the card goes and her phone stays quiet', async () => {
  const fake = hers();
  const { player } = await open(fake);
  Object.assign(fake.state.drive!, { hostId: 'tomi', service: 'spotify', epoch: 1 });
  await seconds(5);
  expect(card()).toBeNull();
  expect(player.start).not.toHaveBeenCalled();
  expect(fake.state.drive).not.toBeNull();
});

test('his phone is not asked', async () => {
  const fake = standInServer({ driving: true });
  await open(fake);
  expect(card()).toBeNull();
});

test('she is not asked about his session', async () => {
  await open(standInServer({ service: 'apple', driving: true }));
  expect(card()).toBeNull();
});

test('she is not asked just after starting a session', async () => {
  const { at } = await open(standInServer({ service: 'apple' }));
  await press(screen.getByText("I'm on aux"));
  await press(screen.getByText('Start'));
  await seconds(8);
  expect(card()).toBeNull();
  expect(at.playing).toBe(true);
});

test('nor when she started it before sosu had managed its first look', async () => {
  const fake = standInServer({ service: 'apple' });
  const weak = jest.spyOn(fake, 'drive').mockRejectedValue(new Error('no signal'));
  await open(fake);
  await press(screen.getByText("I'm on aux"));
  const start = fake.onAux;
  fake.onAux = async (...args) => {
    const reply = await start(...args);
    weak.mockRestore();
    return reply;
  };
  await press(screen.getByText('Start'));
  await seconds(8);
  expect(fake.state.drive).not.toBeNull();
  expect(card()).toBeNull();
});

test('coming back from the background does not ask', async () => {
  const listen = jest.spyOn(AppState, 'addEventListener');
  const { at } = await open(standInServer({ service: 'apple' }));
  await press(screen.getByText("I'm on aux"));
  await press(screen.getByText('Start'));
  await seconds(3);
  for (const state of ['background', 'active'] as const) {
    await act(async () => listen.mock.calls.forEach(([, listener]) => listener(state)));
    await seconds(5);
  }
  expect(card()).toBeNull();
  expect(at.playing).toBe(true);
});
