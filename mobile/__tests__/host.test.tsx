// Her phone on aux (with a pretend Apple Music player), taking over, and more than one Mix.
import { fireEvent, screen } from '@testing-library/react-native';
import { ActionSheetIOS, Alert } from 'react-native';
import type { ApplePlayer, Wanted } from '../modules/apple-player';
import { standInServer } from '../standIn';
import { looked, miniTitle, press, startApp, wait } from '../test-utils/helpers';

beforeEach(() => jest.spyOn(Alert, 'alert').mockImplementation(() => {}));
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

const sheet = (...picks: string[]) =>
  jest.spyOn(ActionSheetIOS, 'showActionSheetWithOptions').mockImplementation((options, chosen) => chosen(options.options.indexOf(picks.shift()!)));

// one second at a time, so the screen redraws in between, as it does on a phone
async function seconds(n: number) {
  for (let i = 0; i < n; i++) await wait(1000);
}

async function herPhone(fake = standInServer({ service: 'apple' }), pretend = pretendPlayer()) {
  await startApp(fake, pretend.player);
  return { fake, ...pretend };
}
async function onAux() {
  await press(screen.getByText("I'm on aux"));
  await seconds(3);
}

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

test('a song queued during her session plays next', async () => {
  const { fake, at } = await herPhone();
  await onAux();
  await fake.queueAdd('mix', 's6');
  await seconds(5);
  expect(at.entries[at.index + 1].title).toBe('Calm Down');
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
  await press(screen.getByText('Tomi is on aux'));
  await press(screen.getByText('Take over'));
  await seconds(3);
  expect(fake.state.calls).toContain('takeOver');
  expect(current()).toBe('Great Guy');
  expect(at.ms).toBe(42000);
});

test('without permission or a subscription she is told, and no session is left behind', async () => {
  const { fake } = await herPhone(undefined, pretendPlayer(false));
  await onAux();
  expect(Alert.alert).toHaveBeenCalledWith(expect.stringContaining('Apple Music subscription'));
  expect(fake.state.drive).toBeNull();
});

test('a build without the player says to update', async () => {
  await startApp(standInServer({ service: 'apple' }));
  await press(screen.getByText("I'm on aux"));
  expect(Alert.alert).toHaveBeenCalledWith('Update sosu in TestFlight to play on your phone.');
});

test('a new Mix opens empty, and Car Mix is still there', async () => {
  const fake = standInServer();
  await startApp(fake);
  sheet('New Mix…', 'Car Mix');
  jest.spyOn(Alert, 'prompt').mockImplementation((_title, _message, done) => (done as (name: string) => void)('Chill'));
  await press(screen.getByLabelText('Change Mix'));
  await looked();
  expect(screen.getByTestId('mix-name').props.children).toBe('Chill');
  expect(screen.getByText('No songs yet')).toBeTruthy();
  await press(screen.getByLabelText('Change Mix'));
  await looked();
  expect(screen.getByText('Great Guy')).toBeTruthy();
});

test('a song can be added to another Mix', async () => {
  const fake = standInServer();
  await fake.createMix('Chill');
  await startApp(fake);
  sheet('Add to another Mix', 'Chill');
  await fireEvent(screen.getByText('Essence'), 'longPress');
  await looked();
  expect(fake.state.calls).toContain('addToMix s3 mix1');
  expect(Alert.alert).toHaveBeenCalledWith('Added to Chill');
});
