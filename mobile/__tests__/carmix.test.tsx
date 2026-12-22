// The Car Mix page: nothing starts by itself, Play, Shuffle and the description.
import { fireEvent, screen } from '@testing-library/react-native';
import { miniTitle, openAppFresh, openPlayer, openQueue, playerTitle, press, reopenApp, swipe, wait } from '../test-utils/helpers';

beforeEach(openAppFresh);
afterEach(() => jest.useRealTimers());

const play = () => press(screen.getByLabelText('Play Car Mix'));
const marks = () => screen.queryAllByLabelText(/^(Playing|Paused)$/);

async function emptyQueue() {
  await openQueue();
  while (screen.queryAllByLabelText('Remove').length) await press(screen.getAllByLabelText('Remove')[0]);
  await swipe('queue-swipe', 300); // back to the player
}

test('opening the app starts nothing, however long it sits', async () => {
  await wait(202000);
  expect(screen.queryByTestId('mini-title')).toBeNull();
  expect(marks()).toHaveLength(0);
});

test('Play starts the first song, then the same button pauses it', async () => {
  await play();
  expect(miniTitle()).toBe('Great Guy');
  expect(marks()[0].props.accessibilityLabel).toBe('Playing');
  await press(screen.getByLabelText('Pause Car Mix'));
  expect(marks()[0].props.accessibilityLabel).toBe('Paused');
  await play();
  expect(miniTitle()).toBe('Great Guy'); // carries on, does not start over with another song
});

test('a song tapped first has nothing before it', async () => {
  await press(screen.getAllByText('Calm Down')[0]);
  await openPlayer();
  await press(screen.getByLabelText('Previous'));
  expect(playerTitle()).toBe('Calm Down');
});

async function nineMore() {
  const heard = [playerTitle()];
  for (let i = 0; i < 9; i++) {
    await press(screen.getByLabelText('Next'));
    heard.push(playerTitle());
  }
  return heard;
}

test('Shuffle mixes the order and still plays every song once', async () => {
  jest.spyOn(Math, 'random').mockReturnValue(0);
  await press(screen.getByLabelText('Turn shuffle on'));
  expect(screen.queryByTestId('mini-title')).toBeNull(); // shuffle alone starts nothing
  await play();
  await emptyQueue();
  const heard = await nineMore();
  expect(new Set(heard).size).toBe(10);
  expect(heard.slice(0, 3)).not.toEqual(['Great Guy', 'Dance For You', 'Essence']);
});

test('turning Shuffle on in the middle of a song does not bring back the same song early', async () => {
  jest.spyOn(Math, 'random').mockReturnValue(0.5);
  await press(screen.getAllByText('Peru')[0]);
  await press(screen.getByLabelText('Turn shuffle on'));
  await emptyQueue();
  expect(new Set(await nineMore()).size).toBe(10);
});

test('the description is still there after closing and opening the app', async () => {
  await fireEvent.changeText(screen.getByPlaceholderText('Add a description'), 'songs for the drive');
  await reopenApp();
  expect(screen.getByDisplayValue('songs for the drive')).toBeTruthy();
});
