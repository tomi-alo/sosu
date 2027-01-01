// A stand-in for Reanimated whose moves take time and are written down, so a test can say what slid and when.
// The one in setup.js jumps straight to the end. Use it with:
//   jest.mock('react-native-reanimated', () => jest.requireActual('../test-utils/moves').reanimated);
import { act, screen } from '@testing-library/react-native';
import { useRef } from 'react';

type How = { duration?: number; damping?: number; stiffness?: number; mass?: number };
type Done = (finished: boolean) => void;
type Move = { kind: 'timing' | 'spring'; to: number; how: How; done?: Done };
type Written = { of: object; from: number; to: number; kind: Move['kind'] | 'set'; how: How; title: string };

const SPRING_MS = 500; // about how long the small bounce takes to settle
const clock = { slow: 1 };
let written: Written[] = [];

// which values each style on screen is drawn from, so the small bar's moves can be told from a card's or the menu's
const drawnFrom = new WeakMap<object, Set<object>>();
let reading: Set<object> | null = null;

const isMove = (value: unknown): value is Move => !!value && typeof value === 'object' && 'kind' in value;
const card = () => screen.queryByTestId('mini-title') ?? screen.queryByTestId('mini-empty');
const titleNow = () => {
  try {
    return (screen.queryByTestId('mini-title')?.props.children as string | undefined) ?? 'the empty card';
  } catch {
    return 'nothing'; // the app is still opening
  }
};

// everything that moves the small bar's song: the values drawn by the boxes around it
function barParts() {
  const parts = new Set<{ value: unknown }>();
  for (let node = card(); node; node = node.parent) {
    for (const style of [node.props.style].flat(3)) if (style) drawnFrom.get(style)?.forEach((part) => parts.add(part as { value: unknown }));
  }
  if (!parts.size) throw new Error('the small bar is not on screen, or nothing can move it');
  return parts;
}
const ofTheBar = () => {
  const parts = barParts();
  return written.filter((move) => move.kind !== 'set' && parts.has(move.of as { value: unknown }));
};

function shared(first: unknown) {
  let now = first;
  let stop: (() => void) | null = null;
  const self = {
    get value(): any {
      reading?.add(self);
      return now;
    },
    set value(next: any) {
      stop?.();
      stop = null;
      if (!isMove(next)) {
        if (typeof next === 'number') {
          written.push({ of: self, from: Number(now), to: next, kind: 'set', how: {}, title: titleNow() });
        }
        now = next;
        return;
      }
      written.push({ of: self, from: Number(now), to: next.to, kind: next.kind, how: next.how, title: titleNow() });
      const timer = setTimeout(() => {
        stop = null;
        now = next.to;
        next.done?.(true);
      }, (next.kind === 'timing' ? (next.how.duration ?? 300) : SPRING_MS) * clock.slow);
      stop = () => {
        clearTimeout(timer);
        next.done?.(false);
      };
    },
  };
  return self;
}

export const moves = {
  // forget what has moved so far; slow makes every move last that many times longer
  watch(slow = 1) {
    written = [];
    clock.slow = slow;
  },
  position: () => [...barParts()].reduce((sum, part) => sum + Number(part.value), 0),
  all: ofTheBar,
  // in words: which card moved, and which way
  said: () =>
    ofTheBar()
      .map(({ from, to, title }) =>
        to < 0 ? `${title} leaves to the left`
        : to > 0 ? `${title} leaves to the right`
        : from > 0 ? `${title} comes in from the right`
        : from < 0 ? `${title} comes in from the left`
        : `${title} moves on the spot`,
      ),
};

// small steps, so the screen redraws in between as it does on a phone
export async function pass(ms: number, step = 20) {
  for (let gone = 0; gone < ms; gone += step) {
    await act(async () => {
      await jest.advanceTimersByTimeAsync(Math.min(step, ms - gone));
    });
  }
}

export const reanimated = {
  __esModule: true,
  default: { View: jest.requireActual('react-native').View, createAnimatedComponent: (component: unknown) => component },
  useSharedValue: (value: unknown) => {
    const kept = useRef<ReturnType<typeof shared> | null>(null);
    return (kept.current ??= shared(value));
  },
  cancelAnimation: (value: { value: unknown }) => {
    value.value = value.value; // setting it stops whatever was moving it
  },
  measure: () => null,
  scrollTo: () => {},
  useAnimatedRef: () => useRef(null),
  useScrollOffset: () => useRef({ value: 0 }).current,
  useFrameCallback: () => ({}),
  isSharedValue: () => false,
  useAnimatedReaction: () => {},
  useEvent: () => () => {},
  useComposedEventHandler: () => () => {},
  useAnimatedStyle: (style: () => object) => {
    const before = reading;
    const used = (reading = new Set<object>());
    const drawn = style();
    reading = before;
    drawnFrom.set(drawn, used);
    return drawn;
  },
  withSpring: (to: number, how: How = {}, done?: Done): Move => ({ kind: 'spring', to, how, done }),
  withTiming: (to: number, how: How = {}, done?: Done): Move => ({ kind: 'timing', to, how, done }),
};
