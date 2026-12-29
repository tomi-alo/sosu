// Tapping a face shows only that person's songs.
import { fireEvent, screen } from '@testing-library/react-native';
import { AccessibilityInfo, Animated } from 'react-native';
import { manySongs, standInServer } from '../standIn';
import { openAppFresh, press, server, startApp, wait } from '../test-utils/helpers';

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

const face = (name: string) => screen.getByLabelText(`Show ${name}'s songs`);
const row = (title: string) => screen.queryByTestId(`row-${title}`);
const rows = () => screen.queryAllByTestId(/^row-/).length;

test('a face shows only that person, and a second tap brings everyone back', async () => {
  await openAppFresh();
  const all = rows();
  const tomis = server.state.songs.filter((song) => song.ownerId === 'tomi');
  const hers = server.state.songs.filter((song) => song.ownerId === 'her');
  await press(face('Tomi'));
  expect(screen.getByText("Tomi's songs")).toBeTruthy();
  expect(rows()).toBe(tomis.length);
  expect(row(hers[0].title)).toBeNull();
  expect(face('Tomi').props.accessibilityState).toEqual({ selected: true });
  await press(face('Her'));
  expect(rows()).toBe(hers.length);
  expect(row(tomis[0].title)).toBeNull();
  await press(face('Her'));
  expect(rows()).toBe(all);
});

test('All, in Select, takes only the songs you can see, and says whose they are', async () => {
  await openAppFresh();
  const tomis = server.state.songs.filter((song) => song.ownerId === 'tomi').length;
  await press(face('Tomi'));
  await press(screen.getByText('Select'));
  expect(screen.getByText("Car Mix · Tomi's")).toBeTruthy();
  await press(screen.getByText('All'));
  expect(screen.getByText(`${tomis} selected`)).toBeTruthy();
});

test('a person with no songs here is said so', async () => {
  await startApp(standInServer({ songs: manySongs(3).map((song) => ({ ...song, ownerId: 'tomi' })) }));
  await press(face('Her'));
  expect(rows()).toBe(0);
  expect(screen.getByText('No songs from Her here yet')).toBeTruthy();
});

// the pretend phone does not run these animations, so ask whether one was started
const slides = () => jest.spyOn(Animated, 'timing');
const settled = expect.objectContaining({ toValue: 1, duration: 260 });

test('a switch settles the list in, and opening the Mix does not', async () => {
  const started = slides();
  await openAppFresh();
  await wait(2000);
  expect(started).not.toHaveBeenCalledWith(expect.anything(), settled);
  await press(face('Tomi'));
  expect(started).toHaveBeenCalledWith(expect.anything(), settled);
});

test('with Reduce Motion on, the list just changes', async () => {
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
  const started = slides();
  await openAppFresh();
  await press(face('Tomi'));
  expect(started).not.toHaveBeenCalledWith(expect.anything(), settled);
});

test('tapping one face and then the other quickly ends on the second', async () => {
  await openAppFresh();
  await fireEvent.press(face('Tomi'));
  await fireEvent.press(face('Her'));
  await wait(900);
  expect(rows()).toBe(server.state.songs.filter((song) => song.ownerId === 'her').length);
});
