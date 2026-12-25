// A rightward swipe leaves where you are: the playlists page goes back to the menu, the menu shuts.
import { act, screen } from '@testing-library/react-native';
import { State } from 'react-native-gesture-handler';
import { fireGestureHandler, getByGestureTestId } from 'react-native-gesture-handler/jest-utils';
import { openAppFresh, press, wait } from '../test-utils/helpers';

beforeEach(async () => {
  await openAppFresh();
  await press(screen.getByLabelText('Open menu'));
});
afterEach(() => jest.useRealTimers());

async function swipeAway(id: string, x: number) {
  await act(async () => {
    fireGestureHandler(getByGestureTestId(id), [{ state: State.BEGAN }, { state: State.ACTIVE, translationX: 0 }, { translationX: x }, { state: State.END, translationX: x }]);
  });
  await wait(900);
}

test('swiping the menu to the right shuts it', async () => {
  await swipeAway('menu-swipe', 120);
  expect(screen.queryByText('Appearance')).toBeNull();
});

test('swiping the playlists page to the right goes back to the menu, not out', async () => {
  await press(screen.getByLabelText('Our playlists'));
  await swipeAway('lists-swipe', 120);
  expect(screen.getByText('Appearance')).toBeTruthy();
});

test('a small swipe leaves you where you are', async () => {
  await swipeAway('menu-swipe', 30);
  expect(screen.getByText('Appearance')).toBeTruthy();
});
