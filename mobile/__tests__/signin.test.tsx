// The door: nobody gets to Car Mix without signing in, once the real server is set up. The server is faked here.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { press, wait } from '../test-utils/helpers';
import { AccessibilityInfo, Animated } from 'react-native';
import Root from '../Root';


let session: object | null = null;
let changed: (event: string, next: object | null) => void;
const mockAuth = {
  getSession: jest.fn(async () => ({ data: { session } })),
  onAuthStateChange: jest.fn((listener) => {
    changed = listener;
    return { data: { subscription: { unsubscribe: jest.fn() } } };
  }),
  signInWithPassword: jest.fn(),
  signOut: jest.fn(async () => changed('SIGNED_OUT', null)),
};
jest.mock('../server', () => ({ ...jest.requireActual('../server'), supabaseServer: () => require('../standIn').standInServer() }));
jest.mock('../supabase', () => ({ supabase: { get auth() { return mockAuth; } } }));

beforeEach(async () => {
  session = null;
  jest.clearAllMocks();
  await AsyncStorage.clear();
  jest.useFakeTimers();
  global.fetch = jest.fn(async () => ({ json: async () => ({ results: [] }) })) as unknown as typeof fetch;
});
afterEach(() => jest.useRealTimers());

async function start() {
  await render(<Root />);
  await wait(10);
}
const inside = () => screen.queryByText('Car Mix') !== null;
async function type(email: string, password: string) {
  await fireEvent.changeText(screen.getByPlaceholderText('Email'), email);
  await fireEvent.changeText(screen.getByPlaceholderText('Password'), password);
  await press(screen.getByLabelText('Sign in'));
}

test('signed out, there is no way to Car Mix', async () => {
  await start();
  expect(inside()).toBe(false);
  expect(screen.getByLabelText('Sign in')).toBeTruthy();
});

test('a wrong password keeps you out, in plain words', async () => {
  mockAuth.signInWithPassword.mockResolvedValue({ error: { status: 400, message: 'invalid_credentials raw' } });
  await start();
  await type('a@b.co', 'nope');
  expect(screen.getByText('Wrong email or password')).toBeTruthy();
  expect(screen.queryByText(/raw/)).toBeNull();
  expect(inside()).toBe(false);
});

test('a dead connection is not blamed on your password', async () => {
  mockAuth.signInWithPassword.mockRejectedValue(new TypeError('Network request failed'));
  await start();
  await type('a@b.co', 'right');
  expect(screen.getByText("Couldn't reach sosu. Try again")).toBeTruthy();
});

test('empty boxes never reach the server', async () => {
  await start();
  await press(screen.getByLabelText('Sign in'));
  expect(mockAuth.signInWithPassword).not.toHaveBeenCalled();
});

test('the right password opens Car Mix', async () => {
  mockAuth.signInWithPassword.mockImplementation(async () => {
    changed('SIGNED_IN', { user: {} });
    return { error: null };
  });
  await start();
  await type('  a@b.co ', 'right');
  expect(mockAuth.signInWithPassword).toHaveBeenCalledWith({ email: 'a@b.co', password: 'right' });
  expect(inside()).toBe(true);
});

test('a phone already signed in skips the door, and Sign out puts it back', async () => {
  session = { user: {} };
  await start();
  expect(inside()).toBe(true);
  await press(screen.getByLabelText('Open menu'));
  await press(screen.getByLabelText('Sign out'));
  expect(mockAuth.signOut).toHaveBeenCalled();
  expect(inside()).toBe(false);
});

test('no signal with a saved sign-in does not show the door', async () => {
  mockAuth.getSession.mockResolvedValueOnce({ data: { session: null }, error: { name: 'AuthRetryableFetchError' } } as never);
  await start();
  await act(async () => changed('INITIAL_SESSION', null));
  await wait(100);
  expect(screen.queryByLabelText('Sign in')).toBeNull();
  expect(inside()).toBe(true);
});

test('a sign-in the server no longer accepts shows the door', async () => {
  mockAuth.getSession.mockResolvedValueOnce({ data: { session: null }, error: { name: 'AuthApiError' } } as never);
  await start();
  await wait(100);
  expect(screen.getByLabelText('Sign in')).toBeTruthy();
});


// the server answers only when the test says so
function slowServer() {
  let answer: (reply: { error: object | null }) => void = () => {};
  mockAuth.signInWithPassword.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
  return (reply: { error: object | null }) => act(async () => answer(reply));
}
async function fill() {
  await fireEvent.changeText(screen.getByPlaceholderText('Email'), 'a@b.co');
  await fireEvent.changeText(screen.getByPlaceholderText('Password'), 'right');
}
// the keyboard's Go key, without waiting for the answer as fireEvent would
const go = () => void screen.getByPlaceholderText('Password').props.onSubmitEditing();
const WRONG = { error: { status: 400 } };
const signInPage = () => screen.queryByPlaceholderText('Email', { includeHiddenElements: true });
async function getIn() {
  mockAuth.signInWithPassword.mockImplementation(async () => {
    changed('SIGNED_IN', { user: {} });
    return { error: null };
  });
  await type('a@b.co', 'right');
}

test('a second tap while signing in does not ask the server twice', async () => {
  const answer = slowServer();
  await start();
  await fill();
  await act(async () => {
    go();
    go();
  });
  await answer(WRONG);
  expect(mockAuth.signInWithPassword).toHaveBeenCalledTimes(1);
});

test('it says Signing in while the server thinks, and can be tried again after', async () => {
  const answer = slowServer();
  await start();
  await fill();
  await act(async () => go());
  expect(screen.getByText('Signing in…')).toBeTruthy();
  await answer(WRONG);
  expect(screen.queryByText('Signing in…')).toBeNull();
  expect(screen.getByLabelText('Sign in')).toBeTruthy();
});

test('the eye shows the password and hides it again', async () => {
  await start();
  const hidden = () => screen.getByPlaceholderText('Password').props.secureTextEntry;
  expect(hidden()).toBe(true);
  await press(screen.getByLabelText('Show password'));
  expect(hidden()).toBe(false);
  await press(screen.getByLabelText('Hide password'));
  expect(hidden()).toBe(true);
});

test('the page leaves only after a real sign-in', async () => {
  mockAuth.signInWithPassword.mockResolvedValue(WRONG);
  const timing = jest.spyOn(Animated, 'timing');
  // a signed-out door is put straight back, so looking for the page would miss a fade: count the fades
  const fades = () => timing.mock.calls.filter(([, how]) => how.duration === 700).length;
  await start();
  await type('a@b.co', 'nope');
  await wait(2000);
  expect(fades()).toBe(0);
  await getIn();
  await wait(2000);
  expect(fades()).toBeGreaterThan(0);
  expect(signInPage()).toBeNull();
  timing.mockRestore();
});

test.each([
  [false, 2],
  [true, 1],
])('Reduce Motion %s: the page leaves with %i movements (fade, and the zoom)', async (still, movements) => {
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(still);
  await start();
  const timing = jest.spyOn(Animated, 'timing');
  await getIn();
  await wait(10);
  expect(timing.mock.calls.filter(([, how]) => how.duration === 700)).toHaveLength(movements);
  timing.mockRestore();
});
