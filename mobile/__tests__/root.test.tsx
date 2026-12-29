// Root hands the signed-in app the phone's own parts.
import { render } from '@testing-library/react-native';
import Root from '../Root';
import { wait } from '../test-utils/helpers';

const mockApp = jest.fn((_props: Record<string, unknown>) => null);
jest.mock('../App', () => ({ __esModule: true, default: (props: Record<string, unknown>) => mockApp(props) }));
jest.mock('../SignIn', () => ({ SignIn: () => null }));
jest.mock('../Door', () => ({ Door: () => null }));
jest.mock('../server', () => ({ supabaseServer: () => ({}) }));
jest.mock('../modules/apple-player', () => ({ applePlayer: 'the player', appleLibrary: 'the library' }));
jest.mock('../supabase', () => ({
  supabase: {
    auth: {
      getSession: async () => ({ data: { session: {} }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    },
  },
}));

afterEach(() => jest.useRealTimers());

test('the app gets the player and the library', async () => {
  jest.useFakeTimers();
  await render(<Root />);
  await wait(10);
  expect(mockApp).toHaveBeenLastCalledWith(expect.objectContaining({ player: 'the player', library: 'the library' }));
});
