// Asking the server to look at Spotify straight away: when the bar fills up, and when you come back to sosu.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, screen } from '@testing-library/react-native';
import { AccessibilityInfo, AppState, Linking } from 'react-native';
import { State } from 'react-native-gesture-handler';
import { fireGestureHandler, getByGestureTestId } from 'react-native-gesture-handler/jest-utils';
import { type Drive, ServerError } from '../server';
import { standInServer } from '../standIn';
import { miniTitle, openApp, openAppFresh, press, server, startApp } from '../test-utils/helpers';
import { moves, pass } from '../test-utils/moves';

jest.mock('react-native-reanimated', () => jest.requireActual('../test-utils/moves').reanimated);

let appState: ((state: string) => void)[] = [];
beforeEach(async () => {
  await AsyncStorage.clear();
  appState = [];
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, listener: (state: string) => void) => {
    appState.push(listener);
    return { remove: () => (appState = appState.filter((one) => one !== listener)) };
  }) as never);
  jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined as never);
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
  moves.watch();
});
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

const goTo = (state: string) => act(async () => appState.forEach((listener) => listener(state)));
const checks = () => server.state.calls.filter((call) => call === 'tick').length;
const MOST = 7; // as many quick checks as a skip gets

let looks = 0;
const change = (what: Partial<Drive>) => Object.assign(server.state.drive!, what, { lookedAt: `look ${++looks}` });
// Spotify has moved on, and nobody knows until the server looks
const spotifyMovesTo = (trackId: string) => server.state.looks.push(() => change({ trackId, progressMs: 0 }));

// every check takes this long to answer. Says how many were ever waiting at once
function slowChecks(ms: number) {
  const real = server.tick.bind(server);
  const count = { now: 0, most: 0 };
  server.tick = async () => {
    count.most = Math.max(count.most, ++count.now);
    await real();
    await new Promise((done) => setTimeout(done, ms));
    count.now--;
  };
  return count;
}

// a 200 second song with 10 seconds to go, then up to just before its end
async function openNearTheEnd(what: Partial<Drive> = {}, startedBy = 'tomi') {
  const fake = standInServer({ driving: true, startedBy });
  Object.assign(fake.state.drive!, { progressMs: 190000, lookedAt: 'opened' }, what);
  const from = { at: 0 };
  const drive = fake.drive;
  fake.drive = async (mixId) => {
    from.at ||= Date.now(); // the bar counts from the first answer
    return drive(mixId);
  };
  await startApp(fake);
  if (startedBy === 'her') await press(screen.getByLabelText('Join session'));
  await pass(from.at + 9900 - Date.now());
}

// ---- the bar fills up ----

test('when the bar fills up, the next song shows within a second and a half', async () => {
  await openNearTheEnd();
  expect(checks()).toBe(0); // nothing extra while it plays
  spotifyMovesTo('t2');
  await pass(1600);
  expect(miniTitle()).toBe('Dance For You');
});

test('the bar fills up, a quick check finds the next song, and the small bar slides exactly once', async () => {
  await openNearTheEnd();
  moves.watch();
  spotifyMovesTo('t2');
  await pass(1600);
  expect(moves.said()).toEqual(['Great Guy leaves to the left', 'Dance For You comes in from the right']);
  await pass(8000);
  expect(moves.said()).toHaveLength(2);
  expect(moves.position()).toBe(0);
});

test('a first check that still hears the old song is followed by one that finds the new one', async () => {
  await openNearTheEnd();
  for (let i = 0; i < 50 && !checks(); i++) await pass(20);
  expect(checks()).toBe(1);
  await pass(100);
  expect(miniTitle()).toBe('Great Guy');
  spotifyMovesTo('t2');
  await pass(1000);
  expect(checks()).toBe(2);
  expect(miniTitle()).toBe('Dance For You');
});

test('a new song already heard about by an ordinary look starts no quick checks', async () => {
  await openNearTheEnd({ progressMs: 187900 }); // ends at 12.1 seconds, just after the look at 12
  change({ trackId: 't2', progressMs: 0 });
  await pass(10000, 50);
  expect(miniTitle()).toBe('Dance For You');
  expect(checks()).toBe(0);
});

test('her phone on aux: a full bar asks the server again, without a look at Spotify', async () => {
  await openNearTheEnd({}, 'her');
  await pass(200);
  change({ trackId: 't2', progressMs: 0 }); // her phone has told the server
  await pass(1400);
  expect(miniTitle()).toBe('Dance For You');
  expect(checks()).toBe(0);
});

test('when the bar fills up and no new song comes, it checks a few times and stops', async () => {
  await openNearTheEnd();
  await pass(15000, 100);
  const tries = checks();
  expect(tries).toBeGreaterThan(1);
  expect(tries).toBeLessThanOrEqual(MOST);
  await pass(60000, 100);
  expect(checks()).toBe(tries);
});

test('a song that is longer than sosu thinks gets one round of checks, not one after every look', async () => {
  await openNearTheEnd();
  for (let i = 0; i < 6; i++) {
    await pass(10000, 100);
    change({ progressMs: 200000 + i * 10000 }); // the server's own timer: the same song, still going
  }
  expect(checks()).toBeGreaterThan(1);
  expect(checks()).toBeLessThanOrEqual(MOST);
});

test('the quick checks stop as soon as the new song is known', async () => {
  await openNearTheEnd();
  spotifyMovesTo('t2');
  await pass(1600);
  const tries = checks();
  expect(tries).toBeGreaterThan(0);
  expect(miniTitle()).toBe('Dance For You');
  await pass(20000, 100);
  expect(checks()).toBe(tries);
});

test('the same song starting again counts as arrived, and its next end is checked too', async () => {
  await openNearTheEnd();
  spotifyMovesTo('t1');
  await pass(1600);
  const tries = checks();
  expect(tries).toBeGreaterThan(0);
  await pass(20000, 100);
  expect(checks()).toBe(tries);
  await pass(185000, 500);
  expect(checks()).toBeGreaterThan(tries);
});

test('paused at the end: no extra checks', async () => {
  await openNearTheEnd({ isPlaying: false, progressMs: 200000 });
  await pass(30000, 100);
  expect(checks()).toBe(0);
});

test('paused while it is checking: the checks stop', async () => {
  await openNearTheEnd();
  await pass(700);
  expect(checks()).toBeGreaterThan(0);
  change({ isPlaying: false, progressMs: 200000 });
  await pass(3200); // heard by now
  const tries = checks();
  expect(tries).toBeLessThan(MOST);
  await pass(20000, 100);
  expect(checks()).toBe(tries);
});

test('the quick checks stop when sosu goes to the background', async () => {
  await openNearTheEnd();
  await pass(700);
  const tries = checks();
  expect(tries).toBeGreaterThan(0);
  await goTo('background');
  await pass(20000, 100);
  expect(checks()).toBe(tries);
});

test('a slow check at the end is waited for before the next one goes', async () => {
  await openNearTheEnd();
  const waiting = slowChecks(2500);
  await pass(30000, 100);
  expect(checks()).toBeGreaterThan(1);
  expect(waiting.most).toBe(1);
});

test('a skip just before the end does not start a second round on top of its own', async () => {
  await openNearTheEnd();
  const waiting = slowChecks(2500);
  server.player = async () => ({}); // Spotify has not moved yet
  await act(async () => {
    fireGestureHandler(getByGestureTestId('mini-swipe'), [
      { state: State.BEGAN },
      { state: State.ACTIVE, translationX: 0 },
      { translationX: -150 },
      { state: State.END, translationX: -150, velocityX: 0 },
    ]);
  });
  await pass(7000);
  expect(checks()).toBeGreaterThan(0);
  expect(waiting.most).toBe(1);
});

// ---- coming back to sosu ----

// Control Center and Notification Center never send the app to the background
const WAYS = [['from another app', ['inactive', 'background']], ['from Control Center', ['inactive']]] as const;

test.each(WAYS)('skipped outside sosu, coming back %s: the new song shows within two seconds', async (_, away) => {
  await openApp();
  await pass(3100); // just after a look, so the ordinary one is not what finds it
  for (const state of away) await goTo(state);
  spotifyMovesTo('t2');
  await pass(200);
  await goTo('active');
  await pass(2000);
  expect(miniTitle()).toBe('Dance For You');
});

test.each(WAYS)('a song found by coming back %s slides once, with the small bounce', async (_, away) => {
  await openApp();
  for (const state of away) await goTo(state);
  spotifyMovesTo('t2');
  await pass(5000, 100);
  moves.watch();
  await goTo('active');
  await pass(3000);
  expect(moves.said()).toEqual(['Great Guy leaves to the left', 'Dance For You comes in from the right']);
  expect(moves.all()[1].how).toEqual({ damping: 18, stiffness: 220, mass: 1 });
});

test('Spotify slow to report the skip: a second look about a second later finds it', async () => {
  await openApp();
  await goTo('inactive');
  await goTo('background');
  await goTo('active');
  await pass(600);
  expect(checks()).toBe(1);
  spotifyMovesTo('t2');
  await pass(1900);
  expect(miniTitle()).toBe('Dance For You');
});

test('coming back with nothing changed looks once or twice, not for ever', async () => {
  await openApp();
  await goTo('inactive');
  await goTo('background');
  await goTo('active');
  await pass(30000, 100);
  expect(checks()).toBeGreaterThan(0);
  expect(checks()).toBeLessThanOrEqual(2);
});

test('coming back with no session on checks nothing', async () => {
  await openAppFresh();
  await goTo('inactive');
  await goTo('background');
  await goTo('active');
  await pass(10000, 100);
  expect(checks()).toBe(0);
});

test.each([
  ['never answers', () => new Promise<void>(() => {})],
  ['fails', () => Promise.reject(new ServerError('offline', 'x'))],
])('a check that %s does not hold up what coming back already does', async (_, answer) => {
  await openApp();
  const tick = jest.spyOn(server, 'tick').mockImplementation(answer);
  await goTo('inactive');
  await goTo('background');
  change({ trackId: 't2', progressMs: 0 }); // the server already knows this one
  await pass(1000);
  await goTo('active');
  expect(tick).toHaveBeenCalledTimes(1);
  await pass(600);
  expect(miniTitle()).toBe('Dance For You');
  change({ trackId: 't6', progressMs: 0 });
  await pass(4000); // and the ordinary looks carry on
  expect(miniTitle()).toBe('Calm Down');
});

test('a check that never answers does not stop "take over" from finishing after Spotify was opened', async () => {
  await startApp(standInServer({ driving: true, startedBy: 'her' }));
  await press(screen.getByLabelText('Join session'));
  const real = server.onAux.bind(server);
  const onAux = jest.spyOn(server, 'onAux').mockRejectedValueOnce(new ServerError('no_device', 'No device to play on.')).mockImplementation(real);
  await press(screen.getByText('Her is on aux'));
  await press(screen.getByText('Take over'));
  expect(Linking.openURL).toHaveBeenCalledWith('spotify:');
  const tick = jest.spyOn(server, 'tick').mockImplementation(() => new Promise(() => {}));
  await goTo('inactive');
  await goTo('background');
  await goTo('active');
  expect(tick).not.toHaveBeenCalled();
  await pass(600);
  expect(onAux).toHaveBeenCalledTimes(2);
  expect(screen.getByText("You're on aux")).toBeTruthy();
});

test('coming back again and again does not pile up checks', async () => {
  await openApp();
  const waiting = slowChecks(3000);
  for (let i = 0; i < 5; i++) {
    await goTo('inactive');
    await pass(100);
    await goTo('active');
    await pass(100);
  }
  await pass(30000, 100);
  expect(checks()).toBeGreaterThan(0);
  expect(checks()).toBeLessThanOrEqual(2);
  expect(waiting.most).toBe(1);
});
