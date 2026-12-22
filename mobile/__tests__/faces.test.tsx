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

test('a photo lands on the face you tapped and not the other one', async () => {
  pick().mockResolvedValueOnce(picked);
  await press(face('Her'));
  expect(photoIn('Her')!.props.source.uri).toMatch(/^file:\/\/app\/herPhoto-/);
  expect(photoIn('Tomi')).toBeNull();
  expect(screen.queryByTestId('cover-photo')).toBeNull(); // and not on the big photo
  expect(screen.queryByTestId('top-photo')).toBeNull(); // the circle at the top is yours, not hers
});

test('your photo also shows at the top, and is still there after reopening', async () => {
  pick().mockResolvedValueOnce(picked);
  await press(face('Tomi'));
  await reopenApp();
  expect(photoIn('Tomi')!.props.source.uri).toMatch(/myPhoto-/);
  expect(screen.getByTestId('top-photo').props.source.uri).toMatch(/myPhoto-/);
});

test('cancelling the picker keeps the photo you had', async () => {
  pick().mockResolvedValueOnce(picked);
  await press(face('Tomi'));
  const before = photoIn('Tomi')!.props.source;
  pick().mockResolvedValueOnce({ canceled: true, assets: null } as never);
  await press(face('Tomi'));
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
