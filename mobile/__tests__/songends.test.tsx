// A song that ends by itself: the small bar slides once, like a skip but with a smaller bounce.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, screen } from '@testing-library/react-native';
import { AccessibilityInfo, Animated } from 'react-native';
import { State } from 'react-native-gesture-handler';
import { fireGestureHandler, getByGestureTestId } from 'react-native-gesture-handler/jest-utils';
import type { ApplePlayer, Wanted } from '../modules/apple-player';
import { standInServer } from '../standIn';
import { miniTitle, openApp, openAppFresh, openPlayer, press, server, startApp } from '../test-utils/helpers';
import { moves, pass } from '../test-utils/moves';

jest.mock('react-native-reanimated', () => jest.requireActual('../test-utils/moves').reanimated);

beforeEach(async () => {
  await AsyncStorage.clear();
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
  moves.watch();
});
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

const HEARD = 3200; // one look at the server, every 3 seconds
const SLIDE = ['Great Guy leaves to the left', 'Dance For You comes in from the right'];

let looks = 0;
// Spotify moved on by itself, and the server has noticed
const nowPlays = (trackId: string) => Object.assign(server.state.drive!, { trackId, progressMs: 0, lookedAt: `by itself ${++looks}` });

async function untilMoving(count = 1) {
  for (let i = 0; i < HEARD / 20 && moves.all().length < count; i++) await pass(20);
}

async function swipe(x: number) {
  await act(async () => {
    fireGestureHandler(getByGestureTestId('mini-swipe'), [
      { state: State.BEGAN },
      { state: State.ACTIVE, translationX: 0 },
      { translationX: x },
      { state: State.END, translationX: x, velocityX: 0 },
    ]);
  });
}

test('the old song leaves to the left and the new one comes in from the right, once', async () => {
  await openApp();
  moves.watch();
  nowPlays('t2');
  await pass(HEARD * 2);
  expect(moves.said()).toEqual(SLIDE);
  expect(moves.position()).toBe(0);
  expect(miniTitle()).toBe('Dance For You');
});

test('it leaves as fast as a swipe does, and arrives with the small bounce', async () => {
  await openApp();
  moves.watch();
  nowPlays('t2');
  await pass(HEARD * 2);
  expect(moves.all().map((move) => [move.kind, move.how])).toEqual([
    ['timing', expect.objectContaining({ duration: 140 })],
    ['spring', { damping: 18, stiffness: 220, mass: 1 }],
  ]);
});

test('the old song stays on screen until it has left, with no empty card', async () => {
  await openApp();
  moves.watch();
  nowPlays('t2');
  await untilMoving();
  expect(moves.said()).toEqual(['Great Guy leaves to the left']);
  await pass(100); // it takes 140
  expect(miniTitle()).toBe('Great Guy');
  for (let i = 0; i < 20; i++) {
    await pass(20);
    expect(screen.queryByTestId('mini-empty')).toBeNull();
  }
  expect(miniTitle()).toBe('Dance For You');
});

test('a song that changes again while the old one leaves ends on the newest', async () => {
  await openApp();
  moves.watch(40); // slow enough for the next look to land in the middle
  nowPlays('t2');
  await untilMoving();
  nowPlays('t6');
  await pass(40000, 100);
  expect(moves.said()).toEqual(['Great Guy leaves to the left', 'Calm Down comes in from the right']);
  expect(moves.position()).toBe(0);
  expect(miniTitle()).toBe('Calm Down');
});

test('a song that changes again while the new one arrives ends on the newest', async () => {
  await openApp();
  moves.watch(40);
  nowPlays('t2');
  await untilMoving(2);
  await pass(6000, 100);
  expect(moves.said()).toEqual(SLIDE);
  nowPlays('t6');
  await pass(60000, 100);
  expect(moves.said()).toEqual([...SLIDE, 'Dance For You leaves to the left', 'Calm Down comes in from the right']);
  expect(moves.position()).toBe(0);
  expect(miniTitle()).toBe('Calm Down');
});

test('a song that changes back while it leaves is still there at the end', async () => {
  await openApp();
  moves.watch(40);
  nowPlays('t2');
  await untilMoving();
  expect(moves.said()).toEqual(['Great Guy leaves to the left']);
  nowPlays('t1');
  await pass(40000, 100);
  expect(moves.said()).toEqual(['Great Guy leaves to the left', 'Great Guy comes in from the right']);
  expect(moves.position()).toBe(0);
  expect(miniTitle()).toBe('Great Guy');
});

test('a skip by swipe keeps its big bounce and does not slide twice', async () => {
  await openApp();
  moves.watch();
  await swipe(-150);
  await pass(HEARD * 2);
  expect(miniTitle()).toBe('Dance For You');
  expect(moves.said()).toEqual(['Great Guy leaves to the left', 'the empty card comes in from the right']);
  expect(moves.all()[1].how).toEqual({ damping: 18, stiffness: 220 });
  // and the next song to end by itself slides as usual
  moves.watch();
  nowPlays('t6');
  await pass(HEARD * 2);
  expect(moves.said()).toEqual(['Dance For You leaves to the left', 'Calm Down comes in from the right']);
});

test('a song that ends just after you let go of a swipe does not lose the skip, or slide on top of it', async () => {
  await openApp();
  moves.watch(40); // the 140 before a swipe counts lasts long enough to hear about the change
  const skips = () => server.state.calls.filter((call) => call === 'next').length;
  await swipe(-150);
  nowPlays('t6');
  await pass(HEARD);
  const meanwhile = miniTitle();
  expect(skips()).toBe(0); // the swipe is still on its way out
  await pass(40000, 100);
  expect(skips()).toBe(1);
  expect(meanwhile).toBe('Calm Down'); // and the change was heard before it counted
  expect(moves.said()).toEqual(['Great Guy leaves to the left', 'the empty card comes in from the right']);
  expect(miniTitle()).toBe('Dance For You');
});

test('a skip with the Next button does not slide the small bar after its empty card', async () => {
  await openApp();
  await openPlayer();
  moves.watch();
  await fireEvent.press(screen.getByLabelText('Next'));
  await pass(HEARD * 2);
  expect(miniTitle()).toBe('Dance For You');
  expect(moves.said()).toEqual([]);
});

// "previous" that goes back a song, as the server tells it
function goesBackTo(trackId: string) {
  jest.spyOn(server, 'player').mockImplementation(async () => {
    await new Promise((done) => setTimeout(done, 300)); // the empty card shows meanwhile
    nowPlays(trackId);
    return {};
  });
}

test('"previous" by swipe does not slide twice', async () => {
  await openApp();
  goesBackTo('t6');
  moves.watch();
  await swipe(150);
  await pass(HEARD * 2);
  expect(miniTitle()).toBe('Calm Down');
  expect(moves.said()).toEqual(['Great Guy leaves to the right', 'the empty card comes in from the left']);
});

test('"previous" with the button does not slide the small bar after its empty card', async () => {
  await openApp();
  goesBackTo('t6');
  await openPlayer();
  moves.watch();
  await fireEvent.press(screen.getByLabelText('Previous'));
  await pass(HEARD * 2);
  expect(miniTitle()).toBe('Calm Down');
  expect(moves.said()).toEqual([]);
});

test('the same song starting again: the small bar stays still', async () => {
  await openApp();
  moves.watch();
  nowPlays('t1');
  await pass(HEARD * 2);
  expect(miniTitle()).toBe('Great Guy');
  expect(moves.said()).toEqual([]);
});

test('her phone on aux: a song that ends by itself slides once on her phone', async () => {
  const at = { entries: [] as Wanted[], index: 0, playing: false };
  const player: ApplePlayer = {
    authorize: async () => true,
    start: async (songs) => (Object.assign(at, { entries: songs, index: 0, playing: true }), []),
    setUpcoming: async (songs) => void (at.entries = [...at.entries.slice(0, at.index + 1), ...songs]),
    play: async () => void (at.playing = true),
    pause: async () => void (at.playing = false),
    next: async () => {},
    previous: async () => {},
    state: async () => ({ trackId: at.entries[at.index]?.trackId ?? null, playing: at.playing, progressMs: 0 }),
  };
  await startApp(standInServer({ service: 'apple' }), player);
  await press(screen.getByLabelText('Turn shuffle off')); // so the songs come in the Mix's order
  await press(screen.getByText("I'm on aux"));
  await press(screen.getByText('Start'));
  await pass(5000, 100);
  expect(miniTitle()).toBe('Great Guy');
  moves.watch();
  at.index++; // Apple Music went on to the next by itself
  await pass(HEARD * 2);
  expect(moves.said()).toEqual(SLIDE);
  expect(miniTitle()).toBe('Dance For You');
});

test('her phone on aux: a song that ends by itself slides once on his phone', async () => {
  await startApp(standInServer({ driving: true, startedBy: 'her' }));
  await press(screen.getByLabelText('Join session'));
  await pass(1000, 100);
  expect(miniTitle()).toBe('Great Guy');
  moves.watch();
  nowPlays('t2');
  await pass(HEARD * 2);
  expect(moves.said()).toEqual(SLIDE);
});

test('a song tapped in the list does not slide the small bar', async () => {
  await openApp();
  moves.watch();
  await press(screen.getByText('Calm Down'));
  await pass(HEARD * 2);
  expect(miniTitle()).toBe('Calm Down');
  expect(moves.said()).toEqual([]);
});

test('a finger dragging the small bar is not pulled away from: the song just changes under it', async () => {
  await openApp();
  const finger = (getByGestureTestId('mini-swipe') as any).config; // fireGestureHandler always lifts it
  await act(async () => {
    finger.onBegin?.({ translationX: 0 });
    finger.onActivate?.({ translationX: 0 });
    finger.onUpdate({ translationX: -40 });
  });
  moves.watch();
  nowPlays('t2');
  await pass(HEARD * 2);
  expect(miniTitle()).toBe('Dance For You');
  expect(moves.said()).toEqual([]);
  expect(moves.position()).toBe(-40);
  await act(async () => {
    finger.onDeactivate({ translationX: -40, velocityX: 0, canceled: false });
    finger.onFinalize?.({ translationX: -40, velocityX: 0, canceled: false });
  });
  await pass(1000);
  expect(moves.position()).toBe(0);
  // with the finger gone, the next one slides again
  moves.watch();
  nowPlays('t6');
  await pass(HEARD * 2);
  expect(moves.said()).toEqual(['Dance For You leaves to the left', 'Calm Down comes in from the right']);
});

test('the first song of a session does not slide in, and the one after it does', async () => {
  await openAppFresh();
  moves.watch();
  await press(screen.getByText("I'm on aux"));
  await press(screen.getByText('Start'));
  await pass(HEARD * 2);
  expect(miniTitle()).toBe('Great Guy');
  expect(moves.said()).toEqual([]);
  nowPlays('t2');
  await pass(HEARD * 2);
  expect(moves.said()).toEqual(SLIDE);
});

test('with Reduce Motion on, the new song fades in where it is', async () => {
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
  await openApp();
  moves.watch();
  const timing = jest.spyOn(Animated, 'timing');
  nowPlays('t2');
  await pass(HEARD * 2);
  expect(miniTitle()).toBe('Dance For You');
  expect(moves.said()).toEqual([]);
  expect(timing.mock.calls.filter(([, how]) => how.duration === 200 && how.toValue === 1)).toHaveLength(1);
});
