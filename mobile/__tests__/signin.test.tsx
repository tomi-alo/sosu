// The door: nobody gets to Car Mix without signing in, once the real server is set up. The server is faked here.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import * as WebBrowser from 'expo-web-browser';
import { press, wait } from '../test-utils/helpers';
import Root from '../Root';

jest.mock('expo-web-browser', () => ({ openAuthSessionAsync: jest.fn() }));
jest.mock('expo-linking', () => ({ createURL: (path: string) => `sosu://${path}` }));

let session: object | null = null;
let changed: (event: string, next: object | null) => void;
const mockAuth = {
  getSession: jest.fn(async () => ({ data: { session } })),
  onAuthStateChange: jest.fn((listener) => {
    changed = listener;
    return { data: { subscription: { unsubscribe: jest.fn() } } };
  }),
  signInWithPassword: jest.fn(),
  signInWithOAuth: jest.fn(async () => ({ data: { url: 'https://google' }, error: null })),
  exchangeCodeForSession: jest.fn(async () => ({ error: null })),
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
  expect(screen.getByLabelText('Continue with Google')).toBeTruthy();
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

async function google(result: object) {
  jest.mocked(WebBrowser.openAuthSessionAsync).mockResolvedValue(result as never);
  await start();
  await act(async () => {
    await fireEvent.press(screen.getByLabelText('Continue with Google'));
  });
  await wait(900);
}

test('closing the Google page changes nothing and shows no error', async () => {
  await google({ type: 'cancel' });
  expect(mockAuth.exchangeCodeForSession).not.toHaveBeenCalled();
  expect(screen.queryByText(/Google sign-in/)).toBeNull();
});

test('a Google trip that returns a code signs in with that code', async () => {
  await google({ type: 'success', url: 'sosu://auth?code=abc123' });
  expect(mockAuth.exchangeCodeForSession).toHaveBeenCalledWith('abc123');
});

test('a Google trip that returns a refusal says so and stays out', async () => {
  await google({ type: 'success', url: 'sosu://auth?error=access_denied' });
  expect(screen.getByText("Google sign-in didn't work. Use email and password")).toBeTruthy();
  expect(mockAuth.exchangeCodeForSession).not.toHaveBeenCalled();
});
