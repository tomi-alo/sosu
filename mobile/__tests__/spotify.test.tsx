// Connect Spotify: the phone only carries the login code to the server. Spotify and the server are faked here.
import { render, screen } from '@testing-library/react-native';
import * as WebBrowser from 'expo-web-browser';
import { press, wait } from '../test-utils/helpers';
import { dark } from '../colors';
import { SpotifyCard } from '../ConnectSpotify';

jest.mock('expo-web-browser', () => ({ openAuthSessionAsync: jest.fn() }));
jest.mock('expo-crypto', () => ({
  getRandomBytesAsync: jest.fn(async (n: number) => new Uint8Array(n).fill(mockRandom++)),
  digestStringAsync: jest.fn(async () => 'ab+/cd=='),
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  CryptoEncoding: { BASE64: 'base64' },
}));
let mockRandom = 1;
let mockService = 'spotify';
const mockInvoke = jest.fn();
jest.mock('../supabase', () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: { user: { id: 'me' } } } }) },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { service: mockService } }) }) }) }),
    functions: { invoke: (...args: unknown[]) => mockInvoke(...args) },
  },
}));

const browser = jest.mocked(WebBrowser.openAuthSessionAsync);
const sent = () => mockInvoke.mock.calls.filter(([, { body }]) => body.action === 'connect');
const asked = () => new URL(browser.mock.calls[0][0]);

// Spotify sends you back with whatever `reply` says, echoing the state it was given.
function spotifyReturns(reply: (state: string) => string) {
  browser.mockImplementation(async (url) => ({ type: 'success', url: `sosu://callback?${reply(new URL(url).searchParams.get('state')!)}` }));
}
let status = { connected: false, needs_reconnect: false };

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers();
  process.env.EXPO_PUBLIC_SPOTIFY_CLIENT_ID = 'client123';
  mockService = 'spotify';
  status = { connected: false, needs_reconnect: false };
  mockInvoke.mockImplementation(async (_name, { body }) => ({ data: body.action === 'status' ? status : { connected: true }, error: null }));
  spotifyReturns((state) => `code=the-code&state=${state}`);
});
afterEach(() => jest.useRealTimers());

async function open() {
  await render(<SpotifyCard colors={dark} />);
  await wait(10);
}
async function connect() {
  await open();
  await press(screen.getByLabelText('Connect Spotify'));
  await wait(10);
}

test('the server gets the code and the secret that matches what Spotify was shown', async () => {
  await connect();
  const [name, { body }] = sent()[0];
  expect(name).toBe('spotify-login');
  expect(body).toEqual({ action: 'connect', code: 'the-code', code_verifier: expect.stringMatching(/^[0-9a-f]{64}$/), redirect_uri: 'sosu://callback' });
  expect(asked().searchParams.get('code_challenge')).toBe('ab-_cd');
  expect(asked().searchParams.get('code_challenge_method')).toBe('S256');
  expect(asked().toString()).not.toContain(body.code_verifier);
  expect(screen.getByText('Connected')).toBeTruthy();
});

test('Spotify is asked for every permission the server needs', async () => {
  await connect();
  expect(asked().searchParams.get('scope')!.split(' ').sort()).toEqual(
    ['playlist-modify-private', 'playlist-modify-public', 'playlist-read-private', 'user-modify-playback-state', 'user-read-playback-state', 'user-read-private'],
  );
});

test('a reply that belongs to another login is thrown away', async () => {
  spotifyReturns(() => 'code=someone-elses&state=forged');
  await connect();
  expect(sent()).toHaveLength(0);
  expect(screen.getByText("Spotify didn't connect. Try again")).toBeTruthy();
});

test('saying no on Spotify sends nothing', async () => {
  spotifyReturns((state) => `error=access_denied&state=${state}`);
  await connect();
  expect(sent()).toHaveLength(0);
  expect(screen.getByText("Spotify didn't connect. Try again")).toBeTruthy();
});

test('closing the page sends nothing and shows no error', async () => {
  browser.mockResolvedValue({ type: 'cancel' } as never);
  await connect();
  expect(sent()).toHaveLength(0);
  expect(screen.queryByText(/didn't connect/)).toBeNull();
});

test('when the server refuses, you read its sentence and are not shown as connected', async () => {
  mockInvoke.mockImplementation(async (_name, { body }) =>
    body.action === 'status'
      ? { data: status, error: null }
      : { data: null, error: { message: 'raw status 502', context: { json: async () => ({ error: { message: 'The Spotify login did not work. Try logging in again.' } }) } } },
  );
  await connect();
  expect(screen.getByText('The Spotify login did not work. Try logging in again.')).toBeTruthy();
  expect(screen.queryByText(/raw/)).toBeNull();
  expect(screen.queryByText('Connected')).toBeNull();
});

test('a dead login asks you to connect again', async () => {
  status = { connected: true, needs_reconnect: true };
  await open();
  expect(screen.getByText('Signed out. Connect again')).toBeTruthy();
  expect(screen.getByLabelText('Connect Spotify')).toBeTruthy();
});

test('her phone never offers to connect Spotify', async () => {
  mockService = 'apple';
  await open();
  expect(screen.queryByLabelText('Connect Spotify')).toBeNull();
  expect(screen.getByText("Tomi hasn't connected yet")).toBeTruthy();
});

async function openHers() {
  mockService = 'apple';
  await render(<SpotifyCard colors={dark} hers />);
  await wait(10);
}
const ASK = 'Ask Tomi to reconnect Spotify';

test('her card is about Apple Music, and says nothing of a Spotify that works', async () => {
  status = { connected: true, needs_reconnect: false };
  await openHers();
  expect(screen.getByText('Apple Music')).toBeTruthy();
  expect(screen.getByText('Plays on this iPhone')).toBeTruthy();
  expect(screen.queryByText(/Spotify/)).toBeNull();
});

test.each([
  ['signed out', { connected: true, needs_reconnect: true }],
  ['never connected', { connected: false, needs_reconnect: false }],
])('her card asks for Tomi when the Spotify link is %s', async (_, now) => {
  status = now;
  await openHers();
  expect(screen.getByText(ASK)).toBeTruthy();
  expect(screen.queryByLabelText('Connect Spotify')).toBeNull();
});

test('her card does not blame Tomi when the server cannot be reached', async () => {
  mockInvoke.mockResolvedValue({ data: null, error: {} });
  await openHers();
  expect(screen.queryByText(ASK)).toBeNull();
});
