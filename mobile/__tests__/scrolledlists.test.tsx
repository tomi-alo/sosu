// Rows you scroll past stay still: a finger landing on one to scroll changes nothing, and a tap only fades it.
import { act, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { openAppFresh, press, server, wait } from '../test-utils/helpers';

afterEach(() => jest.useRealTimers());

const ourPlaylists = async () => {
  await press(screen.getByLabelText('Open menu'));
  await press(screen.getByLabelText('Our playlists'));
};

// each opens its list and gives back one row of it
const LISTS: [string, () => Promise<() => any>][] = [
  ['a song in the Mix', async () => () => screen.getByTestId('row-Calm Down')],
  ['a song to import', async () => {
    jest.spyOn(server, 'playlistSongs').mockResolvedValue([{ id: 'e', title: 'Peru', artist: 'Fireboy DML', isrc: 'NEW', seconds: 200, image: null }]);
    jest.spyOn(server, 'mixKeys').mockResolvedValue([]);
    await ourPlaylists();
    await press(screen.getByLabelText('Open Drive'));
    return () => screen.getByLabelText('Peru, Fireboy DML');
  }],
  ['a playlist', async () => {
    await ourPlaylists();
    return () => screen.getByLabelText('Open Drive');
  }],
  ['a past import', async () => {
    server.state.imports = [{ id: 'i1', kind: 'spotify', source: 'p1', name: 'Night drive', at: new Date().toISOString(), songs: [] }];
    await ourPlaylists();
    await press(screen.getByLabelText('Import history'));
    return () => screen.getByLabelText('Night drive');
  }],
  ['a choice on a card', async () => {
    server.state.mixes.push({ id: 'road', name: 'Road Mix' });
    await wait(4000);
    await press(screen.getByLabelText('Change Mix'));
    return () => screen.getByLabelText(/^Road Mix/);
  }],
];

// The phone's own touch events. fireEvent's pressIn skips the wait that tells a scroll from a tap.
const finger = (node: any, event: 'Grant' | 'Terminate' | 'Release') =>
  act(async () => {
    const at = { pageX: 50, pageY: 50, locationX: 5, locationY: 5, timestamp: Date.now() };
    node.props[`onResponder${event}`]({
      persist() {},
      currentTarget: { measure() {} },
      dispatchConfig: { registrationName: `onResponder${event}` },
      nativeEvent: { ...at, touches: [at], changedTouches: [at] },
    });
  });
const look = (node: any) => {
  const { transform, opacity = 1 } = StyleSheet.flatten(node.props.style);
  return { transform, opacity };
};
const UNTOUCHED = { transform: undefined, opacity: 1 };

test.each(LISTS)('%s does not shrink or fade when a finger lands on it to scroll', async (_name, open) => {
  await openAppFresh();
  const row = await open();
  await finger(row(), 'Grant');
  await wait(50);
  expect(look(row())).toEqual(UNTOUCHED);
  await finger(row(), 'Terminate'); // the list takes the finger over: it was a scroll
  await wait(200);
  expect(look(row())).toEqual(UNTOUCHED);
});

test.each(LISTS)('%s fades when tapped and never changes size', async (_name, open) => {
  await openAppFresh();
  const row = await open();
  await finger(row(), 'Grant');
  await wait(125); // just past the wait, while the finger is still down
  expect(look(row())).toEqual({ transform: undefined, opacity: 0.6 });
});

test('tapping a song to import ticks it', async () => {
  await openAppFresh();
  const row = await LISTS[1][1]();
  await finger(row(), 'Grant');
  await wait(50);
  await finger(row(), 'Release');
  await wait(200);
  expect(row().props.accessibilityState.checked).toBe(true);
  expect(look(row())).toEqual(UNTOUCHED);
});
