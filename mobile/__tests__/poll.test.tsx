// What the other phone does shows up without reopening the app.
import { fireEvent, screen } from '@testing-library/react-native';
import { looked, openAppFresh, press, server, wait } from '../test-utils/helpers';

afterEach(() => jest.useRealTimers());

test('songs the other phone adds and removes show while the app is open', async () => {
  await openAppFresh();
  const theirs = { ...server.state.songs[0], id: 'new', trackId: 'new', title: 'Their New One' };
  server.state.songs = [...server.state.songs.filter((song) => song.id !== 's6'), theirs];
  await wait(15000);
  expect(screen.getByText('Their New One')).toBeTruthy();
  expect(screen.queryByTestId('row-Calm Down')).toBeNull();
});

test('the other phone removing every song leaves an empty Mix', async () => {
  await openAppFresh();
  server.state.songs = [];
  await wait(15000);
  expect(screen.getByText('No songs yet')).toBeTruthy();
});

test('shuffle tapped before a session does not stay stuck on your own tap', async () => {
  await openAppFresh();
  await fireEvent.press(screen.getByLabelText('Turn shuffle on'));
  await wait(100);
  expect(screen.getByTestId('shuffle-lit')).toBeTruthy();
  await press(screen.getByText("I'm on aux"));
  await press(screen.getByText('Start'));
  await looked();
  expect(screen.getByTestId('shuffle-lit')).toBeTruthy();
  server.state.drive!.shuffle = false; // the other phone turned it off
  await wait(4000);
  expect(screen.queryByTestId('shuffle-lit')).toBeNull();
});
