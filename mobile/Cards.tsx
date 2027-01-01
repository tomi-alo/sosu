// sosu's own popups: questions, lists, names and notices, in place of the iPhone's grey ones.
// Ask from anywhere; a <CardHost> draws it. The state lives here and not in App, so a card does not redraw the app.
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { memo, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { AccessibilityInfo, Image, Keyboard, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { GestureDetector, GestureHandlerRootView, usePanGesture } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { DefaultCover } from './DefaultCover';
import { dark, RED, RED_ON_DARK, VEIL } from './colors';
import { Springy, Still } from './Motion';
import type { ServerError } from './server';
import { useReduceMotion } from './useReduceMotion';
import { CODE } from './words';
import { CONTROL, RADIUS, FLOATING } from './sizes';
import { NoArt } from './NoArt';

export type AskRequest = { title: string; message?: string; yes: string; no?: string; destructive?: boolean };
export type PickOption = { label: string; detail?: string; image?: string; mix?: boolean; checked?: boolean; destructive?: boolean; primary?: boolean };
export type PickRequest = { title: string; message?: string; song?: { title: string; artist: string; image?: string }; options: PickOption[] };
export type NameRequest = { title: string; initial?: string; yes: string; max?: number };
export type NoticeOptions = { under?: string; bad?: boolean; sticky?: boolean };

type Card = { id: number; answer: (value: any) => void; none: false | null; shown: boolean; text: string } & (
  | { kind: 'ask'; request: AskRequest }
  | { kind: 'pick'; request: PickRequest }
  | { kind: 'name'; request: NameRequest }
);
type Notice = NoticeOptions & { id: number; words: string; shown: boolean };

const NOTICE_MS = 2200;
const LONG_NOTICE_MS = 3500; // two lines to read
const BAD_MS = 3000; // errors leave by themselves, so none sits over a button
const LAND = { damping: 20, stiffness: 240, mass: 0.9 };
const LEAVE = { duration: 180 };
const FAR = 60; // drag a notice this far up and letting go sends it away
const FLICK = 700; // or flick this fast, however short
const BACK = { damping: 30, stiffness: 300, overshootClamping: true }; // a swipe that did not count goes straight back
const AWAY = -240; // clears the top of the screen, even for a tall notice

const click = () => void Haptics.selectionAsync();

let state: { card: Card | null; notices: Notice[]; hosts: string[] } = { card: null, notices: [], hosts: [] };
const listeners = new Set<() => void>();
let count = 0;
let timer: ReturnType<typeof setTimeout> | undefined;

function set(change: Partial<typeof state>) {
  state = { ...state, ...change };
  listeners.forEach((tell) => tell());
}
const subscribe = (tell: () => void) => {
  listeners.add(tell);
  return () => void listeners.delete(tell);
};
const snapshot = () => state;

type Wanted = { kind: 'ask'; request: AskRequest } | { kind: 'pick'; request: PickRequest } | { kind: 'name'; request: NameRequest };

function open<T>(wanted: Wanted, none: false | null, text = ''): Promise<T> {
  // refused, not queued: a question that turns up later may be about something that has changed
  if (state.card) return Promise.resolve(none as T);
  return new Promise<T>((answer) => set({ card: { ...wanted, id: ++count, answer, none, shown: false, text } }));
}

// a second tap, or a tap on a card that is leaving, finds another card (or none) and does nothing
function settle(card: Card, value: unknown) {
  if (state.card !== card) return;
  if (card.kind === 'name') Keyboard.dismiss();
  set({ card: null });
  card.answer(value);
}

export const ask = (request: AskRequest) => open<boolean>({ kind: 'ask', request }, false);
// for when closing the card must not count as either button
export const askEither = (request: AskRequest) => open<boolean | null>({ kind: 'ask', request }, null);
export const pick = (request: PickRequest) => open<number | null>({ kind: 'pick', request }, null);
export const askName = (request: NameRequest) => open<string | null>({ kind: 'name', request }, null, request.initial);

export function dismissCard() {
  if (state.card) settle(state.card, state.card.none);
}

export const cardOpen = () => !!state.card;

function startNotice() {
  clearTimeout(timer);
  const next = state.notices[0];
  if (!next) return;
  AccessibilityInfo.announceForAccessibility(next.under ? `${next.words}. ${next.under}` : next.words);
  if (!next.sticky) timer = setTimeout(() => endNotice(next.id), next.bad ? BAD_MS : next.under ? LONG_NOTICE_MS : NOTICE_MS);
}

function endNotice(id: number) {
  if (state.notices[0]?.id !== id) return;
  set({ notices: state.notices.slice(1) });
  startNotice();
}

export function notice(words: string, options: NoticeOptions = {}) {
  // a failure that repeats is said once, not stacked up to be tapped away one by one
  if (state.notices.some((other) => other.words === words && other.under === options.under)) return;
  set({ notices: [...state.notices, { ...options, words, id: ++count, shown: false }] });
  if (state.notices.length === 1) startNotice();
}

// every error goes by itself after a few seconds
export function problem(error: unknown) {
  notice((error as Error).message, { bad: true });
}

function join(host: string) {
  set({ hosts: [...state.hosts, host] });
  return () => {
    set({ hosts: state.hosts.filter((other) => other !== host) });
    if (state.hosts.length) return;
    // nowhere left to draw, and nobody must be left waiting for an answer
    dismissCard();
    clearTimeout(timer);
    set({ notices: [] });
  };
}

// Put one at the root and one at the end of every Modal, which is its own window. Only the newest draws.
export const CardHost = memo(function CardHost({ colors }: { colors: typeof dark }) {
  const host = useId();
  const { card, notices, hosts } = useSyncExternalStore(subscribe, snapshot);
  const still = useReduceMotion(); // asked here so the answer is in before the first card
  useLayoutEffect(() => join(host), [host]);
  if (hosts[hosts.length - 1] !== host) return null;
  return (
    <>
      <CardLayer card={card} colors={colors} still={still} />
      <NoticeLayer notice={notices[0] ?? null} colors={colors} still={still} />
    </>
  );
});

// holds on to the last one so it can be seen leaving
function useLeaving<T>(now: T | null) {
  const [kept, setKept] = useState(now);
  if (now && now !== kept) setKept(now);
  return { shown: now ?? kept, leaving: !now, gone: () => setKept(null) };
}

function CardLayer({ card, colors, still }: { card: Card | null; colors: typeof dark; still: boolean }) {
  const { shown, leaving, gone } = useLeaving(card);
  if (!shown) return null;
  return (
    <View
      testID="card"
      style={StyleSheet.absoluteFill}
      pointerEvents={leaving ? 'none' : 'auto'}
      accessibilityViewIsModal={!leaving}
      accessibilityElementsHidden={leaving}
      importantForAccessibility={leaving ? 'no-hide-descendants' : 'auto'}
      onAccessibilityEscape={dismissCard}>
      <Veil leaving={leaving} carried={shown.shown} onPress={dismissCard} />
      <Sheet key={shown.id} card={shown} colors={colors} still={still} leaving={leaving} onGone={gone} />
    </View>
  );
}

type PopupProps = { show: boolean; onClose: () => void; colors: typeof dark; children: ReactNode };

// A card whose words belong to the page that shows it, so they follow what happens there. A tap outside is onClose.
// It waits while a real card is open: the two are never on screen together
export function Popup({ show, onClose, colors, children }: PopupProps) {
  const wanted = !useSyncExternalStore(subscribe, cardOpen) && show;
  const still = useReduceMotion(); // asked here so the answer is in before it first opens
  const [mounted, setMounted] = useState(wanted);
  const words = useRef(children); // what it said, so it does not change while it leaves
  if (wanted) words.current = children;
  if (wanted && !mounted) setMounted(true);
  if (!mounted) return null;
  return (
    <View
      testID="popup"
      style={StyleSheet.absoluteFill}
      pointerEvents={wanted ? 'auto' : 'none'}
      accessibilityViewIsModal={wanted}
      accessibilityElementsHidden={!wanted}
      importantForAccessibility={wanted ? 'auto' : 'no-hide-descendants'}
      onAccessibilityEscape={onClose}>
      <Veil testID="popup-veil" leaving={!wanted} carried={false} onPress={onClose} />
      <PopupSheet colors={colors} still={still} leaving={!wanted} onGone={() => setMounted(false)}>{words.current}</PopupSheet>
    </View>
  );
}

function PopupSheet({ colors, still, leaving, onGone, children }: { colors: typeof dark; still: boolean; leaving: boolean; onGone: () => void; children: ReactNode }) {
  const [arrival] = useState(() => ({ shown: false }));
  const placed = usePlace(useArrival(arrival, leaving, still, onGone), still);
  return (
    <Animated.View testID="popup-place" style={[styles.place, placed]}>
      <View style={[styles.sheet, { backgroundColor: colors.card }]}>{children}</View>
    </Animated.View>
  );
}

// stays put when one card follows another, so the dimming does not blink
function Veil({ leaving, carried, onPress, testID }: { leaving: boolean; carried: boolean; onPress: () => void; testID?: string }) {
  const amount = useSharedValue(carried ? 1 : 0);
  useEffect(() => {
    amount.value = withTiming(leaving ? 0 : 1, leaving ? LEAVE : { duration: 250 });
  }, [leaving]);
  const faded = useAnimatedStyle(() => ({ opacity: amount.value }));
  return (
    <Animated.View testID={testID} style={[StyleSheet.absoluteFill, styles.veil, faded]}>
      <Pressable style={StyleSheet.absoluteFill} onPress={onPress} accessibilityRole="button" accessibilityLabel="Close card" />
    </Animated.View>
  );
}

// 0 is away, 1 is in place. One that has been seen already, carried over from another host, does not come in again.
function useArrival(item: { shown: boolean }, leaving: boolean, still: boolean, onGone: () => void) {
  const amount = useSharedValue(item.shown ? 1 : 0);
  useEffect(() => {
    if (leaving) {
      amount.value = withTiming(0, LEAVE, (finished) => {
        'worklet';
        if (finished) scheduleOnRN(onGone);
      });
      return;
    }
    item.shown = true;
    amount.value = still ? withTiming(1, { duration: 200 }) : withSpring(1, LAND);
  }, [leaving, still]);
  return amount;
}

// how far the keyboard pushes a card up: it rests 24 from the bottom, and 12 above the keys
function useKeyboardLift(wanted: boolean) {
  const lift = useSharedValue(0);
  useEffect(() => {
    if (!wanted) return Keyboard.dismiss(); // the card sits where the keyboard would be
    const to = (height: number, duration = 250) => (lift.value = withTiming(Math.max(0, height - 12), { duration }));
    const up = Keyboard.metrics?.()?.height;
    if (up) to(up);
    const early = Platform.OS === 'ios' ? 'Will' : 'Did'; // only the iPhone says beforehand
    const shows = Keyboard.addListener(`keyboard${early}Show`, (event) => to(event.endCoordinates.height, event.duration));
    const hides = Keyboard.addListener(`keyboard${early}Hide`, (event) => to(0, event?.duration));
    return () => {
      shows.remove();
      hides.remove();
    };
  }, []);
  return lift;
}

// up from below the screen, or only a fade with Reduce Motion on. lift: how far the keyboard pushes it
function usePlace(amount: { value: number }, still: boolean, lift?: { value: number }) {
  const { height } = useWindowDimensions();
  return useAnimatedStyle(() => ({
    opacity: still ? amount.value : 1,
    transform: [{ translateY: (still ? 0 : (1 - amount.value) * height) - (lift?.value ?? 0) }],
  }));
}

type SheetProps = { card: Card; colors: typeof dark; still: boolean; leaving: boolean; onGone: () => void };

function Sheet({ card, colors, still, leaving, onGone }: SheetProps) {
  const placed = usePlace(useArrival(card, leaving, still, onGone), still, useKeyboardLift(card.kind === 'name'));
  return (
    <Animated.View testID="card-place" style={[styles.place, placed]}>
      <View testID="card-sheet" style={[styles.sheet, { backgroundColor: colors.card }]}>
        {card.kind === 'ask' && <Question card={card} request={card.request} colors={colors} />}
        {card.kind === 'pick' && <List card={card} request={card.request} colors={colors} />}
        {card.kind === 'name' && <Name card={card} request={card.request} colors={colors} />}
      </View>
    </Animated.View>
  );
}

type ButtonProps = { label: string; kind: 'main' | 'danger' | 'other' | 'red' | 'plain' | 'quiet'; colors: typeof dark; disabled?: boolean; onPress: () => void };

function Button({ label, kind, colors, disabled, onPress }: ButtonProps) {
  const tall = kind === 'main' || kind === 'danger';
  const fill = kind === 'main' ? colors.aux : kind === 'danger' ? RED : kind === 'other' ? colors.line : 'transparent';
  const ink = kind === 'main' ? colors.onAux : kind === 'danger' ? '#ffffff' : kind === 'red' ? (colors.background === dark.background ? RED_ON_DARK : RED) : kind === 'quiet' ? colors.soft : colors.text;
  return (
    <Springy
      style={[styles.button, tall && styles.tall, { backgroundColor: fill }, disabled && styles.off]}
      disabled={disabled}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}>
      <Text style={[tall ? styles.strong : styles.words, { color: ink }]}>{label}</Text>
    </Springy>
  );
}

const Title = ({ words, colors }: { words: string; colors: typeof dark }) => (
  <Text style={[styles.title, { color: colors.text }]} accessibilityRole="header">
    {words}
  </Text>
);

// mix: the picture stands for a Mix, which has the two circles until it has a photo
const Art = ({ uri, mix, colors }: { uri?: string; mix?: boolean; colors: typeof dark }) => (
  <View style={[styles.art, { backgroundColor: colors.line }]}>
    {uri ? <Image testID={mix ? 'mix-art' : undefined} source={{ uri }} style={styles.fill} /> : mix ? <DefaultCover size={48} colors={colors} /> : <NoArt colour={colors.soft} />}
  </View>
);

function Question({ card, request, colors }: { card: Card; request: AskRequest; colors: typeof dark }) {
  return (
    <>
      <Title words={request.title} colors={colors} />
      {!!request.message && <Text style={[styles.soft, { color: colors.soft }]}>{request.message}</Text>}
      <Button label={request.yes} kind={request.destructive ? 'danger' : 'main'} colors={colors} onPress={() => settle(card, true)} />
      <Button label={request.no ?? 'Cancel'} kind="plain" colors={colors} onPress={() => settle(card, false)} />
    </>
  );
}

// an option with a picture, a second line or a tick is a row in a list; the rest are buttons
const isRow = (option: PickOption) => !option.primary && !option.destructive && (!!option.image || !!option.detail || option.checked !== undefined);

function List({ card, request, colors }: { card: Card; request: PickRequest; colors: typeof dark }) {
  const { height } = useWindowDimensions();
  const { title, message, song, options } = request;
  const rows = options.some(isRow);
  return (
    <>
      {song && (
        <View style={styles.song}>
          <Art uri={song.image} colors={colors} />
          <View style={styles.flex}>
            <Title words={song.title} colors={colors} />
            <Text style={[styles.soft, styles.under, { color: colors.soft }]}>{song.artist}</Text>
          </View>
        </View>
      )}
      {title !== song?.title && <Title words={title} colors={colors} />}
      {!!message && <Text style={[styles.soft, { color: colors.soft }]}>{message}</Text>}
      <ScrollView style={[styles.scroll, { maxHeight: height * 0.55 }]} contentContainerStyle={styles.options} alwaysBounceVertical={false}>
        {options.map((option, i) =>
          isRow(option) ? (
            <Still
              key={i}
              style={[styles.row, option.checked && { backgroundColor: colors.line }]}
              onPress={() => settle(card, i)}
              accessibilityRole="button"
              accessibilityLabel={option.detail ? `${option.label}, ${option.detail}` : option.label}
              accessibilityState={{ selected: !!option.checked }}>
              <Art uri={option.image} mix={option.mix} colors={colors} />
              <View style={styles.flex}>
                <Text style={[styles.words, { color: colors.text }]} numberOfLines={1}>{option.label}</Text>
                {!!option.detail && <Text style={[styles.soft, styles.under, { color: colors.soft }]} numberOfLines={1}>{option.detail}</Text>}
              </View>
              {option.checked && <Ionicons name="checkmark" size={20} color={colors.text} />}
            </Still>
          ) : (
            <View key={i} style={i > 0 && styles.gap}>
              <Button label={option.label} kind={option.primary ? 'main' : option.destructive ? 'red' : 'other'} colors={colors} onPress={() => settle(card, i)} />
            </View>
          ),
        )}
      </ScrollView>
      {/* a list closes by tapping outside it; a menu says so */}
      {!rows && <Button label="Cancel" kind="quiet" colors={colors} onPress={() => settle(card, null)} />}
    </>
  );
}

function Name({ card, request, colors }: { card: Card; request: NameRequest; colors: typeof dark }) {
  const [text, setText] = useState(card.text);
  const name = text.trim();
  const save = () => name && settle(card, name);
  return (
    <>
      <Title words={request.title} colors={colors} />
      <TextInput
        style={[styles.field, { color: colors.text, backgroundColor: colors.background, borderColor: colors.line }]}
        value={text}
        onChangeText={(next) => {
          card.text = next; // so the words move with the card to another host
          setText(next);
        }}
        onSubmitEditing={save}
        submitBehavior="submit"
        returnKeyType="done"
        selectionColor={colors.me}
        keyboardAppearance={colors.background === dark.background ? 'dark' : 'light'}
        accessibilityLabel={request.title}
        maxLength={request.max}
        autoFocus
      />
      <Button label={request.yes} kind="main" colors={colors} disabled={!name} onPress={save} />
      <Button label="Cancel" kind="plain" colors={colors} onPress={() => settle(card, null)} />
    </>
  );
}

function NoticeLayer({ notice, colors, still }: { notice: Notice | null; colors: typeof dark; still: boolean }) {
  const { shown, leaving, gone } = useLeaving(notice);
  if (!shown) return null;
  return <Drop key={shown.id} notice={shown} colors={colors} still={still} leaving={leaving} onGone={gone} />;
}

function Drop({ notice, colors, still, leaving, onGone }: { notice: Notice; colors: typeof dark; still: boolean; leaving: boolean; onGone: () => void }) {
  const amount = useArrival(notice, leaving, still, onGone);
  const y = useSharedValue(0);
  const ready = useSharedValue(false);
  // named by id: a swipe that ends late, after the timer moved on, must not take the next notice
  const { id } = notice;
  const swipe = usePanGesture({
    testID: 'notice-swipe',
    activeOffsetY: -8,
    onUpdate: (e) => {
      'worklet';
      y.value = Math.min(0, e.translationY);
      const far = -e.translationY >= FAR;
      if (far && !ready.value) scheduleOnRN(click);
      ready.value = far;
    },
    onDeactivate: (e) => {
      'worklet';
      ready.value = false;
      const flicked = -e.velocityY >= FLICK && e.translationY < 0;
      if (e.canceled || (-e.translationY < FAR && !flicked)) {
        y.value = withSpring(0, BACK);
        return;
      }
      y.value = withTiming(AWAY, { duration: 140 }, (done) => {
        'worklet';
        if (done) scheduleOnRN(endNotice, id);
      });
    },
  });
  const placed = useAnimatedStyle(() => ({
    opacity: amount.value,
    transform: [{ translateY: (still ? 0 : (1 - amount.value) * -140) + y.value }],
  }));
  return (
    // its own root, because a Modal is a separate window that gestures do not reach into. box-none: the screen stays touchable
    <GestureHandlerRootView style={StyleSheet.absoluteFill} pointerEvents="box-none">
      <Animated.View testID="notice-place" style={[styles.drop, placed]} pointerEvents={leaving ? 'none' : 'auto'}>
        <GestureDetector gesture={swipe}>
          <Pressable
            style={styles.reach}
            onPress={() => endNotice(id)}
            accessibilityRole="alert"
            accessibilityHint="Tap or swipe up to dismiss"
            accessibilityLiveRegion="polite">
            <View style={[styles.notice, { backgroundColor: colors.card, borderColor: colors.line }]}>
              <View style={[styles.badge, { backgroundColor: notice.bad ? RED : colors.aux }]}>
                <Text style={[styles.strong, { color: notice.bad ? '#ffffff' : colors.onAux }]}>{notice.bad ? '!' : '✓'}</Text>
              </View>
              <View style={styles.flex}>
                <Text style={[styles.words, styles.bold, { color: colors.text }]}>{notice.words}</Text>
                {!!notice.under && <Text style={[styles.soft, { color: colors.soft }]}>{notice.under}</Text>}
              </View>
            </View>
          </Pressable>
        </GestureDetector>
      </Animated.View>
    </GestureHandlerRootView>
  );
}

// only shapes and sizes here; every colour that follows the theme is given where it is drawn
const styles = StyleSheet.create({
  veil: { backgroundColor: VEIL },
  place: { position: 'absolute', left: 12, right: 12, bottom: 24 },
  sheet: { padding: 24, borderRadius: RADIUS.sheet, gap: 12 },
  title: { fontSize: 20, fontWeight: '600' },
  words: { fontSize: 16 },
  strong: { fontSize: 17, fontWeight: '600' },
  bold: { fontWeight: '600' },
  soft: { fontSize: 14 },
  under: { marginTop: 4 },
  button: { height: CONTROL.quiet, borderRadius: RADIUS.large, alignItems: 'center', justifyContent: 'center' },
  tall: { height: CONTROL.main },
  off: { opacity: 0.4 },
  field: { height: CONTROL.main, borderRadius: RADIUS.medium, borderWidth: 1, paddingHorizontal: 16, fontSize: 17 },
  song: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  flex: { flex: 1 },
  fill: { width: '100%', height: '100%' },
  art: { width: 48, height: 48, borderRadius: RADIUS.small, overflow: 'hidden' },
  scroll: { flexGrow: 0, marginHorizontal: -12 }, // room for the ticked row to reach past the words
  options: { paddingHorizontal: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, height: 64, paddingHorizontal: 12, borderRadius: RADIUS.medium },
  gap: { marginTop: 12 },
  drop: { position: 'absolute', left: 12, right: 12, top: 108 }, // with the reach above it, the card sits under the top bar: its X and Cancel stay free
  reach: { paddingTop: 8, paddingBottom: 16 }, // unseen room around the card, so a thumb need not be exact
  notice: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 14, paddingHorizontal: 16, borderRadius: RADIUS.large, borderWidth: 1, ...FLOATING },
  badge: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
});
