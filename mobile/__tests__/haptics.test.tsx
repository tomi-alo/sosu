// The phone buzzes when something you did works or fails, so you don't have to look while driving.
import { screen } from '@testing-library/react-native';
import * as Haptics from 'expo-haptics';
import { looked, openApp, openAppFresh, press, server } from '../test-utils/helpers';

beforeEach(() => jest.clearAllMocks());
afterEach(() => jest.useRealTimers());

test('a session that starts buzzes success', async () => {
  await openAppFresh();
  await press(screen.getByText("I'm on aux"));
  expect(Haptics.notificationAsync).not.toHaveBeenCalled(); // only asked so far
  await press(screen.getByText('Start'));
  await looked();
  expect(Haptics.notificationAsync).toHaveBeenCalledWith('success');
});

test('a tap that fails buzzes an error', async () => {
  await openApp();
  jest.spyOn(server, 'player').mockRejectedValue(new Error('no'));
  await press(screen.getByLabelText('Pause'));
  expect(Haptics.impactAsync).toHaveBeenCalledWith('light');
  expect(Haptics.notificationAsync).toHaveBeenCalledWith('error');
});
