// Select slides up over the Mix and back down, the way Add does, and All turns into None once everything is ticked.
import { act, fireEvent, screen } from '@testing-library/react-native';
import { AccessibilityInfo, Animated, StyleSheet } from 'react-native';
import { manySongs, standInServer } from '../standIn';
import { choose, openAppFresh, press, server, startApp, wait } from '../test-utils/helpers';

const spies: jest.SpyInstance[] = [];
// the phone's Reduce Motion is off unless a test turns it on
beforeEach(() => jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false));
afterEach(() => {
  spies.splice(0).forEach((spy) => spy.mockRestore());
  jest.useRealTimers();
});

const SLIDE_UP = 320;
const SLIDE_DOWN = 260;
const behind = { includeHiddenElements: true }; // the Mix under the page, which fingers and VoiceOver cannot reach
const offset = () => StyleSheet.flatten(screen.getByTestId('select-page').props.style).transform[0].translateY;

// Tests finish every animation at once, so hold the fade-outs open to see what is on screen during one.
function holdFades() {
  const running: ((result: { finished: boolean }) => void)[] = [];
  const real = Animated.timing;
  const spy = jest.spyOn(Animated, 'timing').mockImplementation((value, config) =>
    (config.toValue === 0 && config.duration === 160) || config.duration === SLIDE_UP || config.duration === SLIDE_DOWN
      ? ({ start: (done: (result: { finished: boolean }) => void) => done && running.push(done), stop() {}, reset() {} } as never)
      : real(value, config),
  );
  spies.push(spy);
  return async () => {
    await act(async () => running.splice(0).forEach((done) => done({ finished: true })));
    await wait(10);
  };
}

const select = () => press(screen.getByText('Select'));
const tap = async (title: string) => {
  await fireEvent.press(screen.getByTestId(`row-${title}`));
  await wait(10);
};

test('Select brings its page up from the bottom, with the Mix still there above it', async () => {
  await openAppFresh();
  const finish = holdFades();
  await fireEvent.press(screen.getByText('Select'));
  await wait(10);
  expect(offset()).toBeGreaterThan(0); // on its way up
  expect(screen.getByText('Cancel')).toBeTruthy(); // it comes with what it holds, not filled in after
  expect(screen.getByLabelText('Add songs', behind)).toBeTruthy(); // no black screen: the Mix is underneath
  await finish();
  expect(screen.queryByLabelText('Add songs')).toBeNull();
});

// started any sooner, a long Mix is still being built while the time runs out, and the page just appears
test('Select starts moving only once its page is there', async () => {
  await openAppFresh();
  const real = Animated.timing;
  const there: boolean[] = [];
  spies.push(jest.spyOn(Animated, 'timing').mockImplementation((value, config) => {
    const slide = real(value, config);
    if (config.duration !== SLIDE_UP) return slide;
    return { ...slide, start: (done) => (there.push(!!screen.queryByTestId('select-page')), slide.start(done)) };
  }));
  await select();
  expect(there).toEqual([true]);
});

test('Cancel slides it back down, and the Mix is already there', async () => {
  await openAppFresh();
  await select();
  expect(offset()).toBe(0);
  const finish = holdFades();
  await fireEvent.press(screen.getByText('Cancel'));
  await wait(10);
  expect(screen.getByTestId('tick-Calm Down')).toBeTruthy(); // the page leaves as it was
  expect(screen.getByLabelText('Add songs', behind)).toBeTruthy();
  await finish();
  expect(screen.queryByTestId('select-page')).toBeNull();
  expect(screen.getByLabelText('Add songs')).toBeTruthy();
});

test('the count does not drop to nothing while the bar leaves', async () => {
  await openAppFresh();
  await select();
  await tap('Calm Down');
  await tap('Essence');
  holdFades();
  await fireEvent.press(screen.getByText('Cancel'));
  await wait(10);
  expect(screen.getByText('2 selected')).toBeTruthy();
});

test('the Remove button fades out when nothing is ticked any more', async () => {
  await openAppFresh();
  await select();
  await tap('Calm Down');
  const finish = holdFades();
  await tap('Calm Down');
  expect(screen.getByLabelText('Remove 1')).toBeTruthy(); // on its way out, and not "Remove 0"
  expect(screen.getByLabelText('Remove 1').props.accessibilityState.disabled).toBe(true);
  await finish();
  expect(screen.queryByLabelText(/^Remove \d+$/)).toBeNull();
});

test('with Reduce Motion on, the page and the button just come and go', async () => {
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
  await openAppFresh();
  holdFades(); // nothing should be waiting on an animation
  await select();
  expect(offset()).toBe(0);
  await tap('Calm Down');
  await tap('Calm Down');
  expect(screen.queryByLabelText(/^Remove \d+$/)).toBeNull();
  await fireEvent.press(screen.getByText('Cancel'));
  await wait(10);
  expect(screen.queryByText('Cancel')).toBeNull();
});

test('All turns into None once everything is ticked, and None unticks it all', async () => {
  await openAppFresh();
  await select();
  await press(screen.getByText('All'));
  expect(screen.queryByText('All')).toBeNull();
  await press(screen.getByText('None'));
  expect(screen.getByText('0 selected')).toBeTruthy();
  expect(screen.getByText('All')).toBeTruthy();
});

test('ticking the last one by hand shows None too', async () => {
  await startApp(standInServer({ songs: manySongs(2) }));
  await select();
  await tap('Song 1');
  expect(screen.getByText('All')).toBeTruthy();
  await tap('Song 2');
  expect(screen.getByText('None')).toBeTruthy();
});

test('with a face tapped, None is about the songs shown', async () => {
  await openAppFresh();
  await press(screen.getAllByLabelText(/^Show .*'s songs$/)[0]);
  await select();
  await press(screen.getByText('All'));
  expect(screen.getByText('None')).toBeTruthy();
  expect(Number(screen.getByText(/ selected$/).props.children[0])).toBeLessThan(server.state.songs.length);
});

test('at the 500 limit, All has done all it can, so it reads None', async () => {
  await startApp(standInServer({ songs: manySongs(502) }));
  await select();
  await press(screen.getByText('All'));
  expect(screen.getByText('None')).toBeTruthy();
});

// building a long Mix's rows is what froze the screen before the page could move
test('a long Mix is built a screenful at first, and the rest once the page is up', async () => {
  await startApp(standInServer({ songs: manySongs(100) }));
  const finish = holdFades();
  await fireEvent.press(screen.getByText('Select'));
  await wait(50);
  expect(screen.getAllByTestId(/^tick-/).length).toBeLessThanOrEqual(15);
  await finish();
  expect(screen.getAllByTestId(/^tick-/)).toHaveLength(100);
});

test('Remove slides the page down like Cancel, with the songs still on it as it goes', async () => {
  await openAppFresh();
  await select();
  await tap('Calm Down');
  const finish = holdFades();
  await fireEvent.press(screen.getByLabelText('Remove 1'));
  await wait(10);
  await choose('Remove'); // the card asking to be sure
  await wait(10);
  expect(screen.getByTestId('select-page')).toBeTruthy(); // still on its way out
  expect(screen.getByTestId('tick-Calm Down')).toBeTruthy(); // and nothing has been pulled off it
  await finish();
  expect(screen.queryByTestId('select-page')).toBeNull();
  expect(screen.queryByTestId('row-Calm Down')).toBeNull();
});

test('while the rest of a long Mix is built, a spinner shows instead of the end of the playlist', async () => {
  await startApp(standInServer({ songs: manySongs(100) }));
  const finish = holdFades();
  await fireEvent.press(screen.getByText('Select'));
  await wait(50);
  expect(screen.getByLabelText('Loading songs')).toBeTruthy();
  expect(screen.queryByText('End of playlist')).toBeNull();
  await finish();
  expect(screen.queryByLabelText('Loading songs')).toBeNull();
  expect(screen.getByText('End of playlist')).toBeTruthy();
});

test('tapping Cancel while the page leaves after Remove does not call the removal off', async () => {
  await openAppFresh();
  await select();
  await tap('Calm Down');
  // as on the phone: a second slide stops the first, which then reports that it did not finish
  const downs: ((result: { finished: boolean }) => void)[] = [];
  const real = Animated.timing;
  spies.push(jest.spyOn(Animated, 'timing').mockImplementation((value, config) => {
    if (config.duration !== SLIDE_DOWN) return real(value, config);
    return { start: (done: (result: { finished: boolean }) => void) => (downs.at(-1)?.({ finished: false }), downs.push(done)), stop() {}, reset() {} } as never;
  }));
  await fireEvent.press(screen.getByLabelText('Remove 1'));
  await wait(10);
  await choose('Remove');
  await wait(10);
  await fireEvent.press(screen.getByText('Cancel'));
  await wait(10);
  await act(async () => downs.at(-1)!({ finished: true }));
  await wait(900);
  expect(screen.queryByTestId('select-page')).toBeNull();
  expect(screen.queryByTestId('row-Calm Down')).toBeNull();
});
