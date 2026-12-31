// Shared setup for the tests: fake the phone's parts, open the app, and act like a finger.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { State } from 'react-native-gesture-handler';
import { fireGestureHandler, getByGestureTestId } from 'react-native-gesture-handler/jest-utils';
import App from '../App';
import { dismissCard } from '../Cards';
import type { AppleLibrary, ApplePlayer } from '../modules/apple-player';
import { standInServer } from '../standIn';

// the pretend server the open app is talking to
export let server = standInServer();


// let time pass: animations finish and the song clock ticks
export async function wait(ms: number) {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
}

// open the app during a drive: the first song is going and four are queued
export async function openApp() {
  await AsyncStorage.clear();
  await startApp(standInServer({ driving: true }));
}

// long enough for the app to ask for a fresh look at Spotify after a tap
export async function looked() {
  await wait(2000);
  await wait(600); // a new song slides in, which can only start once React has drawn the step above
}

// open the app with a fake song search: every song is 200 seconds (3:20) long
export async function openAppFresh() {
  await AsyncStorage.clear(); // each test starts with nothing saved
  await startApp(standInServer());
}

// open it again without forgetting anything, like closing the app and coming back
export async function reopenApp() {
  await screen.unmount();
  await startApp(server);
}

// A test that opens mid-session on the Spotify phone is asked "Still on aux?". It is swiped away, which changes
// nothing, unless the test is about that question.
export async function startApp(talkingTo: ReturnType<typeof standInServer>, player?: ApplePlayer, library?: AppleLibrary, keepQuestion = false) {
  server = talkingTo;
  jest.useFakeTimers();
  global.fetch = jest.fn(async () => ({
    json: async () => ({ results: [{ artworkUrl100: 'https://art/100x100.jpg', trackTimeMillis: 200000 }] }),
  })) as unknown as typeof fetch;
  await render(<App server={server} player={player} library={library} />);
  await wait(10);
  const drive = server.state.drive;
  if (!keepQuestion && drive?.service === 'spotify' && drive.hostId === 'tomi' && screen.queryByText('Still on aux?')) {
    await act(async () => dismissCard());
    await wait(900);
  }
}

export const miniTitle = () => screen.getByTestId('mini-title').props.children;
export const playerTitle = () => screen.getByTestId('player-title').props.children;

export async function press(node: ReturnType<typeof screen.getByText>) {
  await fireEvent.press(node);
  await wait(900); // long enough for any fade or slide to finish
}

// buttons that exist both on the page and in the player: the player's is drawn last
export const last = <T,>(all: T[]) => all[all.length - 1];

export async function openPlayer() {
  await press(screen.getByTestId('mini-title'));
}

export async function openQueue() {
  await press(screen.getByLabelText('Open queue'));
}

// press a button on the card that is open
export async function choose(label: string) {
  await fireEvent.press(within(screen.getByTestId('card')).getByText(label));
  await wait(0);
}

export async function nameIt(label: string, name: string, yes: string) {
  await fireEvent.changeText(screen.getByLabelText(label), name);
  await press(within(screen.getByTestId('card')).getByText(yes));
}

// a finger on one of the screen-sized swipes. Where a swipe may start is the phone's job, so it is not tested here
export async function swipe(id: string, y: number, speed = 0) {
  await act(async () => {
    fireGestureHandler(getByGestureTestId(id), [
      { state: State.BEGAN },
      { state: State.ACTIVE, translationY: 0 },
      { translationY: y },
      { state: State.END, translationY: y, velocityY: speed },
    ]);
  });
  await wait(900);
}

// ---- a finger ----
// This follows React Native's own rule for who gets a touch: when something already holds the
// finger (a button), only the boxes AROUND it can take it over, never the boxes inside it.
type Node = { props: Record<string, any>; parent: Node | null };
type Point = [number, number];

let clock = 1000;
function touch(start: Point, previous: Point, now: Point, locationX = 0) {
  clock += 16;
  const record = {
    touchActive: true,
    startPageX: start[0],
    startPageY: start[1],
    startTimeStamp: 1,
    previousPageX: previous[0],
    previousPageY: previous[1],
    previousTimeStamp: clock - 16,
    currentPageX: now[0],
    currentPageY: now[1],
    currentTimeStamp: clock,
  };
  return {
    nativeEvent: { touches: [{}], changedTouches: [{}], locationX, pageX: now[0], pageY: now[1] },
    touchHistory: { touchBank: [record], numberActiveTouches: 1, indexOfSingleActiveTouch: 0, mostRecentTimeStamp: clock },
    persist() {},
  };
}

const listens = (node: Node) => !!node.props.onMoveShouldSetResponderCapture; // one of our finger-followers

export async function drag(target: unknown, move: Point, options: { from?: Point; locationX?: number; slow?: boolean } = {}) {
  const from = options.from ?? [200, 400];
  const path: Node[] = [];
  for (let node = target as Node | null; node; node = node.parent) path.push(node);

  await act(async () => {
    const down = touch(from, from, from, options.locationX);
    [...path].reverse().forEach((node) => listens(node) && node.props.onStartShouldSetResponderCapture?.(down));
    let holder = path.find((node) => node.props.onStartShouldSetResponder?.(down) || (node.props.onClick && node.props.onResponderGrant));
    if (holder && listens(holder)) holder.props.onResponderGrant(down);

    let begin = from;
    const holds = holder && listens(holder);
    if (!holds) {
      // a first small movement, which is when the boxes around get asked
      begin = [from[0] + Math.sign(move[0]) * 20, from[1] + Math.sign(move[1]) * 20];
      const nudge = touch(from, from, begin);
      const around = holder ? path.slice(path.indexOf(holder) + 1) : path;
      const taker =
        [...around].reverse().find((node) => node.props.onMoveShouldSetResponderCapture?.(nudge)) ??
        around.find((node) => node.props.onMoveShouldSetResponder?.(nudge));
      if (!taker) return;
      holder = taker;
      holder.props.onResponderGrant(nudge);
    } else {
      // something inside already holds it: the boxes around may ask, and it may say no
      const nudge = touch(from, from, [from[0] + move[0], from[1] + move[1]]);
      const around = path.slice(path.indexOf(holder!) + 1);
      const taker =
        [...around].reverse().find((node) => node.props.onMoveShouldSetResponderCapture?.(nudge)) ??
        around.find((node) => node.props.onMoveShouldSetResponder?.(nudge));
      if (taker && holder!.props.onResponderTerminationRequest?.(nudge) !== false) {
        holder!.props.onResponderTerminate?.(nudge);
        holder = taker;
        holder.props.onResponderGrant(nudge);
      }
    }

    const end: Point = [begin[0] + move[0], begin[1] + move[1]];
    if (options.slow) clock += 500; // otherwise the move takes 16ms, which counts as a flick
    holder!.props.onResponderMove(touch(from, begin, end, options.locationX));
    holder!.props.onResponderRelease(touch(from, end, end, options.locationX));
  });
  await wait(900);
}

// a finger on a queued song's handle, moved by whole rows of 72
export async function dragSong(row: number, rows: number) {
  const key = server.state.queue[row].id;
  await act(async () => {
    fireGestureHandler(getByGestureTestId(`drag-${key}`), [
      { state: State.BEGAN, absoluteY: 400 },
      { state: State.ACTIVE, absoluteY: 400 },
      { absoluteY: 400 + rows * 72 },
      { state: State.END, absoluteY: 400 + rows * 72 },
    ]);
  });
}

// a finger on a queued song, moved sideways
export async function swipeQueued(row: number, x: number) {
  const key = server.state.queue[row].id;
  await act(async () => {
    fireGestureHandler(getByGestureTestId(`swipe-queued-${key}`), [
      { state: State.BEGAN },
      { state: State.ACTIVE, translationX: 0 },
      { translationX: x },
      { state: State.END, translationX: x },
    ]);
  });
  await wait(900);
}

export async function emptyQueue() {
  while (server.state.queue.length) await swipeQueued(0, -100);
}
