import { act, screen } from '@testing-library/react-native';
import { ActionSheetIOS, Alert } from 'react-native';
import { choose, openAppFresh, press, server, wait } from '../test-utils/helpers';

const options = () => jest.mocked(ActionSheetIOS.showActionSheetWithOptions).mock.calls.at(-1)![0].options;
const openMenu = () => press(screen.getByLabelText('Change Mix'));
const answer = async (label: string) => {
  const buttons = jest.mocked(Alert.alert).mock.calls.at(-1)![2]!;
  await act(async () => buttons.find((b) => b.text === label)!.onPress?.());
  await wait(100);
};

async function onRoadMix() {
  await openAppFresh();
  server.state.mixes.push({ id: 'road', name: 'Road Mix' });
  await wait(4000);
  await openMenu();
  await choose('Road Mix');
  await wait(100);
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await openMenu();
}
afterEach(() => jest.useRealTimers());

test('deleting a Mix asks first, then removes it and goes back to Car Mix', async () => {
  await onRoadMix();
  await choose('Delete this Mix');
  expect(jest.mocked(Alert.alert).mock.calls.at(-1)![0]).toBe('Are you sure?');
  expect(server.state.mixes).toHaveLength(2); // asking is not deleting
  await answer('Delete');
  expect(server.state.mixes.map((m) => m.name)).toEqual(['Car Mix']);
  expect(screen.getByTestId('mix-name').props.children).toBe('Car Mix');
});

test('saying no keeps the Mix', async () => {
  await onRoadMix();
  await choose('Delete this Mix');
  await answer('Cancel');
  expect(server.state.mixes).toHaveLength(2);
});

test('Car Mix cannot be deleted', async () => {
  await openAppFresh();
  await openMenu();
  expect(options()).not.toContain('Delete this Mix');
});

test('a Mix deleted on the other phone does not stay on screen', async () => {
  await onRoadMix();
  server.state.mixes = server.state.mixes.filter((m) => m.id !== 'road');
  await wait(4000);
  await openMenu();
  expect(options()).not.toContain('Delete this Mix'); // it is on Car Mix, not on a ghost of Road
});
