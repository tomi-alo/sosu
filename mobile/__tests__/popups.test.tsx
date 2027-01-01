// The five boxes about a session all act like "Your Mixes": up from the bottom, the page dark, and a tap outside is a no.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, screen, within } from '@testing-library/react-native';
import { AccessibilityInfo, StyleSheet } from 'react-native';
import App from '../App';
import { VEIL } from '../colors';
import { standInServer } from '../standIn';
import { openApp, openAppFresh, press, server, startApp, wait } from '../test-utils/helpers';

const reanimated = require('react-native-reanimated');

beforeEach(() => void jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false));
afterEach(() => {
  jest.restoreAllMocks();
});

const settle = () => wait(1500);
const called = (name: string) => server.state.calls.filter((call) => call.startsWith(name)).length;
const sent = (action: string) => server.state.commands.filter((command) => command.action === action).length;

async function herSession() {
  await AsyncStorage.clear();
  await startApp(standInServer({ driving: true, startedBy: 'her' }));
  await settle();
}
const ends = () => (server.state.drive = null);
const replaced = () => Object.assign(server.state, { drive: { ...server.state.drive!, sessionId: 'another', hostId: 'her', startedBy: 'her', service: 'apple' } });

type Box = { title: string; yes: string; open: () => Promise<void>; times: () => number; over: () => unknown };
const BOXES: Box[] = [
  {
    title: 'Her started a session',
    yes: 'Join session',
    open: herSession,
    times: () => screen.queryAllByTestId('mini-title').length,
    over: ends,
  },
  {
    title: 'Take over?',
    yes: 'Take over',
    open: async () => {
      await herSession();
      await press(screen.getByText('Join session'));
      await press(screen.getByText('Her is on aux'));
    },
    times: () => called('takeOver'),
    over: ends,
  },
  {
    title: 'End the session?',
    yes: 'End session',
    open: async () => {
      await openApp();
      await settle();
      await press(screen.getByText("You're on aux"));
    },
    times: () => called('end'),
    over: ends,
  },
  {
    title: 'Start a session?',
    yes: 'Start',
    open: async () => {
      await openAppFresh();
      await press(screen.getByText("I'm on aux"));
    },
    times: () => called('onAux'),
    // there is no session yet, so this one goes when the other phone starts one
    over: async () => {
      await server.onAux('mix', false);
      replaced();
    },
  },
  {
    title: "Join Her's session to play it?",
    yes: 'Join',
    open: async () => {
      await herSession();
      await press(screen.getByText('Not now'));
      await press(screen.getByTestId('row-Essence'));
    },
    times: () => sent('play'),
    over: ends,
  },
];

// both taps land before the screen has had time to change
async function twice(label: any) {
  let button = label;
  while (!button.props.onClick) button = button.parent;
  const tap = { nativeEvent: {}, persist() {}, stopPropagation() {}, preventDefault() {} };
  await act(async () => {
    button.props.onClick(tap);
    button.props.onClick(tap);
  });
}

const styleOf = (id: string) => StyleSheet.flatten(screen.getByTestId(id, { includeHiddenElements: true }).props.style);
const everything = () => JSON.stringify([server.state.calls, server.state.commands, server.state.queue, server.state.drive?.sessionId, server.state.drive?.hostId, server.state.drive?.isPlaying]);

describe.each(BOXES)('$title', ({ title, yes, open, times, over }) => {
  test('slides up from below the screen, and the page behind goes dark', async () => {
    const arrives = jest.spyOn(reanimated, 'withSpring').mockImplementation(() => 0); // held where it starts
    await open();
    expect(screen.getByText(title)).toBeTruthy();
    expect(styleOf('popup-place').transform[0].translateY).toBeGreaterThan(600);
    await screen.unmount();

    arrives.mockRestore();
    await open();
    await screen.rerender(<App server={server} />); // the pretend animations only show on the next redraw
    expect(styleOf('popup-place')).toMatchObject({ left: 12, right: 12, bottom: 24 });
    expect(styleOf('popup-place').transform[0].translateY).toBe(0);
    expect(styleOf('popup-veil')).toMatchObject({ backgroundColor: VEIL, opacity: 1 });
  });

  test('a tap outside closes it, and nothing starts, ends or moves', async () => {
    await open();
    const before = everything();
    await press(screen.getByLabelText('Close card'));
    await settle();
    expect(screen.queryByText(title)).toBeNull();
    expect(everything()).toBe(before);
  });

  test('the page behind it cannot be touched', async () => {
    await open();
    const outside = within(screen.getByTestId('popup')).getByLabelText('Close card');
    expect(StyleSheet.flatten(outside.props.style)).toMatchObject({ top: 0, right: 0, bottom: 0, left: 0 });
    expect(styleOf('popup')).toMatchObject({ top: 0, right: 0, bottom: 0, left: 0 });
    expect(screen.getByTestId('popup').props.pointerEvents).toBe('auto');
    // drawn after the songs, so it lies on top of them
    const drawn = JSON.stringify(screen.toJSON());
    expect(drawn.indexOf('"testID":"popup"')).toBeGreaterThan(drawn.lastIndexOf('"testID":"row-'));
  });

  test('the main button pressed twice works once', async () => {
    await open();
    await twice(screen.getByText(yes));
    await settle();
    expect(times()).toBe(1);
    expect(screen.queryByText(title)).toBeNull();
  });

  test('takes no more taps while it slides away', async () => {
    await open();
    jest.spyOn(reanimated, 'withTiming').mockImplementation((to) => to); // the leaving never finishes
    await press(screen.getByLabelText('Close card'));
    expect(screen.getByText(title, { includeHiddenElements: true })).toBeTruthy();
    expect(screen.getByTestId('popup', { includeHiddenElements: true }).props.pointerEvents).toBe('none');
  });

  test('goes by itself when the session it is about is over', async () => {
    await open();
    await over();
    await wait(5000);
    await wait(500);
    expect(screen.queryByText(title)).toBeNull();
  });
});

test('a tap outside "started a session" is a Not now: the live bar stays and still joins', async () => {
  await herSession();
  await press(screen.getByLabelText('Close card'));
  expect(screen.getByText("Her's session is live")).toBeTruthy();
  await press(screen.getByLabelText('Join the session'));
  expect(screen.getByTestId('mini-title')).toBeTruthy();
});
