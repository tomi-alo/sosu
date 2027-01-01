// Every session starts shuffled. Turning it off counts for one session only.
import { fireEvent, screen } from '@testing-library/react-native';
import { looked, openAppFresh, press, server, wait } from '../test-utils/helpers';

afterEach(() => jest.useRealTimers());

const start = async () => {
  await press(screen.getByText("I'm on aux"));
  await press(screen.getByText('Start'));
  await looked();
};
const end = async () => {
  await press(screen.getByText("You're on aux"));
  await press(screen.getByText('End session'));
  expect(server.state.drive).toBeNull();
};
const lit = () => screen.queryByTestId('shuffle-lit') !== null;

test('shuffle is lit as soon as sosu opens', async () => {
  await openAppFresh();
  expect(lit()).toBe(true);
});

test('a session starts shuffled without touching shuffle', async () => {
  await openAppFresh();
  await start();
  expect(server.state.drive!.shuffle).toBe(true);
  expect(lit()).toBe(true);
});

test('turned off just before, that session plays in order', async () => {
  await openAppFresh();
  await press(screen.getByLabelText('Turn shuffle off'));
  expect(lit()).toBe(false);
  await start();
  expect(server.state.drive!.shuffle).toBe(false);
  expect(lit()).toBe(false);
});

test('the session after one that played in order is shuffled again', async () => {
  await openAppFresh();
  await press(screen.getByLabelText('Turn shuffle off'));
  await start();
  expect(server.state.drive!.shuffle).toBe(false);
  await end();
  expect(lit()).toBe(true);
  await start();
  expect(server.state.drive!.shuffle).toBe(true);
});

test('turned off during a session, the next one is shuffled again', async () => {
  await openAppFresh();
  await start();
  await press(screen.getByLabelText('Turn shuffle off'));
  expect(server.state.drive!.shuffle).toBe(false);
  await end();
  expect(lit()).toBe(true);
  await start();
  expect(server.state.drive!.shuffle).toBe(true);
});

// Spotify takes a while to start. The server has the session, with your shuffle on it, before the music plays
for (const on of [true, false]) {
  test(`the button stays ${on ? 'lit' : 'unlit'} all through a slow start, whenever sosu looks`, async () => {
    await openAppFresh();
    if (!on) await press(screen.getByLabelText('Turn shuffle off'));
    const real = server.onAux.bind(server);
    jest.spyOn(server, 'onAux').mockImplementation(async (...args) => {
      const reply = await real(...args);
      await new Promise((done) => setTimeout(done, 8000));
      return reply;
    });
    const looks = jest.spyOn(server, 'drive');
    await press(screen.getByText("I'm on aux"));
    await fireEvent.press(screen.getByText('Start'));
    const before = looks.mock.calls.length;
    const seen = new Set<boolean>();
    for (let ms = 0; ms < 7500; ms += 100) {
      await wait(100);
      seen.add(lit());
    }
    expect(server.state.drive).not.toBeNull();
    expect(looks.mock.calls.length - before).toBeGreaterThanOrEqual(2); // it really looked in the middle
    for (let ms = 0; ms < 6000; ms += 100) {
      await wait(100);
      seen.add(lit());
    }
    expect(screen.getByText("You're on aux")).toBeTruthy();
    expect([...seen]).toEqual([on]);
  });
}
