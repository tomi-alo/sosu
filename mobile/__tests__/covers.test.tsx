// Covers: on the playlists you can import, and on your Mixes.
import { screen, within } from '@testing-library/react-native';
import { standInServer } from '../standIn';
import { press, startApp, wait } from '../test-utils/helpers';

afterEach(() => jest.useRealTimers());

async function openPlaylists() {
  const fake = standInServer();
  fake.playlists = async () => [{ id: 'p1', name: 'Drive', songs: 2, image: 'https://art/drive.jpg' }, { id: 'p2', name: 'Gym', songs: 3 }];
  jest.useFakeTimers();
  await startApp(fake);
  await press(screen.getByLabelText('Open menu'));
  await press(screen.getByLabelText('Our playlists'));
}

test('a playlist shows its cover, and one without keeps the placeholder', async () => {
  await openPlaylists();
  expect(screen.getByTestId('playlist-cover-p1').props.source).toEqual({ uri: 'https://art/drive.jpg' });
  expect(screen.queryByTestId('playlist-cover-p2')).toBeNull();
});

test('each playlist row has an arrow, inside the part that opens it', async () => {
  await openPlaylists();
  expect(within(screen.getByLabelText('Open Drive')).getByTestId('arrow-p1')).toBeTruthy();
  expect(within(screen.getByLabelText('Open Gym')).getByTestId('arrow-p2')).toBeTruthy();
});

async function openMixes(mixes: { id: string; name: string; photoPath?: string }[]) {
  const fake = standInServer();
  fake.state.mixes = mixes;
  jest.useFakeTimers();
  await startApp(fake);
  await wait(100);
}
const card = () => within(screen.getByTestId('card'));
const mixRow = (name: string) => within(card().getByLabelText(new RegExp(`^${name},`)));

test('Your Mixes shows each shared photo, and the two circles for a Mix without one', async () => {
  await openMixes([{ id: 'mix', name: 'Car Mix' }, { id: 'road', name: 'Road Mix', photoPath: 'road/1.jpg' }]);
  await press(screen.getByLabelText('Change Mix'));
  expect(mixRow('Road Mix').getByTestId('mix-art').props.source).toEqual({ uri: 'https://photos.test/road/1.jpg' });
  expect(mixRow('Road Mix').queryByTestId('default-cover')).toBeNull();
  expect(mixRow('Car Mix').getByTestId('default-cover')).toBeTruthy();
  expect(mixRow('Car Mix').queryByTestId('mix-art')).toBeNull();
});

test('a Mix with no photo shows the two circles, and still says it takes any photo', async () => {
  await openMixes([{ id: 'mix', name: 'Car Mix' }]);
  const cover = within(screen.getByTestId('cover'));
  expect(cover.getByTestId('default-cover')).toBeTruthy();
  expect(cover.getByText('add any photo')).toBeTruthy();
});

test('a Mix with a photo shows it, not the circles', async () => {
  await openMixes([{ id: 'mix', name: 'Car Mix', photoPath: 'mix/1.jpg' }]);
  expect(screen.getByTestId('cover-photo')).toBeTruthy();
  expect(within(screen.getByTestId('cover')).queryByTestId('default-cover')).toBeNull();
});
