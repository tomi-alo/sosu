import { Ionicons } from '@expo/vector-icons';
import type { ReactNode } from 'react';
import { Animated, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import type { dark } from './colors';
import { Springy } from './Motion';

type Props = { amount: Animated.Value; words: string; onWords: (words: string) => void; onClose: () => void; colors: typeof dark; children: ReactNode };

// Searching the Mix gets a page of its own: a field, and nothing under it but songs.
export function FindPage({ amount, words, onWords, onClose, colors, children }: Props) {
  const rise = amount.interpolate({ inputRange: [0, 1], outputRange: [32, 0] });
  return (
    <Animated.View style={[styles.page, { backgroundColor: colors.background, opacity: amount, transform: [{ translateY: rise }] }]}>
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
      {/* the keyboard goes as soon as you scroll, and tapping the field brings it back */}
      <ScrollView testID="found-list" contentContainerStyle={styles.list} keyboardDismissMode="on-drag" keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
        {children}
      </ScrollView>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  page: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 64, paddingLeft: 20, paddingRight: 12, paddingBottom: 8 },
  field: { flex: 1, height: 44, flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 22, paddingLeft: 16 },
  text: { flex: 1, fontSize: 16, padding: 0 },
  button: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  list: { paddingHorizontal: 20, paddingBottom: 208 }, // room for the player and the button
});
