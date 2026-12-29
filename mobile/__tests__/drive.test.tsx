import AsyncStorage from '@react-native-async-storage/async-storage';
// The aux button and the player, against a server that only changes when Spotify is looked at.
import { act, fireEvent, screen } from '@testing-library/react-native';
import { AppState, Linking } from 'react-native';
import { getByGestureTestId } from 'react-native-gesture-handler/jest-utils';
import { ServerError } from '../server';
import { standInServer } from '../standIn';
import { choose, looked, miniTitle, openApp, openAppFresh, openPlayer, openQueue, playerTitle, press, server, startApp, swipe, wait } from '../test-utils/helpers';

let appState: ((state: string) => void)[] = [];
beforeEach(() => {
  appState = [];
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, listener: (state: string) => void) => {
    appState.push(listener);
    return { remove: () => {} };
  }) as never);
  jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined as never);
});
afterEach(() => jest.useRealTimers());

const goTo = async (state: string) => {
  await act(async () => appState.forEach((listener) => listener(state)));
  await wait(100);
};
const called = (name: string) => server.state.calls.filter((c) => c.split(' ')[0] === name);
const noDevice = () => new ServerError('no_device', 'No device to play on.');
const open = async (fake: ReturnType<typeof standInServer>) => {
  jest.useFakeTimers();
  global.fetch = jest.fn(async () => ({ json: async () => ({ results: [] }) })) as unknown as typeof fetch;
  await startApp(fake);
};

beforeEach(() => AsyncStorage.clear()); // or one test's "joined" carries into the next
test('tapping it puts you on aux, and ending asks first', async () => {
  await openAppFresh();
  await press(screen.getByText("I'm on aux"));
  await press(screen.getByText('Start'));
  await looked();
  expect(miniTitle()).toBe('Great Guy');
  await press(screen.getByText("You're on aux"));
  await press(screen.getByText('Keep going'));
  expect(called('end')).toHaveLength(0);
  await press(screen.getByText("You're on aux"));
  await press(screen.getByText('End session'));
  expect(screen.getByText("I'm on aux")).toBeTruthy();
  expect(screen.queryByTestId('mini-title')).toBeNull();
});

test('opening the app starts nothing', async () => {
  await openAppFresh();
  await wait(60000);
  expect(screen.queryByTestId('mini-title')).toBeNull();
  expect(server.state.calls).toEqual([]);
});

test('tapping a song with nobody on aux asks first, then starts and plays that song', async () => {
  await openAppFresh();
  await press(screen.getByText('Calm Down'));
  expect(server.state.calls).toEqual([]);
  await press(screen.getByText('Start'));
  await looked();
  expect(server.state.calls.filter((call) => call !== 'tick')).toEqual(['onAux s6']); // the server started it, so it is not asked for twice
  expect(miniTitle()).toBe('Calm Down');
});

test('a build that cannot play Apple Music never starts a session from her phone', async () => {
  await open(standInServer({ service: 'apple' }));
  await press(screen.getByText("I'm on aux"));
  await press(screen.getByLabelText('Play Car Mix'));
  expect(screen.getByText('Update sosu in TestFlight to play on your phone.')).toBeTruthy();
  expect(server.state.calls).toEqual([]);
});

test('closed Spotify is opened, and the drive starts when you come back', async () => {
  await openAppFresh();
  const real = server.onAux.bind(server);
  const onAux = jest.spyOn(server, 'onAux').mockRejectedValueOnce(noDevice()).mockImplementation(real);
  await press(screen.getByText("I'm on aux"));
  await press(screen.getByText('Start'));
  expect(Linking.openURL).toHaveBeenCalledWith('spotify:');
  await goTo('inactive'); // Control Center is not leaving the app
  await goTo('active');
  expect(onAux).toHaveBeenCalledTimes(1);
  await goTo('background');
  await goTo('active');
  await looked();
  expect(screen.getByText("You're on aux")).toBeTruthy();
});

test('still no device after coming back gives up and says what to do', async () => {
  await openAppFresh();
  const onAux = jest.spyOn(server, 'onAux').mockRejectedValue(noDevice());
  await press(screen.getByText("I'm on aux"));
  await press(screen.getByText('Start'));
  await goTo('background');
  await goTo('active');
  let said = false; // it leaves by itself, so look as the tries go by
  for (let i = 0; i < 20; i++) {
    await wait(500);
    said ||= !!screen.queryByText("Press play in Spotify, then come back and tap I'm on aux.");
  }
  expect(onAux).toHaveBeenCalledTimes(4); // the tap, then three tries
  expect(said).toBe(true);
  expect(screen.getByText("I'm on aux")).toBeTruthy();
});

test('coming back much later starts nothing', async () => {
  await openAppFresh();
  const onAux = jest.spyOn(server, 'onAux').mockRejectedValue(noDevice());
  await press(screen.getByText("I'm on aux"));
  await press(screen.getByText('Start'));
  await goTo('background');
  await wait(180000);
  await goTo('active');
  expect(onAux).toHaveBeenCalledTimes(1);
});

test('it says Starting until the server answers, and a second tap does nothing', async () => {
  await openAppFresh();
  const onAux = jest.spyOn(server, 'onAux').mockImplementation(() => new Promise<void>(() => {}));
  await press(screen.getByText("I'm on aux"));
  await press(screen.getByText('Start'));
  await press(screen.getByText('Starting…'));
  expect(onAux).toHaveBeenCalledTimes(1);
});

test('one failed check does not end the drive', async () => {
  await openApp();
  const drive = jest.spyOn(server, 'drive').mockRejectedValue(new ServerError('offline', 'x'));
  await wait(7000);
  expect(screen.getByText("You're on aux")).toBeTruthy();
  expect(screen.getByText('Reconnecting…')).toBeTruthy();
  drive.mockRestore();
  await wait(4000);
  expect(screen.queryByText('Reconnecting…')).toBeNull();
});

test('a drive ended on the other phone clears the player', async () => {
  await openApp();
  server.state.drive = null;
  await wait(4000);
  expect(screen.queryByTestId('mini-title')).toBeNull();
  expect(screen.getByText("I'm on aux")).toBeTruthy();
});

test('a check that never answers does not stop the next one', async () => {
  await openApp();
  jest.spyOn(server, 'drive').mockImplementationOnce(() => new Promise(() => {}));
  server.state.drive!.trackId = 't6';
  await wait(20000);
  expect(miniTitle()).toBe('Calm Down');
});

test('checks stop while the app is away', async () => {
  await openApp();
  const drive = jest.spyOn(server, 'drive');
  await goTo('background');
  drive.mockClear();
  await wait(30000);
  expect(drive).not.toHaveBeenCalled();
});

test('pause stays paused before Spotify has been looked at, and is sent once', async () => {
  await openApp();
  await press(screen.getByLabelText('Pause'));
  expect(screen.getByLabelText('Play')).toBeTruthy();
  await looked();
  expect(screen.getByLabelText('Play')).toBeTruthy();
  expect(called('pause')).toHaveLength(1);
});

test('a check that started before your tap is ignored', async () => {
  await openApp();
  let release = () => {};
  const old = { ...server.state.drive!, trackId: 't9' };
  jest.spyOn(server, 'drive').mockImplementationOnce(() => new Promise((resolve) => (release = () => resolve(old))));
  await wait(3100);
  await press(screen.getByLabelText('Pause'));
  await act(async () => release());
  expect(miniTitle()).toBe('Great Guy');
});

test('a pause Spotify never confirms gives way to what Spotify says', async () => {
  await openApp();
  jest.spyOn(server, 'tick').mockResolvedValue();
  await press(screen.getByLabelText('Pause'));
  await wait(16000);
  expect(screen.getByLabelText('Pause')).toBeTruthy();
});

test('two quick taps on next skip once', async () => {
  await openApp();
  await openPlayer();
  await fireEvent.press(screen.getByLabelText('Next'));
  await wait(100);
  await fireEvent.press(screen.getByLabelText('Next'));
  await looked();
  expect(called('next')).toHaveLength(1);
  expect(playerTitle()).toBe('Dance For You');
});

test('the end of a song never presses next', async () => {
  await openApp();
  await wait(260000);
  expect(called('next')).toHaveLength(0);
  expect(miniTitle()).toBe('Great Guy');
});

test('a queued song from search keeps its title while it plays', async () => {
  await openApp();
  server.state.queue.push({ id: 'q9', trackId: 'zz', isrc: null, title: 'New One', artist: 'X', seconds: 100, ownerId: 'her', queuedBy: 'her', status: 'played' });
  server.state.drive!.trackId = 'zz';
  await wait(4000);
  expect(miniTitle()).toBe('New One');
});

test('a song started in Spotify is not given the old title', async () => {
  await openApp();
  server.state.drive!.trackId = 'elsewhere';
  await wait(4000);
  expect(miniTitle()).toBe('Playing from Spotify');
});

test('ending when Spotify will not pause says so', async () => {
  await openApp();
  jest.spyOn(server, 'player').mockResolvedValue({ paused: false });
  await press(screen.getByText("You're on aux"));
  await press(screen.getByText('End session'));
  expect(screen.getByText('Session ended, but Spotify may still be playing')).toBeTruthy();
});

test('a refused control says why', async () => {
  await openApp();
  jest.spyOn(server, 'player').mockRejectedValue(new ServerError('reconnect_spotify', 'Spotify signed you out. Connect it again.'));
  await press(screen.getByLabelText('Pause'));
  expect(screen.getByText('Spotify signed you out. Connect it again.')).toBeTruthy();
  expect(screen.getByLabelText('Pause')).toBeTruthy();
});

test('the song Spotify already has cannot be moved or removed', async () => {
  await openApp();
  server.state.queue[0].status = 'sent';
  await wait(4000);
  await openQueue();
  expect(screen.getAllByLabelText('Drag to reorder')).toHaveLength(3);
  expect(screen.getAllByLabelText('Remove')).toHaveLength(3);
  expect(screen.getAllByLabelText(/'s song$/)).toHaveLength(4); // the held one is still listed
});

test('a song that may not have queued says so and can be removed', async () => {
  await openApp();
  server.state.queue[0].status = 'unconfirmed';
  await wait(4000);
  await openQueue();
  expect(screen.getByText('may not have queued')).toBeTruthy();
  expect(screen.getAllByLabelText('Remove')).toHaveLength(4);
});

test('adding from the hold menu queues once and hands it to Spotify at once', async () => {
  await openApp();
  await fireEvent(screen.getAllByText('Calm Down')[0], 'longPress');
  await choose('Add to queue');
  await wait(100);
  expect(server.state.calls).toEqual(['queueAdd s6', 'tick']);
});

test('removing the last queued song leaves the playing one in the middle', async () => {
  await openApp();
  await openQueue();
  while (screen.queryAllByLabelText('Remove').length) await press(screen.getAllByLabelText('Remove')[0]);
  expect(called('queueRemove')).toHaveLength(4);
  await swipe('queue-swipe', 300);
  expect(screen.getByText('Queue is empty')).toBeTruthy();
});

test('the device the music is on is named, so the laptop at home is not mistaken for the car', async () => {
  await openApp();
  server.state.drive!.device = 'Home PC';
  await wait(4000);
  expect(screen.getByText('Playing on Home PC')).toBeTruthy();
});

test('one control goes at a time, and only your newest tap waits behind it', async () => {
  await openApp();
  let release = () => {};
  const real = server.player.bind(server);
  const player = jest.spyOn(server, 'player').mockImplementationOnce((...args) => new Promise((resolve) => (release = () => resolve(real(...args))))).mockImplementation(real);
  await press(screen.getByText('Calm Down'));
  await press(screen.getByText('Peru'));
  await press(screen.getByText('Soweto'));
  expect(player).toHaveBeenCalledTimes(1);
  await act(async () => release());
  await looked();
  expect(player.mock.calls.map((c) => c[2])).toEqual([{ song_id: 's6' }, { song_id: 's8' }]);
  expect(miniTitle()).toBe('Soweto');
});

test('an older tap that fails does not undo the newer one', async () => {
  await openApp();
  let fail = () => {};
  const real = server.player.bind(server);
  jest.spyOn(server, 'player').mockImplementationOnce(() => new Promise((_, reject) => (fail = () => reject(new ServerError('offline', 'x'))))).mockImplementation(real);
  jest.spyOn(server, 'tick').mockResolvedValue();
  await press(screen.getByText('Calm Down'));
  await press(screen.getByText('Peru'));
  await act(async () => fail());
  await wait(100);
  expect(miniTitle()).toBe('Peru');
});

test('a song list that never answers does not hide the drive', async () => {
  const fake = standInServer({ driving: true });
  jest.spyOn(fake, 'songs').mockImplementation(() => new Promise(() => {}));
  await open(fake);
  expect(screen.getByText("You're on aux")).toBeTruthy();
  fake.state.drive = null;
  await wait(4000);
  expect(screen.getByText("I'm on aux")).toBeTruthy();
});

test('a song that reaches Spotify while you hold it lets go, and nothing is moved', async () => {
  await openApp();
  await openQueue();
  const grip = getByGestureTestId(`drag-${server.state.queue[0].id}`);
  await act(async () => (grip as any).config.onBegin({ absoluteY: 400 })); // finger down and still there (fireGestureHandler always lifts it)
  expect(screen.getByTestId('queue-scroll').props.scrollEnabled).toBe(false);
  server.state.queue[0].status = 'sent';
  await wait(4000);
  expect(screen.getByTestId('queue-scroll').props.scrollEnabled).toBe(true);
  expect(called('queueMove')).toHaveLength(0);
});

test('previous goes back to the song before', async () => {
  await openApp();
  await press(screen.getByText('Calm Down'));
  await looked();
  await openPlayer();
  await press(screen.getByLabelText('Previous'));
  await looked();
  expect(screen.getByTestId('player-title').props.children).toBe('Great Guy');
});

test('shuffle during a drive is sent, and shows what the server says', async () => {
  await openApp();
  await press(screen.getByLabelText('Turn shuffle on'));
  expect(server.state.calls).toContain('shuffle true');
  expect(screen.getByTestId('shuffle-lit')).toBeTruthy();
  server.state.drive!.shuffle = false; // turned off in Spotify
  await wait(4000);
  expect(screen.queryByTestId('shuffle-lit')).toBeNull();
});

test('shuffle chosen before a session starts it shuffled', async () => {
  const fake = standInServer();
  await open(fake);
  await press(screen.getByLabelText('Turn shuffle on'));
  expect(screen.getByTestId('shuffle-lit')).toBeTruthy();
  await press(screen.getByText("I'm on aux"));
  await press(screen.getByText('Start'));
  await looked();
  expect(fake.state.drive!.shuffle).toBe(true);
});


test('two quick shuffle taps end where the second one left it, even on a slow first send', async () => {
  await openApp();
  const real = server.player.bind(server);
  let slow = true;
  server.player = async (...args) => {
    if (slow) {
      slow = false;
      await new Promise((done) => setTimeout(done, 3000));
    }
    return real(...args);
  };
  await fireEvent.press(screen.getByLabelText('Turn shuffle on'));
  await wait(100);
  await fireEvent.press(screen.getByLabelText('Turn shuffle off'));
  await wait(100);
  expect(screen.queryByTestId('shuffle-lit')).toBeNull();
  await wait(8000);
  expect(server.state.drive!.shuffle).toBe(false);
  expect(screen.queryByTestId('shuffle-lit')).toBeNull();
});

test('a control with no device opens Spotify on his phone', async () => {
  await openApp();
  jest.mocked(Linking.openURL).mockClear();
  jest.spyOn(server, 'player').mockRejectedValue(noDevice());
  await press(screen.getAllByLabelText('Pause').at(-1)!);
  expect(Linking.openURL).toHaveBeenCalledWith('spotify:');
  expect(screen.getByText('No device to play on.')).toBeTruthy();
});

test('a control with no device only says so on her phone', async () => {
  await open(standInServer({ service: 'apple', driving: true }));
  await press(screen.getByLabelText('Join session'));
  jest.mocked(Linking.openURL).mockClear();
  jest.spyOn(server, 'player').mockRejectedValue(noDevice());
  await press(screen.getAllByLabelText('Pause').at(-1)!);
  expect(screen.getByText('No device to play on.')).toBeTruthy();
  expect(Linking.openURL).not.toHaveBeenCalled();
});

test('a server that did not start the tapped song is asked to play it', async () => {
  await openAppFresh();
  const real = server.onAux.bind(server);
  server.onAux = async (mixId, shuffle, takeOver) => void (await real(mixId, shuffle, takeOver));
  await press(screen.getByText('Calm Down'));
  await press(screen.getByText('Start'));
  await looked();
  expect(server.state.calls.slice(0, 2)).toEqual(['onAux', 'play s6']);
  expect(miniTitle()).toBe('Calm Down');
});

test('a warning from a control is shown once and a tap clears it', async () => {
  await openApp();
  jest.spyOn(server, 'player').mockResolvedValue({ warning: 'Her phone is asleep.' });
  await press(screen.getByLabelText('Pause'));
  await press(screen.getByLabelText('Play'));
  await press(screen.getByText('Her phone is asleep.'));
  expect(screen.queryByText('Her phone is asleep.')).toBeNull();
});
