// Fake versions of the parts that only exist on a real phone. Loaded before every test file.
require('react-native-gesture-handler/jestSetup');
// animations jump straight to where they end up
jest.mock('react-native-worklets', () => ({ scheduleOnRN: (fn, ...args) => fn(...args) }));
jest.mock('react-native-reanimated', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: { View, createAnimatedComponent: (component) => component },
    useSharedValue: (value) => require('react').useRef({ value }).current, // kept between redraws, as on a phone
    cancelAnimation: () => {},
    measure: () => null, // nothing has a size in a test
    scrollTo: () => {},
    useAnimatedRef: () => require('react').useRef(null),
    useScrollOffset: () => require('react').useRef({ value: 0 }).current,
    useFrameCallback: () => ({}),
    isSharedValue: () => false,
    useAnimatedReaction: () => {},
    useEvent: () => () => {},
    useComposedEventHandler: () => () => {},
    useAnimatedStyle: (style) => style(),
    withSpring: (to, _how, done) => {
      done?.(true);
      return to;
    },
    withTiming: (to, _how, done) => {
      done?.(true);
      return to;
    },
  };
});
jest.mock('expo-crypto', () => ({ randomUUID: () => require('crypto').randomUUID() }));
// the phone's storage, kept in memory
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'));
jest.mock('expo-file-system', () => ({
  Paths: { document: 'file://app' },
  File: class {
    constructor(...parts) {
      this.uri = parts.join('/');
      this.exists = false;
    }
    copy() {}
    delete() {}
  },
}));
jest.mock('expo-haptics', () => ({ selectionAsync: jest.fn(), impactAsync: jest.fn(), notificationAsync: jest.fn(), ImpactFeedbackStyle: { Light: 'light' }, NotificationFeedbackType: { Success: 'success', Error: 'error' } }));
jest.mock('expo-image-picker', () => ({ launchImageLibraryAsync: jest.fn() }));
jest.mock('expo-blur', () => ({ BlurView: () => null }));
jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
// the phone's own light/dark setting; tests that don't care get a dark phone
jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: jest.fn(() => 'dark') }));
