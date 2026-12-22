// The "I'm on aux" button says who has the music, and asks before ending or taking it.
import { act, render, screen } from '@testing-library/react-native';
import { Alert } from 'react-native';
import App from '../App';
import { openApp, press } from '../test-utils/helpers';

afterEach(() => jest.useRealTimers());

test('tapping it puts you on aux, and ending asks first', async () => {
  await openApp();
  await press(screen.getByText("I'm on aux"));
  await press(screen.getByText("You're on aux"));
  await press(screen.getByText('Keep going'));
  expect(screen.getByText("You're on aux")).toBeTruthy();
  await press(screen.getByText("You're on aux"));
  expect(screen.getByText('End the session?')).toBeTruthy();
  await press(screen.getByText('End session'));
  expect(screen.getByText("I'm on aux")).toBeTruthy();
  expect(screen.queryByText('End the session?')).toBeNull();
});

test('when she is on aux, nothing changes until you say take over', async () => {
  jest.useFakeTimers();
  await render(<App auxAtStart="her" />);
  await press(screen.getByText('Her is on aux'));
  expect(screen.getByText('Take over?')).toBeTruthy();
  await press(screen.getByText('Not now'));
  expect(screen.getByText('Her is on aux')).toBeTruthy();
  await press(screen.getByText('Her is on aux'));
  await press(screen.getByText('Take over'));
  expect(screen.getByText("You're on aux")).toBeTruthy();
});

const open = async (props: object) => {
  jest.useFakeTimers();
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await render(<App {...props} />);
};
const drive = (over: object = {}) => ({ start: jest.fn(async () => {}), end: jest.fn(async () => {}), ...over });

test('on her phone the button never offers what only Tomi can do', async () => {
  const calls = drive();
  await open({ canHost: false, drive: calls });
  await press(screen.getByText("I'm on aux"));
  expect(Alert.alert).toHaveBeenCalledWith('Only Tomi can start the music for now.');
  expect(screen.queryByText("You're on aux")).toBeNull();
  expect(calls.start).not.toHaveBeenCalled();
});

test('on her phone, tapping while he is on aux offers no take over', async () => {
  await open({ canHost: false, auxAtStart: 'her' });
  await press(screen.getByText('Her is on aux'));
  expect(screen.queryByText('Take over?')).toBeNull();
});

test('it says Starting until the music really starts, and a second tap does nothing', async () => {
  let done = () => {};
  const calls = drive({ start: jest.fn(() => new Promise<void>((resolve) => (done = resolve))) });
  await open({ drive: calls });
  await press(screen.getByText("I'm on aux"));
  expect(screen.queryByText("You're on aux")).toBeNull();
  await press(screen.getByText('Starting…'));
  expect(calls.start).toHaveBeenCalledTimes(1);
  await act(async () => done());
  expect(screen.getByText("You're on aux")).toBeTruthy();
});

test('when starting fails you are told why and are not on aux', async () => {
  await open({ drive: drive({ start: jest.fn(async () => { throw new Error('Open Spotify, then try again.'); }) }) });
  await press(screen.getByText("I'm on aux"));
  expect(Alert.alert).toHaveBeenCalledWith('Open Spotify, then try again.');
  expect(screen.getByText("I'm on aux")).toBeTruthy();
});

test('ending the session pauses the music', async () => {
  const calls = drive();
  await open({ drive: calls });
  await press(screen.getByLabelText('Play Car Mix'));
  await press(screen.getByText("I'm on aux"));
  await press(screen.getByText("You're on aux"));
  await press(screen.getByText('End session'));
  expect(calls.end).toHaveBeenCalled();
  expect(screen.getByLabelText('Play Car Mix')).toBeTruthy();
});
