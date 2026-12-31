// A song sosu does not know, started inside Spotify, still shows its name and cover.
import { screen } from '@testing-library/react-native';
import { supabaseServer } from '../server';
import { standInServer } from '../standIn';
import { miniTitle, openPlayer, playerTitle, startApp } from '../test-utils/helpers';

afterEach(() => jest.useRealTimers());

const outside = { trackId: 'stranger', title: 'Ye', artist: 'Burna Boy', image: 'https://art/ye.jpg' };
async function playing(what: typeof outside | null) {
  const fake = standInServer({ driving: true });
  Object.assign(fake.state.drive!, { trackId: 'stranger', outside: what });
  jest.useFakeTimers();
  await startApp(fake);
}
const covered = () => screen.root!.queryAll((node) => node.props.source?.uri === outside.image);

test('the unknown song shows its title, artist and cover', async () => {
  await playing(outside);
  expect(miniTitle()).toBe('Ye');
  expect(screen.getByText(/^Burna Boy/)).toBeTruthy();
  expect(covered().length).toBeGreaterThan(0);
  await openPlayer();
  expect(playerTitle()).toBe('Ye');
});

test('what was noted about another song is not shown for this one', async () => {
  await playing({ ...outside, trackId: 'earlier' });
  expect(miniTitle()).toBe('Playing from Spotify');
  expect(covered()).toHaveLength(0);
});

test('the server passes on what is playing outside sosu', async () => {
  const client = (row: object) => supabaseServer({ rpc: async () => ({ data: row, error: null }) } as never);
  expect((await client({ id: 'd', outside }).drive('m'))!.outside).toEqual(outside);
  expect((await client({ id: 'd' }).drive('m'))!.outside).toBeNull();
});
