// Play or a song tapped while Spotify is closed: sosu opens it, and the music starts when you come back.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, screen } from '@testing-library/react-native';
import { AppState, Linking } from 'react-native';
import { ServerError } from '../server';
import { standInServer } from '../standIn';
import { last, miniTitle, openApp, openPlayer, press, server, startApp, wait } from '../test-utils/helpers';

let appState: ((state: string) => void)[] = [];
beforeEach(() => {
  appState = [];
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, listener: (state: string) => void) => {
    appState.push(listener);
    return { remove: () => {} };
  }) as never);
  jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined as never);
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

const goTo = async (state: string) => {
  await act(async () => appState.forEach((listener) => listener(state)));
  await wait(100);
};
const comeBack = async () => {
  await goTo('background');
  await goTo('active');
};
const NO_DEVICE = 'No device to play on.';
const GIVES_UP = 'Press play in Spotify, then come back.';
const after3s = (error: ServerError) => () => new Promise<ServerError>((done) => setTimeout(() => done(error), 3000));
const noDevice = () => new ServerError('no_device', NO_DEVICE);

type Answer = ServerError | (() => Promise<ServerError>);
type Sent = Parameters<typeof server.player>;
// the music stopped at 0:30 because Spotify was closed. What play, or a tapped song, is answered with, in order; after that it works
async function spotifyCloses(...answers: Answer[]) {
  Object.assign(server.state.drive!, { isPlaying: false, progressMs: 30000, lookedAt: 'closed' });
  await wait(4000);
  jest.mocked(Linking.openURL).mockClear();
  const real = server.player.bind(server);
  const player = jest.spyOn(server, 'player').mockImplementation(async (mixId, action, what) => {
    const answer = action === 'resume' || action === 'play' ? answers.shift() : undefined;
    const error = typeof answer === 'function' ? await answer() : answer;
    if (error) throw error;
    return real(mixId, action, what);
  });
  return {
    sent: () => player.mock.calls.map(([, action, what]: Sent) => (what && 'song_id' in what ? `${action} ${what.song_id}` : action)),
    last: () => player.mock.calls.at(-1)![2],
  };
}
async function pressPlay(...answers: Answer[]) {
  const { sent } = await spotifyCloses(...answers);
  await press(screen.getByLabelText('Play'));
  const resumes = () => sent().filter((action) => action === 'resume').length;
  expect(resumes()).toBe(1);
  return resumes;
}

test('Spotify is opened, and the music starts when you come back, without a second tap', async () => {
  await openApp();
  const resumes = await pressPlay(noDevice());
  expect(Linking.openURL).toHaveBeenCalledWith('spotify:');
  await goTo('inactive'); // Control Center is not leaving the app
  await goTo('active');
  expect(resumes()).toBe(1);
  await comeBack();
  await wait(3000);
  expect(resumes()).toBe(2);
  expect(server.state.drive!.isPlaying).toBe(true);
  expect(screen.getByLabelText('Pause')).toBeTruthy();
});

test('the server looking at Spotify while you were away changes nothing: the music still starts', async () => {
  await openApp();
  const resumes = await pressPlay(noDevice());
  await goTo('background');
  server.state.drive!.lookedAt = 'looked again'; // still not playing, still at 0:30
  await goTo('active');
  await wait(3000);
  expect(resumes()).toBe(2);
  expect(server.state.drive!.isPlaying).toBe(true);
});

test('Spotify can take a moment to show up, so it is tried again', async () => {
  await openApp();
  const resumes = await pressPlay(noDevice(), noDevice());
  await comeBack();
  await wait(6000);
  expect(resumes()).toBe(3);
  expect(server.state.drive!.isPlaying).toBe(true);
});

test('still no Spotify after coming back: three tries, then it says so and stops', async () => {
  await openApp();
  const resumes = await pressPlay(...Array.from({ length: 20 }, noDevice));
  await goTo('background');
  await wait(5000);
  await goTo('active');
  let said = false; // it leaves by itself, so look as the tries go by
  for (let i = 0; i < 20; i++) {
    await wait(500);
    said ||= !!screen.queryByText(GIVES_UP);
  }
  expect(resumes()).toBe(4); // the tap, then three tries
  expect(said).toBe(true);
  await comeBack();
  await wait(6000);
  expect(resumes()).toBe(4);
});

// the limit is 2 minutes from the tap
test('coming back just inside 2 minutes still starts it', async () => {
  await openApp();
  const resumes = await pressPlay(noDevice());
  await goTo('background');
  await wait(117000);
  await goTo('active');
  await wait(3000);
  expect(resumes()).toBe(2);
});

test('coming back just after 2 minutes starts nothing', async () => {
  await openApp();
  const resumes = await pressPlay(noDevice());
  await goTo('background');
  await wait(120000);
  await goTo('active');
  await wait(10000);
  expect(resumes()).toBe(1);
});

test('leaving again during the tries and coming back much later starts nothing', async () => {
  await openApp();
  const resumes = await pressPlay(...Array.from({ length: 20 }, noDevice));
  await comeBack();
  expect(resumes()).toBe(2);
  jest.setSystemTime(Date.now() + 3600000); // the phone froze sosu between two tries
  await wait(10000);
  expect(resumes()).toBe(2);
});

test('no signal for a moment on coming back does not lose it', async () => {
  await openApp();
  const resumes = await pressPlay(noDevice());
  await goTo('background');
  const drive = jest.spyOn(server, 'drive').mockRejectedValue(new ServerError('offline', 'No answer.'));
  await goTo('active');
  expect(resumes()).toBe(1); // it could not look, so it does not ask
  drive.mockRestore();
  await wait(5000);
  expect(resumes()).toBe(2);
});

test('coming back much later starts nothing, then or the time after', async () => {
  await openApp();
  const resumes = await pressPlay(noDevice());
  await goTo('background');
  await wait(180000);
  await goTo('active');
  await wait(6000);
  await comeBack();
  await wait(6000);
  expect(resumes()).toBe(1);
});

// no answer may still mean it played, so it is never asked for twice
for (const code of ['offline', 'spotify_unreachable']) {
  test(`a play whose reply was lost (${code}) is not sent again`, async () => {
    await openApp();
    const resumes = await pressPlay(noDevice(), new ServerError(code, 'No answer.'));
    await comeBack();
    await wait(10000);
    expect(resumes()).toBe(2); // the tap, and the one try that was lost
    await comeBack();
    await wait(6000);
    expect(resumes()).toBe(2);
  });
}

test('a lost reply to the tap itself opens nothing, and coming back sends nothing', async () => {
  await openApp();
  const resumes = await pressPlay(new ServerError('offline', 'No answer.'));
  expect(Linking.openURL).not.toHaveBeenCalled();
  await comeBack();
  await wait(6000);
  expect(resumes()).toBe(1);
});

test('pausing while it is still trying stops the tries', async () => {
  await openApp();
  const resumes = await pressPlay(...Array.from({ length: 20 }, noDevice));
  await comeBack();
  expect(resumes()).toBe(2);
  await press(screen.getByLabelText('Pause'));
  await wait(10000);
  expect(resumes()).toBe(2);
  expect(server.state.calls.filter((call) => call !== 'tick').at(-1)).toBe('pause');
});

// each happens while you are in Spotify, so sosu only hears of it when you come back
const away: [string, () => void][] = [
  ['music played and was paused again', () => Object.assign(server.state.drive!, { isPlaying: false, progressMs: 52000, lookedAt: 'paused' })],
  ['the session ended', () => void (server.state.drive = null)],
  ['the session moved to the other phone', () => Object.assign(server.state.drive!, { hostId: 'her', service: 'apple', epoch: 1 })],
  ['the session ended and she started another', () => Object.assign(server.state.drive!, { sessionId: 'newer', startedBy: 'her', hostId: 'her', service: 'apple' })],
];
for (const [what, happens] of away) {
  test(`${what} while you were away: coming back starts nothing`, async () => {
    await openApp();
    const resumes = await pressPlay(noDevice());
    await goTo('background');
    happens();
    await goTo('active');
    await wait(10000);
    expect(resumes()).toBe(1);
  });
}

test('the session ending between two tries stops them', async () => {
  await openApp();
  const resumes = await pressPlay(...Array.from({ length: 20 }, noDevice));
  await comeBack();
  expect(resumes()).toBe(2);
  server.state.drive = null;
  await wait(10000);
  expect(resumes()).toBe(2);
});

test('ending the session yourself before you leave: coming back starts nothing', async () => {
  await openApp();
  const resumes = await pressPlay(noDevice());
  await press(screen.getByText("You're on aux"));
  await press(screen.getByText('End session'));
  await comeBack();
  await wait(6000);
  expect(resumes()).toBe(1);
});

test('opening Spotify says nothing, and the button waits at play', async () => {
  await openApp();
  await pressPlay(noDevice());
  expect(screen.queryByText(NO_DEVICE)).toBeNull();
  expect(screen.getByLabelText('Play')).toBeTruthy();
});

test('Spotify that cannot be opened: the message shows as today, and nothing is tried later', async () => {
  await openApp();
  jest.mocked(Linking.openURL).mockRejectedValue(new Error('not installed'));
  const resumes = await pressPlay(noDevice());
  expect(screen.getByText(NO_DEVICE)).toBeTruthy();
  await comeBack();
  await wait(6000);
  expect(resumes()).toBe(1);
});

test('only the try after coming back tells the server it is one', async () => {
  await openApp();
  const { sent, last: what } = await spotifyCloses(noDevice());
  await press(screen.getByLabelText('Play'));
  expect([sent(), what()]).toEqual([['resume'], undefined]);
  await comeBack();
  await wait(1000);
  expect([sent(), what()]).toEqual([['resume', 'resume'], { woken: true }]);
});

// ---- a song tapped in the Mix while Spotify is closed ----
// Calm Down is s6, Peru is s7

test('the tapped song plays when you come back, without a second tap, and the screen shows it', async () => {
  await openApp();
  const { sent } = await spotifyCloses(noDevice());
  await press(screen.getByText('Calm Down'));
  expect(Linking.openURL).toHaveBeenCalledWith('spotify:');
  expect(screen.queryByText(NO_DEVICE)).toBeNull();
  expect(sent()).toEqual(['play s6']);
  await comeBack();
  await wait(3000);
  expect(sent()).toEqual(['play s6', 'play s6']);
  expect(server.state.drive!.trackId).toBe('t6');
  expect(miniTitle()).toBe('Calm Down');
  expect(screen.getByLabelText('Pause')).toBeTruthy();
});

test('the newest tap wins: only the second song plays', async () => {
  await openApp();
  const { sent } = await spotifyCloses(noDevice(), noDevice());
  await press(screen.getByText('Calm Down'));
  await press(screen.getByText('Peru'));
  await comeBack();
  await wait(3000);
  expect(sent()).toEqual(['play s6', 'play s7', 'play s7']);
  expect(miniTitle()).toBe('Peru');
});

test('the newest tap wins, even when the first is answered late', async () => {
  await openApp();
  const { sent } = await spotifyCloses(after3s(noDevice()), noDevice());
  await press(screen.getByText('Calm Down'));
  await press(screen.getByText('Peru'));
  await wait(4000);
  expect(Linking.openURL).toHaveBeenCalledTimes(1); // for the second song
  await comeBack();
  await wait(3000);
  expect(sent()).toEqual(['play s6', 'play s7', 'play s7']);
  expect(miniTitle()).toBe('Peru');
});

test('a song tapped after play wins over play', async () => {
  await openApp();
  const { sent } = await spotifyCloses(noDevice(), noDevice());
  await press(screen.getByLabelText('Play'));
  await press(screen.getByText('Peru'));
  await comeBack();
  await wait(3000);
  expect(sent()).toEqual(['resume', 'play s7', 'play s7']);
});

test('a song tapped while it is still trying wins over the one being tried', async () => {
  await openApp();
  const { sent } = await spotifyCloses(noDevice(), noDevice());
  await press(screen.getByText('Calm Down'));
  await comeBack();
  expect(sent()).toEqual(['play s6', 'play s6']);
  await press(screen.getByText('Peru'));
  await wait(6000);
  expect(sent()).toEqual(['play s6', 'play s6', 'play s7']);
  expect(miniTitle()).toBe('Peru');
});

for (const [what, happens] of away) {
  test(`a tapped song, and ${what} while you were away: coming back starts nothing`, async () => {
    await openApp();
    const { sent } = await spotifyCloses(noDevice());
    await press(screen.getByText('Calm Down'));
    await goTo('background');
    happens();
    await goTo('active');
    await wait(10000);
    expect(sent()).toEqual(['play s6']);
  });
}

test('a tapped song, and you come back after the limit: nothing starts', async () => {
  await openApp();
  const { sent } = await spotifyCloses(noDevice());
  await press(screen.getByText('Calm Down'));
  await goTo('background');
  await wait(120000);
  await goTo('active');
  await wait(10000);
  expect(sent()).toEqual(['play s6']);
});

for (const code of ['offline', 'spotify_unreachable']) {
  test(`a tapped song whose reply was lost (${code}) is not sent again`, async () => {
    await openApp();
    const { sent } = await spotifyCloses(noDevice(), new ServerError(code, 'No answer.'));
    await press(screen.getByText('Calm Down'));
    await comeBack();
    await wait(10000);
    await comeBack();
    await wait(6000);
    expect(sent()).toEqual(['play s6', 'play s6']);
  });
}

// Next and Previous stay as they were: Spotify is opened, and that is all
for (const action of ['next', 'previous'] as const) {
  test(`${action} with Spotify closed is not remembered`, async () => {
    await openApp();
    const player = jest.spyOn(server, 'player').mockRejectedValue(noDevice());
    await openPlayer();
    await press(last(screen.getAllByLabelText(action === 'next' ? 'Next' : 'Previous')));
    expect(Linking.openURL).toHaveBeenCalledWith('spotify:');
    expect(screen.getByText(NO_DEVICE)).toBeTruthy();
    await comeBack();
    await wait(6000);
    expect(player).toHaveBeenCalledTimes(1);
  });
}

test('her phone pressing play does not open Spotify, says what it says today, and tries nothing later', async () => {
  await AsyncStorage.clear(); // or "joined" carries over from the test before
  await startApp(standInServer({ service: 'apple', driving: true }));
  await press(screen.getByLabelText('Join session'));
  const resumes = await pressPlay(noDevice());
  expect(screen.getByText(NO_DEVICE)).toBeTruthy();
  expect(Linking.openURL).not.toHaveBeenCalled();
  await comeBack();
  await wait(6000);
  expect(resumes()).toBe(1);
});
