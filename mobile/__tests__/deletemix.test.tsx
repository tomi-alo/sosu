import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, screen } from '@testing-library/react-native';
import { Alert } from 'react-native';
import { standInServer } from '../standIn';
import { choose, openAppFresh, press, server, startApp, wait } from '../test-utils/helpers';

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

const deleteShown = async () => {
  await openMenu();
  await choose('Delete this Mix');
  await answer('Delete');
};
const otherPhoneDeletesAll = async () => {
  server.state.mixes = [];
  await wait(5000);
};

test('Car Mix can be deleted, and another Mix takes its place', async () => {
  await openAppFresh();
  server.state.mixes.push({ id: 'road', name: 'Road Mix' });
  await wait(4000);
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await deleteShown();
  expect(screen.getByTestId('mix-name').props.children).toBe('Road Mix');
});

test('deleting the last Mix offers to make one, with nothing to play or host', async () => {
  await openAppFresh();
  await deleteShown();
  expect(screen.getByText('No Mixes yet')).toBeTruthy();
  expect(screen.getByText('Make a Mix')).toBeTruthy();
  expect(screen.queryByText("I'm on aux")).toBeNull();
  expect(screen.queryByLabelText('Add songs')).toBeNull();
});

test('Make a Mix asks for a name and shows the new Mix', async () => {
  await openAppFresh();
  await otherPhoneDeletesAll();
  const prompt = jest.spyOn(Alert, 'prompt').mockImplementation(() => {});
  await press(screen.getByText('Make a Mix'));
  const done = prompt.mock.calls.at(-1)![2] as (name: string) => void;
  await act(async () => done('Road Mix'));
  await wait(1000);
  expect(screen.getByTestId('mix-name').props.children).toBe('Road Mix');
  expect(screen.queryByText('No Mixes yet')).toBeNull();
});

test('a phone opened when there are no Mixes shows the same screen', async () => {
  await AsyncStorage.clear();
  const fake = standInServer();
  fake.state.mixes = [];
  await startApp(fake);
  await wait(1000);
  expect(screen.getByText('No Mixes yet')).toBeTruthy();
});

test('no signal is not mistaken for having no Mixes', async () => {
  await AsyncStorage.clear();
  const fake = standInServer();
  fake.mixes = async () => Promise.reject(new Error("Couldn't reach sosu. Try again."));
  await startApp(fake);
  await wait(5000);
  expect(screen.queryByText('No Mixes yet')).toBeNull();
  expect(screen.getByText('Try again')).toBeTruthy();
});

test('the other phone deleting every Mix closes what was open', async () => {
  await openAppFresh();
  await press(screen.getByLabelText('Add songs'));
  await otherPhoneDeletesAll();
  expect(screen.queryByPlaceholderText('Song or artist')).toBeNull();
  expect(screen.getByText('No Mixes yet')).toBeTruthy();
});

test('a new Mix does not inherit the old words kept on this phone', async () => {
  await AsyncStorage.clear();
  await AsyncStorage.setItem('description', 'old words');
  await startApp(standInServer());
  await wait(1000);
  expect(screen.getByText('old words')).toBeTruthy();
  await otherPhoneDeletesAll();
  server.state.mixes = [{ id: 'new', name: 'Car Mix' }];
  await wait(5000);
  expect(screen.queryByText('old words')).toBeNull();
});

test('a Mix deleted on the other phone does not stay on screen', async () => {
  await onRoadMix();
  server.state.mixes = server.state.mixes.filter((m) => m.id !== 'road');
  await wait(4000);
  expect(screen.getByTestId('mix-name').props.children).toBe('Car Mix'); // not a ghost of Road
});

const otherPhoneDeletesRoad = async () => {
  server.state.mixes = server.state.mixes.filter((m) => m.id !== 'road');
  await wait(5000);
  await wait(500); // and for what closes to slide away
};

test('words being written for a deleted Mix are not saved onto another', async () => {
  await onRoadMix();
  await press(screen.getByLabelText('Edit description'));
  await fireEvent.changeText(screen.getByLabelText('Description'), 'for the road');
  await otherPhoneDeletesRoad();
  expect(screen.queryByLabelText('Description')).toBeNull();
});

test('a save that fails because the Mix went does not reopen the box over another', async () => {
  await onRoadMix();
  await press(screen.getByLabelText('Edit description'));
  await fireEvent.changeText(screen.getByLabelText('Description'), 'for the road');
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  server.describeMix = async () => Promise.reject(new Error('That Mix is gone.'));
  server.state.mixes = server.state.mixes.filter((m) => m.id !== 'road');
  await press(screen.getByLabelText('Save description'));
  await wait(1000);
  expect(screen.queryByLabelText('Description')).toBeNull();
});

test('adding songs to a deleted Mix closes, so they cannot land in another', async () => {
  await onRoadMix();
  await press(screen.getByLabelText('Add songs'));
  await otherPhoneDeletesRoad();
  expect(screen.queryByPlaceholderText('Song or artist')).toBeNull();
});

test('"Start a session?" for a deleted Mix is taken back', async () => {
  await onRoadMix();
  await press(screen.getByText("I'm on aux"));
  expect(screen.getByText('Start a session?')).toBeTruthy();
  await otherPhoneDeletesRoad();
  expect(screen.queryByText('Start a session?')).toBeNull();
});

test('"Our playlists" closes when there is no Mix to add to', async () => {
  await openAppFresh();
  await press(screen.getByLabelText('Open menu'));
  await press(screen.getByLabelText('Our playlists'));
  await otherPhoneDeletesAll();
  expect(screen.queryByText('Our playlists')).toBeNull();
});

test('a slow connection still loads, and never claims the Mix is empty', async () => {
  await AsyncStorage.clear();
  const fake = standInServer();
  const quick = fake.mixes;
  fake.mixes = () => new Promise((done) => setTimeout(() => done(quick()), 4000));
  await startApp(fake);
  for (let second = 0; second < 12; second++) {
    await wait(1000);
    expect(screen.queryByText('No songs yet')).toBeNull();
  }
  expect(screen.getByTestId('mix-name').props.children).toBe('Car Mix');
  expect(screen.getByTestId('row-Great Guy')).toBeTruthy();
});

test('a new Mix made just after the last one went shows none of its songs', async () => {
  await openAppFresh();
  const prompt = jest.spyOn(Alert, 'prompt').mockImplementation(() => {});
  await press(screen.getByLabelText('Change Mix'));
  server.state.mixes = [];
  await choose('New Mix…');
  const done = prompt.mock.calls.at(-1)![2] as (name: string) => void;
  await act(async () => done('Fresh'));
  await wait(500);
  expect(screen.getByTestId('mix-name').props.children).toBe('Fresh');
  expect(screen.queryByTestId('row-Great Guy')).toBeNull();
});

test('no name is made up before the Mixes have loaded', async () => {
  await AsyncStorage.clear();
  const fake = standInServer();
  fake.mixes = () => new Promise(() => {});
  await startApp(fake);
  await wait(1000);
  expect(screen.queryByText('Car Mix')).toBeNull();
});

test('with no Mixes, the two of you are on the screen with a line about what to do', async () => {
  await openAppFresh();
  await otherPhoneDeletesAll();
  expect(screen.getByText('Make one and put both your songs in it.')).toBeTruthy();
  expect(screen.getByLabelText("Tomi's photo")).toBeTruthy();
  expect(screen.getByLabelText("Her's photo")).toBeTruthy();
});
