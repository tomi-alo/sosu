// Her phone on aux: a song leaves the queue when it has had its turn, and only then.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { screen } from '@testing-library/react-native';
import type { ApplePlayer, Wanted } from '../modules/apple-player';
import type { HostCommand } from '../server';
import { standInServer, standInSongs } from '../standIn';
import { openPlayer, press, startApp, wait } from '../test-utils/helpers';

beforeEach(() => AsyncStorage.clear());
afterEach(() => jest.useRealTimers());

const LENGTH = 200000; // every pretend song, as the list has it

async function seconds(n: number) {
  for (let i = 0; i < n; i++) await wait(1000);
}

// As the real one: songs run by the clock and follow each other by themselves, whether sosu is awake or not.
// off: how much longer each song really is than the list says
// place: a build that also says where in its list it is. lacks: songs Apple Music does not have
function pretendPlayer(off: number, place = false, lacks: string[] = []) {
  const real = LENGTH + off;
  const at = { entries: [] as Wanted[], index: 0, playing: false, ms: 0, seen: 0 };
  const settle = () => {
    const now = Date.now();
    if (at.playing) at.ms += now - at.seen;
    at.seen = now;
    for (; at.ms >= real && at.entries[at.index]; at.index++) at.ms -= real;
  };
  const set = (change: Partial<typeof at>) => {
    settle();
    Object.assign(at, change);
  };
  const player: ApplePlayer = {
    authorize: jest.fn(async () => true),
    start: jest.fn(async (songs, ms) => {
      set({ entries: songs, index: 0, playing: true, ms });
      return [];
    }),
    setUpcoming: jest.fn(async (songs) => {
      settle();
      at.entries = [...at.entries.slice(0, at.index + 1), ...songs.filter((song) => !lacks.includes(song.title))];
      if (place) return { place: at.index, count: at.entries.length, missing: songs.filter((song) => lacks.includes(song.title)).map((song) => song.trackId) };
    }),
    play: jest.fn(async () => set({ playing: true })),
    pause: jest.fn(async () => set({ playing: false })),
    next: jest.fn(async () => {
      settle();
      set({ index: at.index + 1, ms: 0 });
    }),
    previous: jest.fn(async () => {
      settle();
      set({ index: at.ms > 3000 ? at.index : Math.max(0, at.index - 1), ms: 0 });
    }),
    state: jest.fn(async () => {
      settle();
      const state = { trackId: at.entries[at.index]?.trackId ?? null, playing: at.playing, progressMs: at.ms };
      return place ? { ...state, place: at.entries[at.index] ? at.index : null, count: at.entries.length } : state;
    }),
  };
  const titles = () => {
    settle();
    return at.entries.slice(at.index).map((song) => song.title);
  };
  return { player, at, set, titles };
}

// her phone is locked: time and the music go on, and sosu does nothing
const asleep = (ms: number) => jest.setSystemTime(Date.now() + ms);

let place = false; // the build on her phone says where in its list the player is
async function herOnAux(off = 0, lacks: string[] = []) {
  const songs = standInSongs();
  songs[0].title = 'Prom';
  songs[6].title = 'Halo';
  const fake = standInServer({ service: 'apple', songs });
  const pretend = pretendPlayer(off, place, lacks);
  jest.useFakeTimers();
  await startApp(fake, pretend.player);
  await press(screen.getByLabelText('Turn shuffle off')); // these tests name songs by their place in the Mix
  await press(screen.getByText("I'm on aux"));
  await press(screen.getByText('Start'));
  await seconds(3);
  expect(pretend.titles()[0]).toBe('Prom');
  const waiting = () => fake.state.queue.filter((item) => item.status === 'waiting').map((item) => item.title);
  const tap = (action: HostCommand['action']) => fake.state.commands.push({ action, trackId: null, itemId: null });
  const queue = async (...names: string[]) => {
    for (const name of names) await fake.queueAdd('mix', songs.find((song) => song.title === name)!.id);
    await seconds(3);
    expect(waiting()).toEqual(names);
    const has = names.filter((name) => !lacks.includes(name));
    expect(pretend.titles().slice(1, has.length + 1)).toEqual(has);
  };
  return { fake, ...pretend, waiting, tap, queue };
}
type Her = Awaited<ReturnType<typeof herOnAux>>;

// Prom plays to its end, so it is the song just before the one playing
async function promJustBefore(her: Her) {
  her.set({ ms: LENGTH - 2000 });
  await seconds(5);
  expect(her.titles()[0]).toBe('Dance For You');
}

describe.each([
  ['an older build, by the clock', false],
  ['a build that says its place', true],
])('%s:', (_build, says) => {
  beforeEach(() => void (place = says));

  // ---- songs that pass while sosu sleeps ----
  test.each<[string, number, (her: Her) => unknown]>([
    ['the song that was playing', 20000, () => {}],
    ['the song that was playing, now further in than when sosu slept', 120000, () => {}],
    ['the song just before', 20000, promJustBefore],
  ])('Halo and Prom both pass while her phone is locked, and Prom is %s: both leave the queue', async (_name, into, before) => {
    const her = await herOnAux();
    await before(her);
    await her.queue('Halo', 'Prom');
    her.set({ ms: 50000 });
    await seconds(2);
    const { index } = her.at;
    asleep(LENGTH - her.at.ms + LENGTH + into);
    expect(her.titles()[0]).toBe('Prom');
    expect(her.at.index).toBe(index + 2); // Halo went by, and the queued Prom is playing
    await seconds(5);
    expect(her.waiting()).toEqual([]);
    expect(her.titles()[0]).toBe('Prom');
    expect(her.titles().slice(1, 3)).not.toContain('Halo'); // neither is lined up again
    expect(her.titles()[1]).not.toBe('Prom');
  });

  test('the playing song is queued again and its repeat begins while her phone is locked: it leaves the queue', async () => {
    const her = await herOnAux();
    await her.queue('Prom');
    her.set({ ms: 50000 });
    await seconds(2);
    asleep(LENGTH - her.at.ms + 20000);
    await seconds(5);
    expect(her.titles()[0]).toBe('Prom');
    expect(her.waiting()).toEqual([]);
    expect(her.titles()[1]).not.toBe('Prom');
  });

  test.each<[string, string, (her: Her) => unknown]>([
    ['the song that was playing', 'Dance For You', () => {}],
    ['the song just before', 'Essence', promJustBefore],
  ])('Halo and Prom both finish while her phone is locked, Prom is %s, and a third song is playing when she opens sosu: both leave the queue', async (_name, third, before) => {
    const her = await herOnAux();
    await before(her);
    await her.queue('Halo', 'Prom');
    her.set({ ms: 50000 });
    await seconds(2);
    asleep(LENGTH - her.at.ms + LENGTH * 2 + 20000);
    expect(her.titles()[0]).toBe(third);
    await seconds(5);
    expect(her.waiting()).toEqual([]);
    expect(her.titles()[0]).toBe(third);
    expect(her.titles().slice(1, 3)).not.toContain('Halo');
    expect(her.titles()[1]).not.toBe('Prom');
  });

  // Two songs end while she sleeps, so what each is off by counts twice. By the clock, the limit is 5 seconds in all.
  test.each([
    ['2 seconds longer', 'both leave', 2000, []],
    ['2 seconds shorter', 'both leave', -2000, []],
    ['3 seconds longer', 'past the limit, so both stay by the clock and leave by the place', 3000, ['Halo', 'Prom']],
    ['3 seconds shorter', 'past the limit, so both stay by the clock and leave by the place', -3000, ['Halo', 'Prom']],
  ])('Halo and Prom both pass while her phone is locked, and each song is really %s than listed: %s', async (_name, _then, off, left) => {
    const her = await herOnAux(off);
    await her.queue('Halo', 'Prom');
    her.set({ ms: 50000 });
    await seconds(2);
    const { index } = her.at;
    asleep((LENGTH + off) * 2 - her.at.ms + 20000);
    expect(her.titles()[0]).toBe('Prom');
    expect(her.at.index).toBe(index + 2);
    await seconds(5);
    expect(her.waiting()).toEqual(place ? [] : left);
  });

  // ---- nothing queued has had its turn ----
  test.each<[string, (her: Her) => unknown]>([
    ['his Previous', async (her) => {
      await promJustBefore(her);
      await her.queue('Halo', 'Prom');
      her.set({ ms: 0 });
      her.tap('previous');
    }],
    ['Previous on her lock screen', async (her) => {
      await promJustBefore(her);
      await her.queue('Halo', 'Prom');
      her.set({ index: her.at.index - 1, ms: 0 });
    }],
    ['ten minutes paused with sosu asleep, then Previous on her lock screen', async (her) => {
      await promJustBefore(her);
      await her.queue('Halo', 'Prom');
      her.set({ playing: false });
      asleep(600000);
      her.set({ index: her.at.index - 1, ms: 0, playing: true });
      asleep(20000);
    }],
    ['ten minutes paused with sosu asleep, then the same song played on', async (her) => {
      await her.queue('Halo', 'Prom');
      her.set({ playing: false });
      asleep(600000);
      her.set({ playing: true });
      asleep(60000);
    }],
    ['ten minutes paused with sosu asleep, then the same song started again', async (her) => {
      await her.queue('Halo', 'Prom');
      her.set({ ms: 50000 });
      await seconds(2);
      her.set({ playing: false });
      asleep(600000);
      her.set({ ms: 0, playing: true });
      asleep(20000);
    }],
  ])('%s: Halo and Prom both stay in the queue', async (_name, happens) => {
    const her = await herOnAux();
    await happens(her);
    await seconds(5);
    expect(her.titles()[0]).toBe('Prom');
    expect(her.waiting()).toEqual(['Halo', 'Prom']);
  });

  test('only the repeat of the playing song is queued, ten minutes paused with sosu asleep, then the song is started again: it stays in the queue', async () => {
    const her = await herOnAux();
    await her.queue('Prom');
    her.set({ ms: 50000 });
    await seconds(2);
    her.set({ playing: false });
    asleep(600000);
    her.set({ ms: 0, playing: true });
    asleep(20000);
    await seconds(5);
    expect(her.titles().slice(0, 2)).toEqual(['Prom', 'Prom']);
    expect(her.waiting()).toEqual(['Prom']);
  });

  test('her own Previous, tapped as sosu wakes from a pause just as long as both songs: Halo and Prom both stay in the queue', async () => {
    const her = await herOnAux();
    await promJustBefore(her);
    await her.queue('Halo', 'Prom');
    await openPlayer();
    her.set({ ms: 1000, playing: false });
    await seconds(2);
    asleep(LENGTH * 2 - 1000);
    await press(screen.getByLabelText('Previous'));
    await seconds(5);
    expect(her.titles()[0]).toBe('Prom');
    expect(her.waiting()).toEqual(['Halo', 'Prom']);
  });

  // ---- the playing song is queued twice ----
  // left: how much of the song is still to play
  async function promQueuedTwice(left: number) {
    const her = await herOnAux();
    await her.queue('Prom', 'Prom');
    her.set({ ms: LENGTH - left - 2000 });
    await seconds(2);
    expect(her.waiting()).toEqual(['Prom', 'Prom']);
    return her;
  }

  // the copy now playing runs to its end and the next one begins
  async function playsOut(her: Her) {
    her.set({ ms: LENGTH - 4000 });
    await seconds(8);
  }

  test.each([
    ['with 5 seconds left', 5000],
    ['with 2 seconds left', 2000],
    ['early in the song', 150000],
  ])('his Next %s, with the song queued twice: one copy leaves, then the other plays and leaves', async (_name, left) => {
    const her = await promQueuedTwice(left);
    const { index } = her.at;
    her.tap('next');
    await seconds(5);
    expect(her.at.index).toBe(index + 1); // Next was carried out, once
    expect(her.waiting()).toEqual(['Prom']);
    expect(her.titles().slice(0, 2)).toEqual(['Prom', 'Prom']);
    await playsOut(her);
    expect(her.titles()[0]).toBe('Prom');
    expect(her.waiting()).toEqual([]);
    expect(her.titles()[1]).not.toBe('Prom');
  });

  test('the song queued twice and left to play out: one copy leaves each time it begins', async () => {
    const her = await promQueuedTwice(150000);
    await playsOut(her);
    expect(her.titles().slice(0, 2)).toEqual(['Prom', 'Prom']);
    expect(her.waiting()).toEqual(['Prom']);
    await playsOut(her);
    expect(her.titles()[0]).toBe('Prom');
    expect(her.waiting()).toEqual([]);
    expect(her.titles()[1]).not.toBe('Prom');
  });

  test('the playing song is queued twice and both copies begin while her phone is locked: both leave the queue', async () => {
    const her = await promQueuedTwice(150000);
    const { index } = her.at;
    asleep(LENGTH - her.at.ms + LENGTH + 20000);
    expect(her.titles()[0]).toBe('Prom');
    expect(her.at.index).toBe(index + 2);
    await seconds(5);
    expect(her.waiting()).toEqual([]);
    expect(her.titles()[1]).not.toBe('Prom');
  });

  test('his Next with 2 seconds left onto Halo, which is queued twice: exactly one copy leaves and the other stays in the queue', async () => {
    const her = await herOnAux();
    await her.queue('Halo', 'Halo');
    her.set({ ms: LENGTH - 4000 });
    await seconds(2);
    const { index } = her.at;
    her.tap('next');
    await seconds(5);
    expect(her.at.index).toBe(index + 1); // Next was carried out, once
    expect(her.titles()[0]).toBe('Halo');
    expect(her.waiting()).toEqual(['Halo']);
  });

  // ---- going back to a song that passed while sosu slept ----
  test('Halo and the queued Prom pass while her phone is locked, then Previous on her lock screen goes back to Halo: the two songs still queued stay', async () => {
    const her = await herOnAux();
    await her.queue('Halo', 'Prom', 'Soweto', 'Passionfruit');
    her.set({ ms: 50000 });
    await seconds(2);
    asleep(LENGTH - her.at.ms + LENGTH + 20000);
    await seconds(5);
    expect(her.titles()[0]).toBe('Prom');
    expect(her.waiting()).toEqual(['Soweto', 'Passionfruit']);
    her.set({ index: her.at.index - 1, ms: 0 });
    await seconds(5);
    expect(her.waiting()).toEqual(['Soweto', 'Passionfruit']);
    // the song just left comes next in the Mix, and the Mix goes on from there
    expect(her.titles().slice(0, 5)).toEqual(['Halo', 'Soweto', 'Passionfruit', 'Prom', 'Dance For You']);
  });

  test('Halo passes while her phone is locked and a song not heard before is on, then Previous on her lock screen goes back to Halo: the songs queued stay', async () => {
    const her = await herOnAux();
    await her.queue('Halo');
    her.set({ ms: 50000 });
    await seconds(2);
    asleep(LENGTH - her.at.ms + LENGTH + 20000);
    await seconds(5);
    expect(her.titles()[0]).toBe('Dance For You');
    expect(her.waiting()).toEqual([]);
    await her.queue('Soweto', 'Passionfruit');
    her.set({ index: her.at.index - 1, ms: 0 });
    await seconds(5);
    expect(her.waiting()).toEqual(['Soweto', 'Passionfruit']);
    expect(her.titles().slice(0, 5)).toEqual(['Halo', 'Soweto', 'Passionfruit', 'Dance For You', 'Essence']);
  });

  test('Halo passed while her phone was locked and is queued again behind three others, and all four pass while it is locked again: all leave the queue', async () => {
    const her = await herOnAux();
    await her.queue('Halo');
    her.set({ ms: 50000 });
    await seconds(2);
    asleep(LENGTH - her.at.ms + LENGTH + 20000);
    await seconds(5);
    expect(her.titles()[0]).toBe('Dance For You');
    her.set({ ms: LENGTH - 2000 });
    await seconds(5);
    expect(her.titles()[0]).toBe('Essence');
    await her.queue('Calm Down', 'Soweto', 'Passionfruit', 'Halo');
    asleep(LENGTH - her.at.ms + LENGTH * 3 + 20000);
    expect(her.titles()[0]).toBe('Halo');
    await seconds(5);
    expect(her.waiting()).toEqual([]);
    expect(her.titles().slice(0, 2)).toEqual(['Halo', 'Run the World (Girls)']);
  });

  test('sosu opened again 195 seconds into a song, and his Next answers for her onto Halo, which is queued twice: one copy stays in the queue', async () => {
    const songs = standInSongs();
    songs[6].title = 'Halo';
    const fake = standInServer({ service: 'apple', songs, driving: true });
    Object.assign(fake.state.drive!, { hostId: 'her', startedBy: 'her', service: 'apple', progressMs: 195000 });
    fake.state.queue = [];
    await fake.queueAdd('mix', songs[6].id);
    await fake.queueAdd('mix', songs[6].id);
    const { player, at, titles } = pretendPlayer(0, place);
    jest.useFakeTimers();
    await startApp(fake, player);
    await seconds(3);
    expect(screen.queryByText('Still on aux?')).toBeTruthy();
    fake.state.commands.push({ action: 'next', trackId: null, itemId: null });
    await seconds(6);
    expect(titles()[0]).toBe('Halo');
    expect(at.index).toBe(1); // started where it was, then Next once
    expect(fake.state.queue.map((item) => item.status)).toEqual(['played', 'waiting']);
  });

  // ---- Previous tapped in sosu: it knows which way she went ----
  const previousTaps: [string, (her: Her) => unknown][] = [
    ['his Previous', (her) => her.tap('previous')],
    ['her own Previous', () => press(screen.getByLabelText('Previous'))],
  ];
  async function songEnds(her: Her, next: string) {
    her.set({ ms: LENGTH - 2000 });
    await seconds(5);
    expect(her.titles()[0]).toBe(next);
  }

  test.each(previousTaps)('%s goes back past a song that played while sosu slept, onto one that is queued again: nothing leaves the queue', async (_name, previous) => {
    const her = await herOnAux();
    await openPlayer();
    await songEnds(her, 'Dance For You');
    await her.queue('Halo');
    asleep(LENGTH - her.at.ms + LENGTH + 20000);
    await seconds(5);
    expect(her.titles()[0]).toBe('Essence');
    expect(her.waiting()).toEqual([]);
    await her.queue('Soweto', 'Dance For You');
    her.set({ ms: 0 });
    await previous(her);
    await seconds(5);
    expect(her.titles()[0]).toBe('Dance For You');
    expect(her.waiting()).toEqual(['Soweto', 'Dance For You']);
    // where the other Dance For You is lined up is not what this is about
    expect(her.titles().filter((title) => title !== 'Dance For You').slice(0, 3)).toEqual(['Soweto', 'Essence', 'Run the World (Girls)']);
  });

  test.each(previousTaps)('aux went to him and back to her, then %s goes back to a song from before that: nothing leaves the queue', async (_name, previous) => {
    const her = await herOnAux();
    await openPlayer();
    await songEnds(her, 'Dance For You');
    await songEnds(her, 'Essence');
    Object.assign(her.fake.state.drive!, { epoch: 2 });
    await seconds(6);
    expect(her.titles()[0]).toBe('Essence');
    await her.queue('Soweto', 'Passionfruit');
    her.set({ ms: 0 });
    await previous(her);
    await seconds(5);
    expect(her.waiting()).toEqual(['Soweto', 'Passionfruit']);
    expect(her.titles().slice(0, 5)).toEqual(['Dance For You', 'Soweto', 'Passionfruit', 'Essence', 'Run the World (Girls)']);
  });

  // Dance For You is on because of a Previous, and is queued again behind Halo
  async function wentBackToDance(previous: (her: Her) => unknown) {
    const her = await herOnAux();
    await openPlayer();
    await songEnds(her, 'Dance For You');
    await songEnds(her, 'Essence');
    her.set({ ms: 0 });
    await previous(her);
    await seconds(5);
    expect(her.titles()[0]).toBe('Dance For You');
    await her.queue('Halo', 'Dance For You');
    return her;
  }
  async function bothPlayAndLeave(her: Her) {
    await songEnds(her, 'Halo');
    expect(her.waiting()).toEqual(['Dance For You']);
    await songEnds(her, 'Dance For You');
    expect(her.waiting()).toEqual([]);
  }

  test.each(previousTaps)('after %s, queued songs that then really play leave the queue, even the song she went back to', async (_name, previous) => {
    await bothPlayAndLeave(await wentBackToDance(previous));
  });

  test.each(previousTaps)('%s more than 3 seconds into a song starts it again: the queue stays as it was, and the songs that play next leave it as always', async (_name, previous) => {
    const her = await wentBackToDance(previous);
    her.set({ ms: 50000 });
    await seconds(2);
    const { index } = her.at;
    await previous(her);
    await seconds(5);
    expect(her.titles().slice(0, 3)).toEqual(['Dance For You', 'Halo', 'Dance For You']);
    expect(her.at.index).toBe(index);
    expect(her.at.ms).toBeLessThan(10000); // it did go back to the start
    expect(her.waiting()).toEqual(['Halo', 'Dance For You']);
    await bothPlayAndLeave(her);
  });
});

// ---- what the clock gets wrong, or cannot tell ----
describe('a build that says its place, where the clock is no help:', () => {
  beforeEach(() => void (place = true));

  test('ten minutes paused while her phone is locked, then Halo and Prom both pass: both leave the queue', async () => {
    const her = await herOnAux();
    await her.queue('Halo', 'Prom', 'Soweto');
    her.set({ ms: 50000 });
    await seconds(2);
    her.set({ playing: false });
    asleep(600000);
    her.set({ playing: true });
    asleep(LENGTH - her.at.ms + LENGTH + 20000);
    expect(her.titles()[0]).toBe('Prom');
    await seconds(5);
    expect(her.waiting()).toEqual(['Soweto']);
    expect(her.titles().slice(0, 2)).toEqual(['Prom', 'Soweto']);
  });

  test.each([
    ['one copy begins', 0, ['Prom']],
    ['both copies begin', LENGTH, []],
  ])('the playing song is queued twice, and after a pause while her phone is locked %s: only what began leaves', async (_name, more, left) => {
    const her = await herOnAux();
    await her.queue('Prom', 'Prom');
    her.set({ ms: 50000, playing: false });
    await seconds(2);
    asleep(600000);
    her.set({ playing: true });
    asleep(LENGTH - her.at.ms + more + 20000);
    await seconds(5);
    expect(her.titles()[0]).toBe('Prom');
    expect(her.waiting()).toEqual(left);
  });

  test('Next on her lock screen, early in a song that is queued again: one copy leaves', async () => {
    const her = await herOnAux();
    await her.queue('Prom', 'Halo');
    her.set({ index: her.at.index + 1, ms: 0 });
    await seconds(5);
    expect(her.titles().slice(0, 2)).toEqual(['Prom', 'Halo']);
    expect(her.waiting()).toEqual(['Halo']);
  });

  test('the song started again from her lock screen in its last 10 seconds: its queued repeat stays', async () => {
    const her = await herOnAux();
    await her.queue('Prom');
    her.set({ ms: LENGTH - 7000 });
    await seconds(2);
    her.set({ ms: 0 });
    await seconds(5);
    expect(her.waiting()).toEqual(['Prom']);
    expect(her.titles().slice(0, 2)).toEqual(['Prom', 'Prom']);
  });

  test('Next twice on her lock screen while sosu sleeps, onto a queued song she heard just before: both leave', async () => {
    const her = await herOnAux();
    await promJustBefore(her);
    await her.queue('Halo', 'Prom', 'Soweto');
    asleep(5000);
    her.set({ index: her.at.index + 2, ms: 0 });
    asleep(5000);
    await seconds(5);
    expect(her.titles()[0]).toBe('Prom');
    expect(her.waiting()).toEqual(['Soweto']);
  });

  test('his Next arrives just after her song ended by itself onto Halo, which is queued twice: both leave', async () => {
    const her = await herOnAux();
    await her.queue('Halo', 'Halo');
    her.fake.hostReport = ((report) => async (...args: Parameters<typeof report>) => {
      const reply = await report(...args);
      // the song ends while his tap is on its way back to her
      if (reply.commands.some((command) => command.action === 'next')) her.set({ index: her.at.index + 1, ms: 0 });
      return reply;
    })(her.fake.hostReport);
    her.tap('next');
    await seconds(5);
    expect(her.titles()[0]).toBe('Halo');
    expect(her.waiting()).toEqual([]);
  });

  test('Apple Music lacks the first queued song, and two others pass while her phone is locked: the last one stays', async () => {
    const her = await herOnAux(0, ['Calm Down']);
    await her.queue('Calm Down', 'Halo', 'Prom', 'Soweto');
    her.set({ ms: 50000 });
    await seconds(2);
    her.set({ playing: false });
    asleep(600000);
    her.set({ playing: true });
    asleep(LENGTH - her.at.ms + LENGTH + 20000);
    expect(her.titles()[0]).toBe('Prom');
    await seconds(5);
    expect(her.waiting()).toEqual(['Soweto']);
  });

  test('a song ends while the next ones are being lined up: it leaves once, and does not play twice', async () => {
    const her = await herOnAux();
    await her.queue('Halo');
    const line = her.player.setUpcoming;
    her.player.setUpcoming = jest.fn(async (songs: Wanted[]) => {
      her.player.setUpcoming = line;
      her.set({ index: her.at.index + 1, ms: 0 });
      return line(songs);
    });
    await her.fake.queueAdd('mix', standInSongs()[3].id);
    await seconds(6);
    expect(her.titles()[0]).toBe('Halo');
    expect(her.titles()[1]).not.toBe('Halo');
    expect(her.waiting()).toHaveLength(1);
  });
});

// ---- a place that makes no sense ----
test.each<[string, (state: any, slept: boolean) => object]>([
  ['the player drops songs it has played, so its place never moves', (state) => ({ ...state, place: 0, count: state.count - state.place })],
  ['the player cannot find its place', (state) => ({ ...state, place: null })],
  ['the place is one too far after the sleep, where another song is', (state, slept) => ({ ...state, place: state.place + (slept ? 1 : 0) })],
])('%s: the clock decides, so both queued songs leave after a sleep', async (_name, odd) => {
  place = true;
  const her = await herOnAux();
  const { state } = her.player;
  let slept = false;
  her.player.state = jest.fn(async () => odd(await state(), slept) as Awaited<ReturnType<typeof state>>);
  await her.queue('Halo', 'Prom');
  her.set({ ms: 50000 });
  await seconds(2);
  slept = true;
  asleep(LENGTH - her.at.ms + LENGTH + 20000);
  await seconds(5);
  expect(her.titles()[0]).toBe('Prom');
  expect(her.waiting()).toEqual([]);
  expect(her.titles()[1]).toBe('Dance For You'); // the Mix skips nothing
});
