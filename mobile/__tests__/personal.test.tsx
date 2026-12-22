// The queue page, names, the photo and the theme.
import { screen, fireEvent } from '@testing-library/react-native';
import * as ImagePicker from 'expo-image-picker';
import { ActionSheetIOS, Alert, StyleSheet } from 'react-native';
import { choose, miniTitle, openApp, openPlayer, openQueue, press, reopenApp, wait } from '../test-utils/helpers';

beforeEach(openApp);
afterEach(() => jest.useRealTimers());

test('the queue page has the circle and the list together', async () => {
  await openQueue();
  expect(screen.getByLabelText('Spin to browse the queue')).toBeTruthy();
  expect(screen.getAllByLabelText('Drag to reorder')).toHaveLength(4);
});

test('an empty queue still shows the playing song in the middle', async () => {
  await openQueue();
  while (screen.queryAllByLabelText('Remove').length) await press(screen.getAllByLabelText('Remove')[0]);
  expect(screen.getByTestId('circle-caption').props.children).toBe('Great Guy is playing, nothing queued');
  expect(screen.getByTestId('circle-centre-art')).toBeTruthy();
  expect(screen.queryByTestId('circle-place')).toBeNull();
});

async function rename(mine: string, hers: string) {
  const answers = [mine, hers];
  jest.spyOn(Alert, 'prompt').mockImplementation((_t, _m, done) => (done as (name: string) => void)(answers.shift()!));
  await press(screen.getByLabelText('Open menu'));
  await press(screen.getByLabelText('Change your name'));
  await press(screen.getByLabelText("Change Her's name"));
  await press(screen.getByLabelText('Close menu'));
}

test('new names show on the page and on the player, with just the name', async () => {
  await rename('Bo', 'Alexandria');
  expect(screen.getByLabelText("Bo's photo")).toBeTruthy();
  expect(screen.getByLabelText("Alexandria's photo")).toBeTruthy();
  await openPlayer();
  const headline = screen.getByTestId('player-picker');
  expect(headline.props.children).toBe('Bo');
  expect(StyleSheet.flatten(headline.props.style).color).toBe('#f5943a');
  await press(screen.getByLabelText('Next')); // a song she added
  expect(screen.getByTestId('player-picker').props.children).toBe('Alexandria');
  expect(StyleSheet.flatten(screen.getByTestId('player-picker').props.style).color).toBe('#8ad4f5');
});

test('the theme switches this phone only: nothing is sent anywhere', async () => {
  const calls = jest.mocked(global.fetch).mock.calls.length;
  await press(screen.getByLabelText('Open menu'));
  await press(screen.getByLabelText('Light'));
  expect(jest.mocked(global.fetch).mock.calls.length).toBe(calls);
});

test('a chosen photo shows, and cancelling keeps the old one', async () => {
  const pick = jest.mocked(ImagePicker.launchImageLibraryAsync);
  pick.mockResolvedValueOnce({ canceled: false, assets: [{ uri: 'file://us.jpg' }] } as never);
  await press(screen.getByText('Add a photo of you two'));
  const shown = screen.getByTestId('cover-photo').props.source;
  expect(shown.uri).toMatch(/mix-cover-/);
  pick.mockResolvedValueOnce({ canceled: true, assets: null } as never);
  await press(screen.getByTestId('cover-photo'));
  expect(screen.getByTestId('cover-photo').props.source).toEqual(shown);
});

test('names are still there after closing and opening the app', async () => {
  await rename('Bo', 'Alexandria');
  await reopenApp();
  expect(screen.getByLabelText("Bo's photo")).toBeTruthy();
  expect(screen.getByLabelText("Alexandria's photo")).toBeTruthy();
});

test('the photo is still there after closing and opening the app', async () => {
  jest.mocked(ImagePicker.launchImageLibraryAsync).mockResolvedValueOnce({ canceled: false, assets: [{ uri: 'file://cache/us.jpg' }] } as never);
  await press(screen.getByText('Add a photo of you two'));
  await reopenApp();
  // the app's own copy, not the picker's temporary file
  expect(screen.getByTestId('cover-photo').props.source.uri).toMatch(/^file:\/\/app\/mix-cover-/);
});

test('a song can be added to a new Mix from the hold menu', async () => {
  jest.spyOn(Alert, 'prompt').mockImplementation((_t, _m, done) => (done as (name: string) => void)('Road Trip'));
  await fireEvent(screen.getAllByText('Peru')[0], 'longPress');
  await choose('Add to another Mix');
  await choose('New Mix…');
  await wait(10);
  expect(Alert.alert).toHaveBeenCalledWith('Added to Road Trip');
  expect(miniTitle()).toBe('Great Guy');
  await fireEvent(screen.getAllByText('Peru')[0], 'longPress');
  await choose('Add to another Mix');
  expect(jest.mocked(ActionSheetIOS.showActionSheetWithOptions).mock.calls.at(-1)![0].options).toContain('Road Trip');
});
