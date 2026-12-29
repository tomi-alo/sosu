// Song counts in the Mix list, the player staying while selecting, and four small faults from the review.
import { act, fireEvent, screen, within } from '@testing-library/react-native';
import { State } from 'react-native-gesture-handler';
import { fireGestureHandler, getByGestureTestId } from 'react-native-gesture-handler/jest-utils';
import { ServerError } from '../server';
import { choose, openApp, openAppFresh, press, server, wait } from '../test-utils/helpers';

afterEach(() => jest.useRealTimers());

const openMixes = () => press(screen.getByLabelText('Change Mix'));
const inCard = (words: string) => within(screen.getByTestId('card')).queryByText(words);
const select = () => press(screen.getByText('Select'));
const tap = async (title: string) => {
  await fireEvent.press(screen.getByTestId(`row-${title}`));
  await wait(10);
};
const style = (id: string) => Object.assign({}, ...[screen.getByTestId(id).props.style].flat());

test('the Mix list says how many songs each Mix holds', async () => {
  await openAppFresh();
  server.state.mixes.push({ id: 'road', name: 'Road Mix' }, { id: 'gym', name: 'Gym' });
  server.state.added.road = [server.state.songs[0]];
  await wait(4000);
  await openMixes();
  expect(inCard(`${server.state.songs.length} songs`)).toBeTruthy();
  expect(inCard('1 song')).toBeTruthy();
  expect(inCard('0 songs')).toBeTruthy();
});

test('while selecting, the player and the aux button stay, and Remove sits above both', async () => {
  await openApp();
  await select();
  await tap('Calm Down');
  expect(screen.getByTestId('mini-title')).toBeTruthy();
  expect(screen.getByText("You're on aux")).toBeTruthy();
  expect(style('remove-place').bottom).toBe(188);
});

test('with no session there is no player, so Remove sits just above the aux button', async () => {
  await openAppFresh();
  await select();
  await tap('Calm Down');
  expect(screen.getByText("I'm on aux")).toBeTruthy();
  expect(style('remove-place').bottom).toBe(104);
});

async function searchToAdd() {
  await press(screen.getByLabelText('Add songs'));
  const field = screen.getByPlaceholderText('Song or artist');
  await fireEvent.changeText(field, 'water');
  await fireEvent(field, 'submitEditing');
  await wait(900);
}

test('a second tap while the first add is still on its way is sent after it, and a repeat is not', async () => {
  await openApp();
  await searchToAdd();
  const sent: string[] = [];
  const answer: (() => void)[] = [];
  server.addSong = (_mix, to) => {
    sent.push(to);
    return new Promise((done) => answer.push(() => done({ already: false })));
  };
  await press(screen.getByLabelText('Queue water song'));
  await press(screen.getByLabelText('Add water song to Car Mix'));
  await press(screen.getByLabelText('Add water song to Car Mix'));
  expect(sent).toEqual(['queue']); // one at a time
  await act(async () => answer[0]());
  await wait(10);
  expect(sent).toEqual(['queue', 'mix']);
  await act(async () => answer[1]());
  await wait(10);
  expect(sent).toEqual(['queue', 'mix']);
});

test('holding a song and then dragging it right opens the menu without queueing it', async () => {
  await openApp();
  const before = server.state.queue.length;
  await fireEvent(screen.getByTestId('row-Calm Down'), 'longPress');
  await wait(100);
  await act(async () => {
    fireGestureHandler(getByGestureTestId('swipe-s6'), [{ state: State.BEGAN }, { state: State.ACTIVE, translationX: 0 }, { translationX: 120 }, { state: State.END, translationX: 120 }]);
  });
  await wait(900);
  expect(server.state.queue.length).toBe(before);
  expect(screen.getByTestId('card')).toBeTruthy();
});

test('a notice drops below the top bar, so X and Cancel stay free', async () => {
  await openAppFresh();
  await act(async () => void server);
  await press(screen.getByLabelText('Open menu'));
  await press(screen.getByLabelText('Sign out'));
  expect(style('notice-place').top).toBeGreaterThanOrEqual(108); // the bar ends 108 down
});

test('a removal whose answer is lost says nothing when the songs did go', async () => {
  await openAppFresh();
  const real = server.removeSongs.bind(server);
  server.removeSongs = async (ids) => {
    await real(ids);
    throw new ServerError('offline', "Couldn't reach sosu. Try again.");
  };
  await select();
  await tap('Calm Down');
  await press(screen.getByText('Remove 1'));
  await choose('Remove');
  await wait(200);
  expect(screen.queryByTestId('row-Calm Down')).toBeNull();
  expect(screen.queryByText("Couldn't reach sosu. Try again.")).toBeNull();
});

test('with no signal at all, a failed removal still says so', async () => {
  await openAppFresh();
  const lost = async () => {
    throw new ServerError('offline', "Couldn't reach sosu. Try again.");
  };
  server.removeSongs = lost;
  await select();
  await tap('Calm Down');
  await press(screen.getByText('Remove 1'));
  server.songs = lost;
  await choose('Remove');
  await wait(200);
  expect(screen.getByTestId('row-Calm Down')).toBeTruthy();
  expect(screen.getByText("Couldn't reach sosu. Try again.")).toBeTruthy();
});
