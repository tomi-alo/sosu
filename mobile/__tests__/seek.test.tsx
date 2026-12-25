// Dragging the time bar in the player moves the song.
import { act, screen } from '@testing-library/react-native';
import { Dimensions } from 'react-native';
import { State } from 'react-native-gesture-handler';
import { fireGestureHandler, getByGestureTestId } from 'react-native-gesture-handler/jest-utils';
import { openApp, openPlayer, wait } from '../test-utils/helpers';
import { server } from '../test-utils/helpers';

beforeEach(async () => {
  await openApp();
  await openPlayer();
});
afterEach(() => jest.useRealTimers());

const half = () => (Dimensions.get('window').width - 48) / 2; // the bar, before the phone has measured it
async function dragTo(x: number, end: State = State.END) {
  await act(async () => {
    fireGestureHandler(getByGestureTestId('seek'), [{ state: State.BEGAN }, { state: State.ACTIVE, x }, { x }, { state: end, x }]);
  });
  await wait(100);
}
const seeks = () => server.state.calls.filter((c) => c.startsWith('seek'));

test('letting go jumps there once, and the bar stays put and carries on from it', async () => {
  await dragTo(half());
  expect(seeks()).toEqual(['seek 100000']);
  expect(screen.getByTestId('time-now').props.children).toBe('1:40');
  await wait(10000);
  expect(screen.getByTestId('time-now').props.children).toMatch(/^1:(49|50|51)$/);
});

test('a drag the phone takes away sends nothing', async () => {
  await dragTo(half(), State.CANCELLED);
  expect(seeks()).toEqual([]);
});

test('dragging past the end stops just short of it', async () => {
  await dragTo(half() * 5);
  expect(seeks()).toEqual(['seek 199000']);
});
