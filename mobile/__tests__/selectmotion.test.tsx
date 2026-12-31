// Select mode comes and goes like sosu's pop-ups, and All turns into None once everything is ticked.
import { act, fireEvent, screen } from '@testing-library/react-native';
import { AccessibilityInfo, Animated } from 'react-native';
import { manySongs, standInServer } from '../standIn';
import { openAppFresh, press, server, startApp, wait } from '../test-utils/helpers';

const spies: jest.SpyInstance[] = [];
// the phone's Reduce Motion is off unless a test turns it on
beforeEach(() => jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false));
afterEach(() => {
  spies.splice(0).forEach((spy) => spy.mockRestore());
  jest.useRealTimers();
});

// Tests finish every animation at once, so hold the fade-outs open to see what is on screen during one.
function holdFades() {
  const running: ((result: { finished: boolean }) => void)[] = [];
  const real = Animated.timing;
  const spy = jest.spyOn(Animated, 'timing').mockImplementation((value, config) =>
    config.toValue === 0 && config.duration === 160
      ? ({ start: (done: (result: { finished: boolean }) => void) => running.push(done), stop() {}, reset() {} } as never)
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

test('Cancel fades the whole page out before swapping it, so no hearts show under the top bar', async () => {
  await openAppFresh();
  await select();
  const finish = holdFades();
  await fireEvent.press(screen.getByText('Cancel'));
  await wait(10);
  expect(screen.getByText('Cancel')).toBeTruthy(); // still on its way out
  expect(screen.getByTestId('tick-Calm Down')).toBeTruthy(); // and the songs have not changed under it
  await finish();
  expect(screen.queryByText('Cancel')).toBeNull();
  expect(screen.queryByTestId('tick-Calm Down')).toBeNull();
  expect(screen.getByLabelText('Add songs')).toBeTruthy();
});

test('Select fades the page out before the ticks come', async () => {
  await openAppFresh();
  const finish = holdFades();
  await fireEvent.press(screen.getByText('Select'));
  await wait(10);
  expect(screen.getByLabelText('Add songs')).toBeTruthy(); // the page is still the page
  expect(screen.queryByText('Cancel')).toBeNull();
  await finish();
  expect(screen.getByText('Cancel')).toBeTruthy();
  expect(screen.queryByLabelText('Add songs')).toBeNull();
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

test('with Reduce Motion on, the bar and the button just go', async () => {
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
  await openAppFresh();
  await select();
  await tap('Calm Down');
  holdFades(); // nothing should be waiting on a fade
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
