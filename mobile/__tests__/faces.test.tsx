// Under "Car Mix": your two faces instead of names, the Add button and the shuffle colour.
import { screen, within } from '@testing-library/react-native';
import * as ImagePicker from 'expo-image-picker';
import { Alert, StyleSheet } from 'react-native';
import { openAppFresh, press, reopenApp } from '../test-utils/helpers';

beforeEach(openAppFresh);
afterEach(() => jest.useRealTimers());

const face = (name: string) => screen.getByLabelText(`${name}'s photo`);
const photoIn = (name: string) => within(face(name)).queryByTestId('face-photo');
const pick = () => jest.mocked(ImagePicker.launchImageLibraryAsync);
const picked = { canceled: false, assets: [{ uri: 'file://cache/me.jpg' }] } as never;

test('two faces stand in for the written names, initials until there is a photo', async () => {
  expect(screen.queryByText(/Tomi.*and.*Her/)).toBeNull();
  expect(within(face('Tomi')).getByText('T')).toBeTruthy();
  expect(within(face('Her')).getByText('H')).toBeTruthy();
});

async function changeMyPhoto() {
  await press(screen.getByLabelText('Open menu'));
  await press(screen.getByLabelText('Change your photo'));
  await press(screen.getByLabelText('Close menu'));
}

test('tapping a face beside Car Mix changes nothing', async () => {
  await press(face('Her'));
  await press(face('Tomi'));
  expect(pick()).not.toHaveBeenCalled();
});

test('your photo lands on your face and the top circle, not hers, and survives reopening', async () => {
  pick().mockResolvedValueOnce(picked);
  await changeMyPhoto();
  await reopenApp();
  expect(photoIn('Tomi')!.props.source.uri).toMatch(/^file:\/\/app\/myPhoto-/);
  expect(screen.getByTestId('top-photo').props.source.uri).toMatch(/myPhoto-/);
  expect(photoIn('Her')).toBeNull();
});

test('cancelling the picker keeps the photo you had', async () => {
  pick().mockResolvedValueOnce(picked);
  await changeMyPhoto();
  const before = photoIn('Tomi')!.props.source;
  pick().mockResolvedValueOnce({ canceled: true, assets: null } as never);
  await changeMyPhoto();
  expect(photoIn('Tomi')!.props.source).toEqual(before);
});

const dot = () => screen.queryByTestId('shuffle-dot');
test.each([
  [0.1, '#f5943a'],
  [0.9, '#8ad4f5'],
])('shuffle lights up orange or blue by chance (%s)', async (chance, colour) => {
  jest.spyOn(Math, 'random').mockReturnValue(chance);
  expect(dot()).toBeNull();
  await press(screen.getByLabelText('Turn shuffle on'));
  expect(StyleSheet.flatten(dot()!.props.style).backgroundColor).toBe(colour);
  await press(screen.getByLabelText('Turn shuffle off'));
  expect(dot()).toBeNull();
});

test('Add says search is not built yet instead of doing nothing', async () => {
  await press(screen.getByLabelText('Add songs'));
  expect(Alert.alert).toHaveBeenCalledWith('Search is coming next');
});
