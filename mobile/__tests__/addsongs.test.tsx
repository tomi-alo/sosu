import { act, fireEvent, screen } from '@testing-library/react-native';
import { State } from 'react-native-gesture-handler';
import { fireGestureHandler, getByGestureTestId } from 'react-native-gesture-handler/jest-utils';
import { openAppFresh, press, wait } from '../test-utils/helpers';

const field = () => screen.queryByPlaceholderText('Song or artist');

async function open() {
  await openAppFresh();
  await press(screen.getByLabelText('Add songs'));
}
// a finger dragging the top of the page down and letting go
async function pullDown(y: number) {
  await act(async () => {
    fireGestureHandler(getByGestureTestId('add-swipe'), [{ state: State.BEGAN }, { state: State.ACTIVE, translationY: 0 }, { translationY: y }, { state: State.END, translationY: y, velocityY: 0 }]);
  });
  await wait(900);
}

test('pulling the top of the page down closes adding songs, and a small pull does not', async () => {
  await open();
  await pullDown(40);
  expect(field()).toBeTruthy();
  await pullDown(200);
  expect(field()).toBeNull();
});

test('it opens again after being pulled away', async () => {
  await open();
  await pullDown(200);
  await press(screen.getByLabelText('Add songs'));
  expect(field()).toBeTruthy();
});

test('the words can be cleared in one tap', async () => {
  await open();
  expect(screen.queryByLabelText('Clear search')).toBeNull();
  await fireEvent.changeText(field()!, 'water');
  await press(screen.getByLabelText('Clear search'));
  expect(field()!.props.value).toBe('');
});
