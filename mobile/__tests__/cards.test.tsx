// The cards that stand in for the iPhone's own popups: questions, lists, names and notices.
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { AccessibilityInfo, Keyboard, StyleSheet, View } from 'react-native';
import { State } from 'react-native-gesture-handler';
import { fireGestureHandler, getByGestureTestId } from 'react-native-gesture-handler/jest-utils';
import { ask, askName, CardHost, dismissCard, notice, problem, pick } from '../Cards';
import { dark, light } from '../colors';

const reanimated = require('react-native-reanimated');
const motion = require('../Motion');

beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
});
afterEach(() => jest.restoreAllMocks());

async function wait(ms: number) {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
}

async function show(colors = dark) {
  await render(<CardHost colors={colors} />);
  await wait(0);
}

// ask for a card and keep hold of the answer, without waiting for it
async function open<T>(request: () => Promise<T>) {
  const answer: { value?: T; done: boolean } = { done: false };
  await act(async () => {
    request().then((value) => Object.assign(answer, { value, done: true }));
  });
  return answer;
}

async function run(what: () => void) {
  await act(async () => what());
}

const press = (name: string) => fireEvent.press(screen.getByRole('button', { name }));
const styleOf = (id: string) => StyleSheet.flatten(screen.getByTestId(id).props.style);
const move = () => styleOf('card-place').transform[0].translateY;

const question = () => ask({ title: 'Start a session?', message: 'The music plays on your Spotify.', yes: 'Start', no: 'Not now' });

test('a question is only on screen until you answer it, and yes means yes', async () => {
  await show();
  expect(screen.toJSON()).toBeNull();
  const answer = await open(question);
  expect(screen.getByText('Start a session?')).toBeTruthy();
  expect(screen.getByText('The music plays on your Spotify.')).toBeTruthy();
  expect(screen.getByTestId('card').props.accessibilityViewIsModal).toBe(true);
  await press('Start');
  expect(answer.value).toBe(true);
  expect(screen.toJSON()).toBeNull();
});

test('the no button, tapping outside, and VoiceOver going back all mean no', async () => {
  await show();
  const no = await open(question);
  await press('Not now');
  expect(no.value).toBe(false);

  const outside = await open(() => ask({ title: 'End it?', yes: 'End' }));
  expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy(); // the word when none is given
  await press('Close card');
  expect(outside.value).toBe(false);

  const escaped = await open(question);
  await fireEvent(screen.getByTestId('card'), 'accessibilityEscape');
  expect(escaped.value).toBe(false);
});

test('a destructive yes is red, and everything else follows the theme', async () => {
  await show(light);
  await open(() => ask({ title: 'Delete Gym?', yes: 'Delete', destructive: true }));
  expect(styleOf('card-sheet').backgroundColor).toBe(light.card);
  expect(StyleSheet.flatten(screen.getByRole('button', { name: 'Delete' }).props.style).backgroundColor).toBe('#b3372f');
  expect(StyleSheet.flatten(screen.getByText('Delete Gym?').props.style).color).toBe(light.text);
  await press('Delete');
  await open(question);
  expect(StyleSheet.flatten(screen.getByRole('button', { name: 'Start' }).props.style).backgroundColor).toBe(light.aux);
});

test('tapping twice answers once, and never answers the next card', async () => {
  const taps: (() => void)[] = []; // kept, to tap a button again after its card has gone
  const real = motion.Springy;
  jest.spyOn(motion, 'Springy').mockImplementation((props: any) => {
    taps.push(props.onPress);
    return real(props);
  });
  await show();
  const first = await open(question);
  const late = taps[0]; // the yes of the first card
  await press('Start');
  expect(first.value).toBe(true);
  const next = await open(() => ask({ title: 'Take over?', yes: 'Take over' }));
  await run(late);
  expect(next.done).toBe(false);
  expect(screen.getByText('Take over?')).toBeTruthy();
});

test('a card on its way out takes no more touches', async () => {
  await show();
  await open(question);
  jest.spyOn(reanimated, 'withTiming').mockImplementation((to) => to); // the leaving never finishes
  await press('Start');
  expect(screen.getByTestId('card', { includeHiddenElements: true }).props.pointerEvents).toBe('none');
});

test('asking while a card is open is refused and leaves the first one alone', async () => {
  await show();
  const first = await open(question);
  const yesNo = await open(() => ask({ title: 'Second', yes: 'Yes' }));
  const list = await open(() => pick({ title: 'Third', options: [{ label: 'One' }] }));
  const name = await open(() => askName({ title: 'Fourth', yes: 'Save' }));
  expect([yesNo.value, list.value, name.value]).toEqual([false, null, null]);
  expect(screen.queryByText('Second')).toBeNull();
  expect(first.done).toBe(false);
  await press('Start');
  expect(first.value).toBe(true);
});

test("a song's menu shows the song and says which option you took", async () => {
  await show();
  const answer = await open(() =>
    pick({
      title: 'Essence',
      song: { title: 'Essence', artist: 'Wizkid', image: 'https://art/1.jpg' },
      options: [{ label: 'Add to queue', primary: true }, { label: 'Add to another Mix' }, { label: 'Remove from Car Mix', destructive: true }],
    }),
  );
  expect(screen.getAllByText('Essence')).toHaveLength(1);
  expect(screen.getByText('Wizkid')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy();
  await press('Add to another Mix');
  expect(answer.value).toBe(1);

  const cancelled = await open(() => pick({ title: 'Again', options: [{ label: 'One' }] }));
  await press('Cancel');
  expect(cancelled.value).toBeNull();
});

test('a list of Mixes ticks the one you are on, and tapping outside picks nothing', async () => {
  await show();
  const mixes = () =>
    pick({
      title: 'Your Mixes',
      options: [{ label: 'Car Mix', detail: '351 songs', checked: true }, { label: 'Chill', detail: '24 songs' }, { label: '+ New Mix', primary: true }],
    });
  const answer = await open(mixes);
  expect(screen.getByRole('button', { name: 'Car Mix, 351 songs' }).props.accessibilityState).toMatchObject({ selected: true });
  expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
  await press('Chill, 24 songs');
  expect(answer.value).toBe(1);

  const outside = await open(mixes);
  await press('Close card');
  expect(outside.value).toBeNull();
});

test('naming gives back what you typed, without the spaces around it', async () => {
  await show();
  const answer = await open(() => askName({ title: 'Your name', initial: 'Tomi', yes: 'Save' }));
  const field = screen.getByLabelText('Your name');
  expect(field.props.value).toBe('Tomi');
  await fireEvent.changeText(field, '  Ade  ');
  await press('Save');
  expect(answer.value).toBe('Ade');

  const typed = await open(() => askName({ title: 'Name your Mix', yes: 'Create' }));
  await fireEvent.changeText(screen.getByLabelText('Name your Mix'), 'Road trip');
  await fireEvent(screen.getByLabelText('Name your Mix'), 'submitEditing');
  expect(typed.value).toBe('Road trip');
});

test('an empty name cannot be saved, and cancelling gives nothing back', async () => {
  await show();
  const answer = await open(() => askName({ title: 'Name your Mix', yes: 'Create' }));
  await fireEvent.changeText(screen.getByLabelText('Name your Mix'), '   ');
  await press('Create');
  await fireEvent(screen.getByLabelText('Name your Mix'), 'submitEditing');
  expect(answer.done).toBe(false);
  await press('Cancel');
  expect(answer.value).toBeNull();
});

test('the name card sits above the keyboard', async () => {
  const listeners: Record<string, (event: object) => void> = {};
  jest.spyOn(Keyboard, 'addListener').mockImplementation(((event: string, heard: (e: object) => void) => {
    listeners[event] = heard;
    return { remove: () => {} };
  }) as never);
  await show();
  await open(() => askName({ title: 'Name your Mix', yes: 'Create' }));
  await run(() => listeners.keyboardWillShow({ duration: 250, endCoordinates: { height: 300 } }));
  await screen.rerender(<CardHost colors={light} />); // the pretend animations only show on a redraw
  expect(move()).toBeLessThanOrEqual(-288);
});

test('a card rises from below, and only fades when motion is turned down', async () => {
  await show();
  await open(question);
  expect(move()).toBeGreaterThan(0);
  await press('Start');
  await screen.unmount();

  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
  await show();
  await open(question);
  expect(move()).toBe(0);
  expect(styleOf('card-place').opacity).toBe(0); // where the fade starts
});

test('code can take a card away when what it was about has gone', async () => {
  await show();
  const yesNo = await open(question);
  await run(dismissCard);
  expect(yesNo.value).toBe(false);
  expect(screen.toJSON()).toBeNull();
  const list = await open(() => pick({ title: 'Essence', options: [{ label: 'Add to queue' }] }));
  await run(dismissCard);
  expect(list.value).toBeNull();
  await run(dismissCard); // nothing open: nothing happens
});

test('notices take turns and leave by themselves', async () => {
  await show();
  await run(() => {
    notice('Added to Chill');
    notice("Couldn't reach sosu", { under: 'Try again.', bad: true });
  });
  expect(screen.getByText('Added to Chill')).toBeTruthy();
  expect(screen.queryByText("Couldn't reach sosu")).toBeNull();
  await wait(2500);
  expect(screen.queryByText('Added to Chill')).toBeNull();
  expect(screen.getByText("Couldn't reach sosu")).toBeTruthy();
  expect(screen.getByText('Try again.')).toBeTruthy();
  expect(screen.getByText('!')).toBeTruthy();
  await wait(5000);
  expect(screen.toJSON()).toBeNull();
});

const drag = (y: number, speed = 0, gesture = getByGestureTestId('notice-swipe')) =>
  run(() =>
    fireGestureHandler(gesture, [
      { state: State.BEGAN },
      { state: State.ACTIVE, translationY: 0 },
      { translationY: y },
      { state: State.END, translationY: y, velocityY: speed },
    ]),
  );

async function twoNotices() {
  await show();
  await run(() => {
    notice('First', { sticky: true });
    notice('Second', { sticky: true });
  });
}

test('swiping a notice up far enough, or flicking it, sends it away', async () => {
  await twoNotices();
  await drag(-80);
  await wait(500);
  expect(screen.queryByText('First')).toBeNull();
  expect(screen.getByText('Second')).toBeTruthy();
  await drag(-20, -1500);
  await wait(500);
  expect(screen.queryByText('Second')).toBeNull();
});

test('a short swipe or a pull downward leaves the notice, and it can still be tapped', async () => {
  await twoNotices();
  await drag(-20);
  await drag(120, 1500);
  await wait(500);
  await screen.rerender(<CardHost colors={light} />); // the pretend animations only show on a redraw
  expect(styleOf('notice-place').transform[0].translateY).toBe(0);
  await fireEvent.press(screen.getByText('First'));
  expect(screen.getByText('Second')).toBeTruthy();
});

test('a swipe that ends after its notice has timed out leaves the next one alone', async () => {
  await show();
  await run(() => {
    notice('First');
    notice('Second', { sticky: true });
  });
  const late = getByGestureTestId('notice-swipe'); // the first one's
  await wait(2500);
  await drag(-80, 0, late);
  await wait(500);
  expect(screen.getByText('Second')).toBeTruthy();
});

test('the same notice twice is only shown once', async () => {
  await show();
  await run(() => {
    notice('Spotify signed you out', { sticky: true, bad: true });
    notice('Spotify signed you out', { sticky: true, bad: true });
  });
  await fireEvent.press(screen.getByText('Spotify signed you out'));
  expect(screen.queryByText('Spotify signed you out')).toBeNull();
});

test('a sticky notice stays until you tap it, then the next one has its turn', async () => {
  await show();
  await run(() => {
    notice('Update sosu in TestFlight', { sticky: true });
    notice('Added to the queue');
  });
  await wait(60000);
  expect(screen.queryByText('Added to the queue')).toBeNull();
  await fireEvent.press(screen.getByText('Update sosu in TestFlight'));
  expect(screen.queryByText('Update sosu in TestFlight')).toBeNull();
  expect(screen.getByText('Added to the queue')).toBeTruthy();
});

test('only the newest host draws, and the card carries on underneath when it goes', async () => {
  const hosts = (over: boolean) => (
    <View>
      <View testID="below">
        <CardHost colors={dark} />
      </View>
      {over && (
        <View testID="over">
          <CardHost colors={dark} />
        </View>
      )}
    </View>
  );
  await render(hosts(false));
  await screen.rerender(hosts(true));
  const answer = await open(() => askName({ title: 'Name your Mix', yes: 'Create' }));
  await run(() => notice('Added to Chill'));
  const every = { includeHiddenElements: true };
  expect(screen.getAllByText('Name your Mix', every)).toHaveLength(1);
  expect(screen.getAllByText('Added to Chill', every)).toHaveLength(1);
  expect(within(screen.getByTestId('over', every)).getByText('Name your Mix', every)).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('Name your Mix'), 'Road');

  await screen.rerender(hosts(false));
  expect(within(screen.getByTestId('below', every)).getByLabelText('Name your Mix', every).props.value).toBe('Road');
  expect(within(screen.getByTestId('below', every)).getByText('Added to Chill', every)).toBeTruthy();
  expect(answer.done).toBe(false);
  await press('Create');
  expect(answer.value).toBe('Road');
});

test('when the last host goes, the open card is answered no and notices are dropped', async () => {
  await show();
  const answer = await open(question);
  await run(() => notice('Added to Chill'));
  await screen.unmount();
  await wait(0);
  expect(answer.value).toBe(false);
  await show();
  expect(screen.toJSON()).toBeNull();
});

test('opening a card does not redraw the app around it', async () => {
  let draws = 0;
  function Around() {
    draws++;
    return <CardHost colors={dark} />;
  }
  await render(<Around />);
  await open(question);
  expect(screen.getByText('Start a session?')).toBeTruthy();
  await press('Start');
  await run(() => notice('Added to Chill'));
  expect(screen.getByText('Added to Chill')).toBeTruthy();
  expect(draws).toBe(1);
});

test('an error clears itself after three seconds, so it cannot sit over a button', async () => {
  await show();
  await run(() => {
    problem(new Error('Spotify said no'));
  });
  await wait(2500);
  expect(screen.getByText('Spotify said no')).toBeTruthy();
  await wait(700);
  expect(screen.queryByText('Spotify said no')).toBeNull();
});
