// Under "Car Mix": your two faces instead of names, and the Add button.
import { screen, within } from '@testing-library/react-native';
import * as ImagePicker from 'expo-image-picker';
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

test('Add opens search', async () => {
  await press(screen.getByLabelText('Add songs'));
  expect(screen.getByPlaceholderText('Song or artist')).toBeTruthy();
});

test('the picture you give them lands on their face only, and survives reopening', async () => {
  pick().mockResolvedValueOnce(picked);
  await press(screen.getByLabelText('Open menu'));
  await press(screen.getByLabelText("Change Her's photo"));
  await press(screen.getByLabelText('Close menu'));
  await reopenApp();
  expect(photoIn('Her')!.props.source.uri).toMatch(/^file:\/\/app\/herPhoto-/);
  expect(photoIn('Tomi')).toBeNull();
  expect(screen.queryByTestId('top-photo')).toBeNull();
});
