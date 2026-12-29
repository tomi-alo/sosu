import AsyncStorage from '@react-native-async-storage/async-storage';
import { screen } from '@testing-library/react-native';
import { AccessibilityInfo, Animated } from 'react-native';
import { standInServer } from '../standIn';
import { openApp, openAppFresh, press, reopenApp, server, startApp, wait } from '../test-utils/helpers';

const called = (name: string) => server.state.calls.filter((call) => call.startsWith(name));
const settle = () => wait(1500);
const sheet = () => screen.queryByText('Her started a session');
const bar = () => screen.queryByText("Her's session is live");

// Tomi's phone while she is on aux
async function herSession() {
  await AsyncStorage.clear();
  await startApp(standInServer({ driving: true, startedBy: 'her' }));
  await settle();
}
const notNow = async () => {
  await press(screen.getByText('Not now'));
  await settle();
};
const join = async (label: string) => {
  await press(screen.getByLabelText(label));
  await settle();
};
const ends = async () => {
  server.state.drive = null;
  await wait(5000);
  await wait(500);
};

test('her session is offered, and nothing of it shows until you join', async () => {
  await herSession();
  expect(sheet()).toBeTruthy();
  expect(screen.queryByTestId('mini-title')).toBeNull();
});

test('your own session never asks you to join', async () => {
  await openApp();
  await settle();
  expect(screen.queryByText('Join session')).toBeNull();
  expect(screen.getByTestId('mini-title')).toBeTruthy();
});

test('Join session shows what is playing', async () => {
  await herSession();
  await join('Join session');
  expect(screen.getByTestId('mini-title')).toBeTruthy();
  expect(screen.getByText('Her is on aux')).toBeTruthy();
});

test('Not now leaves a live bar that joins at any time', async () => {
  await herSession();
  await notNow();
  expect(sheet()).toBeNull();
  expect(bar()).toBeTruthy();
  expect(screen.queryByTestId('mini-title')).toBeNull();
  await wait(60000);
  await join('Join the session');
  expect(screen.getByTestId('mini-title')).toBeTruthy();
  expect(bar()).toBeNull();
});

test('a tapped song asks first, and Cancel sends her phone nothing', async () => {
  await herSession();
  await notNow();
  await press(screen.getByTestId('row-Essence'));
  expect(screen.getByText("Join Her's session to play it?")).toBeTruthy();
  await press(screen.getByText('Cancel'));
  await settle();
  expect(server.state.commands).toHaveLength(0);
  expect(called('onAux')).toHaveLength(0);
});

test('joining from a tapped song plays it and keeps the queue', async () => {
  await herSession();
  await notNow();
  const queued = server.state.queue.length;
  await press(screen.getByTestId('row-Essence'));
  await join('Join');
  expect(server.state.commands.map((c) => c.action)).toEqual(['play']);
  expect(server.state.queue).toHaveLength(queued);
  expect(screen.getByTestId('mini-title')).toBeTruthy();
});

test('joining from Play never pauses her music', async () => {
  await herSession();
  await notNow();
  await press(screen.getByLabelText('Play Car Mix'));
  await join('Join');
  expect(called('pause')).toHaveLength(0);
});

test('shuffle and the queue wait until you join', async () => {
  await herSession();
  await notNow();
  await press(screen.getByLabelText('Turn shuffle on'));
  expect(screen.getByText("Join Her's session?")).toBeTruthy();
  expect(server.state.drive!.shuffle).toBe(false);
});

test('Not now and Join are remembered when the app is opened again', async () => {
  await herSession();
  await notNow();
  await reopenApp();
  await settle();
  expect(sheet()).toBeNull();
  expect(bar()).toBeTruthy();
  await join('Join the session');
  await reopenApp();
  await settle();
  expect(bar()).toBeNull();
  expect(screen.getByTestId('mini-title')).toBeTruthy();
});

test('a new session asks again', async () => {
  await herSession();
  await notNow();
  server.state.drive = { ...server.state.drive!, sessionId: 'another' };
  await wait(5000);
  expect(sheet()).toBeTruthy();
});

test('taking over from you does not make you join your own session again', async () => {
  await openApp();
  await settle();
  Object.assign(server.state.drive!, { hostId: 'her', startedBy: 'her', service: 'apple', epoch: 1 });
  await wait(5000);
  expect(screen.queryByText('Join session')).toBeNull();
  expect(screen.getByTestId('mini-title')).toBeTruthy();
});

test('the other person ending it says so', async () => {
  await herSession();
  await join('Join session');
  await ends();
  expect(screen.getByText('The session ended')).toBeTruthy();
});

test('a session you never joined just goes away', async () => {
  await herSession();
  await notNow();
  await ends();
  expect(bar()).toBeNull();
  expect(screen.queryByText('The session ended')).toBeNull();
});

test('ending your own session does not tell you it ended', async () => {
  await openApp();
  await settle();
  await press(screen.getByText("You're on aux"));
  await press(screen.getByText('End session'));
  await wait(500);
  expect(screen.queryByText('The session ended')).toBeNull();
});

test('a lost signal does not say the session ended', async () => {
  await herSession();
  await join('Join session');
  server.drive = async () => Promise.reject(new Error('no signal'));
  await wait(10000);
  expect(screen.queryByText('The session ended')).toBeNull();
  expect(screen.getByTestId('mini-title')).toBeTruthy();
});

test('the offer waits while you are adding songs', async () => {
  await openAppFresh();
  await press(screen.getByLabelText('Add songs'));
  await server.onAux('mix', false);
  Object.assign(server.state.drive!, { hostId: 'her', startedBy: 'her', service: 'apple' });
  await wait(5000);
  expect(sheet()).toBeNull();
});

const replacedBy = async (sessionId: string) => {
  server.state.drive = { ...server.state.drive!, sessionId };
  await wait(5000);
  await wait(500);
};

test('a session you never joined says nothing when it ends, even after one you did', async () => {
  await herSession();
  await join('Join session');
  await replacedBy('another');
  await notNow();
  await ends();
  expect(screen.queryByText('The session ended')).toBeNull();
});

test('"End the session?" is taken back when that session is replaced', async () => {
  await openApp();
  await settle();
  await press(screen.getByText("You're on aux"));
  Object.assign(server.state.drive!, { sessionId: 'another', hostId: 'her', startedBy: 'her', service: 'apple' });
  await wait(5000);
  await wait(500);
  expect(screen.queryByText('End the session?')).toBeNull();
});

test('a failed End does not silence the note about a later one', async () => {
  await openApp();
  await settle();
  const real = server.player;
  server.player = async () => Promise.reject(new Error('no signal'));
  await press(screen.getByText("You're on aux"));
  await press(screen.getByText('End session'));
  await wait(3000);
  server.player = real;
  await ends();
  expect(screen.getByText('The session ended')).toBeTruthy();
});

test('Play then Join starts her paused music once', async () => {
  await herSession();
  server.state.drive!.isPlaying = false;
  await wait(5000);
  await notNow();
  await press(screen.getByLabelText('Play Car Mix'));
  await join('Join');
  expect(server.state.commands.map((c) => c.action)).toEqual(['resume']);
});

test('the live bar pulses three times and rests, and again for a new session', async () => {
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
  await herSession();
  const loop = jest.spyOn(Animated, 'loop');
  const thrice = () => loop.mock.calls.filter(([, config]) => config?.iterations === 3).length;
  await notNow();
  expect(thrice()).toBe(1);
  await replacedBy('another');
  await notNow();
  expect(thrice()).toBe(2);
});

test('"End the session?" is taken back when the other phone takes over', async () => {
  await openApp();
  await settle();
  await press(screen.getByText("You're on aux"));
  Object.assign(server.state.drive!, { hostId: 'her', service: 'apple', epoch: 1 });
  await wait(5000);
  await wait(500);
  expect(screen.queryByText('End the session?')).toBeNull();
});
