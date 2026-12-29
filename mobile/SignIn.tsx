import { Ionicons } from '@expo/vector-icons';
import type { SupabaseClient } from '@supabase/supabase-js';
import { StatusBar } from 'expo-status-bar';
import { useRef, useState } from 'react';
import { KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Text, TextInput, useColorScheme, View } from 'react-native';
import { dark, light } from './colors';
import { Springy } from './Motion';
import { Ripple } from './Ripple';
import { CONTROL, RADIUS } from './sizes';

const UNREACHABLE = "Couldn't reach sosu. Try again";

export function SignIn({ auth }: { auth: SupabaseClient['auth'] }) {
  const isLight = useColorScheme() === 'light';
  const colors = isLight ? light : dark;
  const styles = makeStyles(colors);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [problem, setProblem] = useState('');
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  // state is only up to date after a redraw, too late to stop a second tap
  const asking = useRef(false);

  async function withPassword() {
    if (asking.current) return;
    if (!email.trim() || !password) return setProblem('Type your email and password');
    asking.current = true;
    setBusy(true);
    setProblem('');
    try {
      const { error } = await auth.signInWithPassword({ email: email.trim(), password });
      // stays "Signing in…" while the page fades out
      if (!error) return;
      // never show the server's own words
      setProblem(error.status === 400 ? 'Wrong email or password' : UNREACHABLE);
    } catch {
      setProblem(UNREACHABLE);
    }
    asking.current = false;
    setBusy(false);
  }

  return (
    <View style={styles.screen}>
      <Ripple first={colors.me} second={colors.her} strength={isLight ? 0.75 : 0.45} />
      <KeyboardAvoidingView behavior="padding" style={styles.fill}>
        {/* scrolls on a short phone instead of squashing when the keyboard is up */}
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" alwaysBounceVertical={false}>
          <View style={styles.header}>
            <View style={styles.calm} />
            <View style={styles.dots}>
              <View style={[styles.dot, { backgroundColor: colors.me }]} />
              <View style={[styles.dot, { backgroundColor: colors.her }]} />
            </View>
            <Text style={styles.title}>sosu</Text>
            <Text style={styles.line}>built to share</Text>
          </View>
          <View style={styles.form}>
            <TextInput style={styles.input} value={email} onChangeText={setEmail} placeholder="Email" placeholderTextColor={colors.soft} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" textContentType="username" />
            <View>
              <TextInput style={[styles.input, styles.roomForEye]} value={password} onChangeText={setPassword} placeholder="Password" placeholderTextColor={colors.soft} secureTextEntry={!shown} autoCapitalize="none" autoCorrect={false} textContentType="password" onSubmitEditing={withPassword} />
              <Pressable style={styles.eye} onPress={() => setShown(!shown)} accessibilityRole="button" accessibilityLabel={shown ? 'Hide password' : 'Show password'}>
                <Ionicons name={shown ? 'eye-off-outline' : 'eye-outline'} size={16} color={colors.soft} />
              </Pressable>
            </View>
            <Springy style={styles.button} onPress={withPassword} accessibilityLabel={busy ? 'Signing in' : 'Sign in'} accessibilityState={{ busy }}>
              <Text style={styles.buttonText}>{busy ? 'Signing in…' : 'Sign in'}</Text>
            </Springy>
            <Text style={styles.problem} accessibilityLiveRegion="polite">{problem}</Text>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
      <StatusBar style={isLight ? 'dark' : 'light'} />
    </View>
  );
}

const makeStyles = (colors: typeof dark) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.background },
    fill: { flex: 1 },
    content: { flexGrow: 1, justifyContent: 'center', padding: 24, gap: 40 },
    header: { alignSelf: 'center', alignItems: 'center', gap: 16 },
    // a soft-edged patch of page colour, so waves fade out before they cross the words
    calm: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, borderRadius: 40, backgroundColor: colors.background, boxShadow: `0 0 32px 24px ${colors.background}` },
    dots: { flexDirection: 'row', gap: 8 },
    dot: { width: 10, height: 10, borderRadius: 5 },
    title: { color: colors.text, fontSize: 48, fontWeight: '600', letterSpacing: -1 },
    line: { color: colors.soft, fontSize: 13, letterSpacing: 0.3, marginTop: -8 },
    form: { gap: 12 },
    input: { height: CONTROL.main, borderRadius: RADIUS.medium, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.panel, color: colors.text, paddingHorizontal: 16, fontSize: 16 },
    roomForEye: { paddingRight: 56 },
    eye: { position: 'absolute', right: 4, top: 6, width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
    button: { height: CONTROL.main, marginTop: 12, borderRadius: RADIUS.large, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.aux },
    buttonText: { color: colors.onAux, fontSize: 17, fontWeight: '600' },
    problem: { color: colors.text, fontSize: 14, minHeight: 20, textAlign: 'center' },
  });
