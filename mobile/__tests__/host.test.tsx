import AsyncStorage from '@react-native-async-storage/async-storage';
// Her phone on aux (with a pretend Apple Music player), taking over, and more than one Mix.
import { act, fireEvent, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import type { ApplePlayer, Wanted } from '../modules/apple-player';
import { ServerError } from '../server';
import { standInServer } from '../standIn';
import { choose, looked, nameIt, miniTitle, press, startApp, wait } from '../test-utils/helpers';

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

// Keeps a queue of its own, as the real one does.
function pretendPlayer(allowed = true) {
  const at = { entries: [] as Wanted[], index: 0, playing: false, ms: 0 };
  const player: ApplePlayer = {
    authorize: jest.fn(async () => allowed),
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
  const current = () => at.entries[at.index]?.title;
  return { player, at, current };
}

// one second at a time, so the screen redraws in between, as it does on a phone
async function seconds(n: number) {
  for (let i = 0; i < n; i++) await wait(1000);
}

async function herPhone(fake = standInServer({ service: 'apple' }), pretend = pretendPlayer()) {
  await startApp(fake, pretend.player);
  return { fake, ...pretend };
}
async function onAux() {
  await press(screen.getByLabelText('Turn shuffle off')); // these tests name songs by their place in the Mix
  await press(screen.getByText("I'm on aux"));
  await press(screen.getByText('Start'));
  await seconds(3);
}

beforeEach(() => AsyncStorage.clear()); // or one test's "joined" carries into the next
test('she starts a session and her phone plays the Mix', async () => {
  const { fake, current, at } = await herPhone();
  await onAux();
  expect(current()).toBe('Great Guy');
  expect(at.playing).toBe(true);
  expect(screen.getByText("You're on aux")).toBeTruthy();
  await seconds(3);
  expect(miniTitle()).toBe('Great Guy');
  expect(fake.state.drive!.isPlaying).toBe(true);
});

// Apple looks every song up before it can play it, so the first one must not wait for the rest
test('she hears the first song without waiting for the others to be found', async () => {
  const { player } = await herPhone();
  await onAux();
  expect(jest.mocked(player.start).mock.calls[0][0].map((song) => song.title)).toEqual(['Great Guy']);
  expect(player.setUpcoming).toHaveBeenCalled();
});

test('a song Apple Music does not have is passed over', async () => {
  const pretend = pretendPlayer();
  const real = pretend.player.start;
  pretend.player.start = jest.fn(async (songs, ms) => (songs[0].title === 'Great Guy' ? [songs[0].trackId] : real(songs, ms)));
  const { current } = await herPhone(undefined, pretend);
  await onAux();
  expect(current()).toBeTruthy();
  expect(current()).not.toBe('Great Guy');
  expect(pretend.at.playing).toBe(true);
});

test('a player that keeps failing says why', async () => {
  const pretend = pretendPlayer();
  pretend.player.start = jest.fn(async () => {
    throw new Error('Developer token request failed');
  });
  await herPhone(undefined, pretend);
  await onAux();
  expect(screen.getByText(/Developer token request failed/)).toBeTruthy();
});

// a weak signal or a locked phone must not leave her with one song and then silence
test('a few songs are lined up even when the server cannot be told', async () => {
  const fake = standInServer({ service: 'apple' });
  fake.hostReport = async () => {
    throw new ServerError('offline', 'no signal');
  };
  const { at } = await herPhone(fake);
  await onAux();
  expect(at.entries.length).toBeGreaterThan(1);
});

test('if the player runs out on a weak signal, she still gets the next song', async () => {
  const { fake, at, player } = await herPhone();
  await onAux();
  const real = fake.hostReport;
  let lost = true;
  fake.hostReport = async (...args) => {
    if (lost && !at.entries.length) {
      lost = false;
      throw new ServerError('offline', 'no signal');
    }
    return real(...args);
  };
  Object.assign(at, { entries: [], index: 0, playing: false });
  await seconds(8);
  expect(at.playing).toBe(true);
  expect(player.start).toHaveBeenCalledTimes(2);
});

test('a paused player that lets go of its song stays quiet', async () => {
  const { fake, at, player } = await herPhone();
  await onAux();
  fake.state.commands.push({ action: 'pause', trackId: null, itemId: null });
  await seconds(3);
  Object.assign(at, { entries: [], index: 0 });
  await seconds(8);
  expect(at.playing).toBe(false);
  expect(player.start).toHaveBeenCalledTimes(1);
});

test('ending while a drag along the bar is loading leaves nothing playing', async () => {
  const pretend = pretendPlayer();
  const { fake } = await herPhone(undefined, pretend);
  await onAux();
  let release = () => {};
  const real = pretend.player.start;
  pretend.player.start = jest.fn((songs, ms) => new Promise<string[]>((done) => (release = () => void real(songs, ms).then(done))));
  fake.state.commands.push({ action: 'seek', trackId: pretend.at.entries[pretend.at.index].trackId, itemId: null, positionMs: 1000 });
  await seconds(2);
  fake.state.drive = null;
  await seconds(5);
  await act(async () => release());
  await seconds(2);
  expect(pretend.at.playing).toBe(false);
});

test('a song queued during her session plays next', async () => {
  const { fake, at } = await herPhone();
  await onAux();
  await fake.queueAdd('mix', 's6');
  await seconds(5);
  expect(at.entries[at.index + 1].title).toBe('Calm Down');
});

// her phone wraps the Mix around, so the song before is also waiting at the far end of what comes next
test('going back to the song before keeps the queue', async () => {
  const { fake, player, current } = await herPhone();
  await onAux();
  await player.next();
  await seconds(2);
  await fake.queueAdd('mix', 's6');
  await fake.queueAdd('mix', 's8');
  await seconds(5);
  await player.previous();
  await seconds(5);
  expect(current()).toBe('Great Guy');
  expect(fake.state.queue.map((item) => item.status)).toEqual(['waiting', 'waiting']);
});

test('a queued song her phone reaches leaves the queue, even if the app slept through it', async () => {
  const { fake, at } = await herPhone();
  await onAux();
  await fake.queueAdd('mix', 's6');
  await fake.queueAdd('mix', 's8');
  await seconds(5);
  at.index += 2; // two songs went by
  await seconds(3);
  expect(fake.state.queue.map((item) => item.status)).toEqual(['played', 'played']);
  expect(at.entries[at.index + 1].title).toBe('Dance For You'); // the Mix carries on where it was
});

test('taps from the other phone are carried out on hers', async () => {
  const { fake, at, current } = await herPhone();
  await onAux();
  fake.state.commands.push({ action: 'pause', trackId: null, itemId: null });
  await seconds(2);
  expect(at.playing).toBe(false);
  fake.state.commands.push({ action: 'play', trackId: 't7', itemId: null });
  await seconds(2);
  expect(current()).toBe('Peru');
});

test('when he takes over, her phone stops', async () => {
  const { fake, at } = await herPhone();
  await onAux();
  Object.assign(fake.state.drive!, { hostId: 'tomi', service: 'spotify', epoch: 1 });
  await seconds(5);
  expect(at.playing).toBe(false);
  expect(screen.getByText('Tomi is on aux')).toBeTruthy();
});

test('she takes over from him and carries on with the same song', async () => {
  const fake = standInServer({ service: 'apple', driving: true });
  fake.state.drive!.progressMs = 42000;
  const { at, current } = await herPhone(fake);
  await press(screen.getByLabelText('Join session'));
  await press(screen.getByText('Tomi is on aux'));
  await press(screen.getByText('Take over'));
  await seconds(3);
  expect(fake.state.calls).toContain('takeOver');
  expect(current()).toBe('Great Guy');
  expect(at.ms).toBe(42000);
});

test('without permission or a subscription she is told, and no session is left behind', async () => {
  const { fake } = await herPhone(undefined, pretendPlayer(false));
  await press(screen.getByText("I'm on aux"));
  await press(screen.getByText('Start'));
  expect(screen.getByText(/Apple Music subscription/)).toBeTruthy();
  expect(fake.state.drive).toBeNull();
});

test('a build without the player says to update', async () => {
  await startApp(standInServer({ service: 'apple' }));
  await press(screen.getByText("I'm on aux"));
  expect(screen.getByText('Update sosu in TestFlight to play on your phone.')).toBeTruthy();
});

test('a new Mix opens empty, and Car Mix is still there', async () => {
  const fake = standInServer();
  await startApp(fake);
  await press(screen.getByLabelText('Change Mix'));
  await choose('+ New Mix');
  await nameIt('Name your Mix', 'Chill', 'Create');
  await looked();
  expect(screen.getByTestId('mix-name').props.children).toBe('Chill');
  expect(screen.getByText('No songs yet')).toBeTruthy();
  await press(screen.getByLabelText('Change Mix'));
  await choose('Car Mix');
  await looked();
  expect(screen.getByText('Great Guy')).toBeTruthy();
});

test('a song can be added to another Mix', async () => {
  const fake = standInServer();
  await fake.createMix('Chill');
  await startApp(fake);
  await fireEvent(screen.getByText('Essence'), 'longPress');
  await choose('Add to another Mix');
  await choose('Chill');
  expect(screen.getByText('Added to Chill')).toBeTruthy();
  await looked();
  expect(fake.state.calls).toContain('addToMix s3 mix1');
});

const appState = (state: 'background' | 'active') =>
  act(async () => jest.mocked(AppState.addEventListener).mock.calls.forEach(([, listener]) => listener(state)));

test('ending while her phone is still loading leaves it silent', async () => {
  const pretend = pretendPlayer();
  let release = () => {};
  const real = pretend.player.start;
  pretend.player.start = jest.fn((songs, ms) => new Promise<string[]>((done) => (release = () => void real(songs, ms).then(done))));
  const { fake, at } = await herPhone(undefined, pretend);
  await onAux();
  fake.state.drive = null;
  await seconds(4);
  await act(async () => release());
  await seconds(1);
  expect(at.playing).toBe(false);
});

test('a song queued while her phone is in her pocket still reaches it', async () => {
  jest.spyOn(AppState, 'addEventListener');
  const { fake, at } = await herPhone();
  await onAux();
  await seconds(3); // the app's own checks after a tap are over
  await appState('background');
  await fake.queueAdd('mix', 's6');
  await seconds(5);
  expect(at.entries[at.index + 1].title).toBe('Calm Down');
});

test('a song from another Mix is played, not the first song of this one', async () => {
  const fake = standInServer({ service: 'apple' });
  const other = await fake.createMix('Chill');
  fake.state.added[other] = [{ id: 'c1', trackId: 'c1', isrc: null, title: 'Slow One', artist: 'X', seconds: 100, ownerId: 'her', image: null, byHand: false }];
  const { current } = await herPhone(fake);
  await onAux();
  fake.state.drive!.mixId = other;
  fake.state.commands.push({ action: 'play', trackId: 'c1', itemId: null });
  await seconds(2);
  expect(current()).toBe('Slow One');
});

test('a weak signal while starting is retried and the session stays', async () => {
  const fake = standInServer({ service: 'apple' });
  jest.spyOn(fake, 'songs').mockResolvedValueOnce([...fake.state.songs]).mockRejectedValueOnce(new ServerError('offline', 'x'));
  const { current } = await herPhone(fake);
  await onAux();
  await seconds(6);
  expect(fake.state.drive).not.toBeNull();
  expect(current()).toBe('Great Guy');
});

test('with no signal she can still pause her own music', async () => {
  const { fake, at } = await herPhone();
  await onAux();
  await seconds(2);
  jest.spyOn(fake, 'player').mockRejectedValue(new ServerError('offline', 'x'));
  await press(screen.getByLabelText('Pause'));
  expect(at.playing).toBe(false);
});

test('Queue in search goes to the Mix that is playing, not the one on screen', async () => {
  const fake = standInServer({ driving: true });
  await fake.createMix('Chill');
  await startApp(fake);
  await press(screen.getByLabelText('Change Mix'));
  await choose('Chill');
  await looked();
  await press(screen.getByLabelText('Add songs'));
  await fireEvent.changeText(screen.getByPlaceholderText('Song or artist'), 'essence');
  await fireEvent(screen.getByPlaceholderText('Song or artist'), 'submitEditing');
  await seconds(1);
  await press(screen.getByLabelText('Queue essence song'));
  expect(fake.state.calls).toContain('addSong queue found mix');
});

test('removing the song her phone is playing does not send the Mix back to its start', async () => {
  const { fake, at } = await herPhone();
  await onAux();
  at.index = 2; // she is on the third song
  await seconds(3);
  const [third, fourth] = [at.entries[2].trackId, at.entries[3].title];
  fake.state.songs = fake.state.songs.filter((song) => song.trackId !== third);
  await seconds(60); // long enough for her phone to read the Mix again
  expect(at.entries[at.index + 1].title).toBe(fourth);
});

test('a jump from the other phone moves the song she is on, and leaves it paused if it was', async () => {
  const { fake, at, current, player } = await herPhone();
  await onAux();
  fake.state.commands.push({ action: 'pause', trackId: null, itemId: null });
  await seconds(2);
  const title = current();
  fake.state.commands.push({ action: 'seek', trackId: at.entries[at.index].trackId, itemId: null, positionMs: 45000 });
  await seconds(2);
  expect(current()).toBe(title);
  expect(player.start).toHaveBeenLastCalledWith(expect.anything(), 45000);
  expect(at.playing).toBe(false);
});

const never = () => new Promise<never>(() => {});

test('with no signal her Next keeps working, tap after tap', async () => {
  const { fake, player } = await herPhone();
  await onAux();
  await seconds(2);
  jest.spyOn(fake, 'drive').mockRejectedValue(new ServerError('offline', 'x'));
  await press(screen.getByTestId('mini-title'));
  await press(screen.getByLabelText('Next'));
  await press(screen.getByLabelText('Next'));
  expect(player.next).toHaveBeenCalledTimes(2);
});

test('reopening sosu leaves paused music paused', async () => {
  const fake = standInServer({ service: 'apple', driving: true });
  Object.assign(fake.state.drive!, { hostId: 'her', service: 'apple', isPlaying: false });
  const { at } = await herPhone(fake);
  await seconds(4);
  expect(at.entries.length).toBeGreaterThan(0);
  expect(at.playing).toBe(false);
});

test('refusing Apple Music while taking over leaves his session on', async () => {
  const fake = standInServer({ service: 'apple', driving: true });
  await herPhone(fake, pretendPlayer(false));
  await press(screen.getByLabelText('Join session'));
  await press(screen.getByText('Tomi is on aux'));
  await press(screen.getByText('Take over'));
  await seconds(3);
  expect(fake.state.calls).not.toContain('takeOver');
  expect(fake.state.drive?.hostId).toBe('tomi');
});

test('one request that never answers does not make her phone deaf', async () => {
  const { fake, at } = await herPhone();
  await onAux();
  await seconds(2);
  jest.spyOn(fake, 'hostReport').mockImplementationOnce(never);
  await seconds(2);
  fake.state.commands.push({ action: 'pause', trackId: null, itemId: null });
  await seconds(15);
  expect(at.playing).toBe(false);
});

test('a big import arriving on the other phone is read until it stops growing', async () => {
  const fake = standInServer({ songs: [] });
  await startApp(fake);
  const all = await standInServer().songs('mix');
  const read = jest.spyOn(fake, 'songs').mockResolvedValue(all.slice(0, 1));
  await seconds(4);
  read.mockResolvedValue(all.slice(0, 2));
  await seconds(12); // the import is busy between batches
  read.mockResolvedValue(all);
  await seconds(8);
  expect(screen.getByText(all[all.length - 1].title)).toBeTruthy();
});

test('a refusal on reopening ends only the session she was hosting', async () => {
  const fake = standInServer({ service: 'apple', driving: true });
  Object.assign(fake.state.drive!, { hostId: 'her', service: 'apple' });
  const sessionId = fake.state.drive!.sessionId;
  const sent = jest.spyOn(fake, 'player');
  await herPhone(fake, pretendPlayer(false));
  await seconds(2);
  expect(sent).toHaveBeenCalledWith('mix', 'end', { session_id: sessionId });
});

// last on purpose: its unfinished press upsets whatever test runs after it
test('a tap that never answers gives up, so later taps are not stuck behind it', async () => {
  const fake = standInServer({ driving: true });
  await startApp(fake);
  jest.spyOn(fake, 'player').mockImplementationOnce(never);
  const stuck = fireEvent.press(screen.getByLabelText('Pause')); // not awaited: it only ends when the app gives up
  await wait(41000);
  expect(screen.getByText("Couldn't reach sosu. Try again.")).toBeTruthy();
  await stuck;
});
