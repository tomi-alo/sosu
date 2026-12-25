import { Ionicons } from '@expo/vector-icons';
import type { ReactNode } from 'react';
import { Animated, ScrollView, StyleSheet, TextInput, useWindowDimensions, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Reanimated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import type { dark } from './colors';
import { Springy } from './Motion';

type Props = { amount: Animated.Value; words: string; onWords: (words: string) => void; onClose: () => void; onGone: () => void; colors: typeof dark; children: ReactNode };

// Searching the Mix gets a page of its own: a field, and nothing under it but songs.
export function FindPage({ amount, words, onWords, onClose, onGone, colors, children }: Props) {
  const rise = amount.interpolate({ inputRange: [0, 1], outputRange: [32, 0] });
  // drag the top of the page down to leave, as on the queue. Lower down belongs to scrolling
  const height = useWindowDimensions().height;
  const pull = useSharedValue(0);
  const swipe = usePanGesture({
    testID: 'search-swipe',
    activeOffsetY: 12,
    onUpdate: (e) => {
      'worklet';
      pull.value = Math.max(e.translationY, 0);
    },
    onDeactivate: (e) => {
      'worklet';
      const out = !e.canceled && (e.translationY > 120 || e.velocityY > 800);
      const land = { damping: 32, stiffness: 260, overshootClamping: true, velocity: e.velocityY };
      // already out of sight, so it goes at once. A spring you caught again does not count
      if (out) pull.value = withSpring(height, land, (finished) => {
        if (finished !== false) scheduleOnRN(onGone);
      });
      else pull.value = withSpring(0, land);
    },
  });
  const pulled = useAnimatedStyle(() => ({ transform: [{ translateY: pull.value }] }));
  return (
    <Reanimated.View style={[styles.page, pulled]}>
    <Animated.View style={[styles.fill, { backgroundColor: colors.background, opacity: amount, transform: [{ translateY: rise }] }]}>
      <GestureDetector gesture={swipe}>
      <View style={styles.top}>
        <View style={[styles.field, { backgroundColor: colors.card }]}>
          <Ionicons name="search" size={16} color={colors.soft} />
          <TextInput style={[styles.text, { color: colors.text }]} value={words} onChangeText={onWords} placeholder="Search this Mix" placeholderTextColor={colors.soft} accessibilityLabel="Search this Mix" autoCorrect={false} autoFocus returnKeyType="search" />
          {words !== '' && (
            <Springy style={styles.button} onPress={() => onWords('')} accessibilityLabel="Clear search">
              <Ionicons name="close-circle" size={18} color={colors.soft} />
            </Springy>
          )}
        </View>
        <Springy style={styles.button} onPress={onClose} accessibilityLabel="Close search">
          <Ionicons name="close" size={24} color={colors.text} />
        </Springy>
      </View>
      </GestureDetector>
      {/* the keyboard goes as soon as you scroll, and tapping the field brings it back */}
      <ScrollView testID="found-list" contentContainerStyle={styles.list} keyboardDismissMode="on-drag" keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
        {children}
      </ScrollView>
    </Animated.View>
    </Reanimated.View>
  );
}

const styles = StyleSheet.create({
  page: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  fill: { flex: 1 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 64, paddingLeft: 20, paddingRight: 12, paddingBottom: 8 },
  field: { flex: 1, height: 44, flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 22, paddingLeft: 16 },
  text: { flex: 1, fontSize: 16, padding: 0 },
  button: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  list: { paddingHorizontal: 20, paddingBottom: 208 }, // room for the player and the button
});
