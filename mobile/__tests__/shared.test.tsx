// A Mix's description and photo: saved on the server, so both phones show the same.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { fireEvent, screen } from '@testing-library/react-native';
import * as ImagePicker from 'expo-image-picker';
import { openApp, press, reopenApp, server, wait } from '../test-utils/helpers';

beforeEach(openApp);
afterEach(() => jest.useRealTimers());

const theirs = () => server.state.mixes[0];
const pick = (uri: string) => jest.mocked(ImagePicker.launchImageLibraryAsync).mockResolvedValueOnce({ canceled: false, assets: [{ uri }] } as never);

async function type(words: string) {
  await press(screen.getByLabelText('Edit description'));
  await fireEvent.changeText(screen.getByLabelText('Description'), words);
}

test('the check saves the description for both of us', async () => {
  await type('our drive songs');
  expect(theirs().description).toBeUndefined(); // nothing goes while you are still typing
  await press(screen.getByLabelText('Save description'));
  expect(theirs().description).toBe('our drive songs');
  expect(screen.queryByLabelText('Description')).toBeNull();
  expect(screen.getByText('our drive songs')).toBeTruthy();
});

test('tapping outside the box keeps the old words', async () => {
  await type('oops');
  await press(screen.getByLabelText('Stop editing'));
  expect(screen.queryByText('oops')).toBeNull();
  expect(theirs().description).toBeUndefined();
});

test('what the other phone wrote shows up on its own', async () => {
  theirs().description = 'from her phone';
  await wait(6000);
  expect(screen.getByText('from her phone')).toBeTruthy();
});

test('a description written before sharing still shows, and clearing it does not bring it back', async () => {
  await AsyncStorage.setItem('description', 'old words');
  await reopenApp();
  expect(screen.getByText('old words')).toBeTruthy();
  await type('');
  await press(screen.getByLabelText('Save description'));
  await reopenApp();
  expect(screen.queryByText('old words')).toBeNull();
});

test('a chosen photo goes up for both of us', async () => {
  pick('file://us.jpg');
  await press(screen.getByTestId('cover'));
  expect(theirs().photoPath).toBeTruthy();
  expect(screen.getByTestId('cover-photo').props.source.uri).toMatch(/mix-cover-/);
});

test('the photo the other phone chose shows up on its own', async () => {
  theirs().photoPath = 'mix/theirs.jpg';
  await wait(6000);
  expect(screen.getByTestId('cover-photo').props.source.uri).toContain('theirs.jpg');
});

test('words that could not be saved are still in the box', async () => {
  server.describeMix = async () => {
    throw new Error("Couldn't reach sosu. Try again.");
  };
  await type('our drive songs');
  await press(screen.getByLabelText('Save description'));
  expect(screen.getByLabelText('Description').props.value).toBe('our drive songs');
});
