import type { SupabaseClient } from '@supabase/supabase-js';
import * as Linking from 'expo-linking';
import { StatusBar } from 'expo-status-bar';
import * as WebBrowser from 'expo-web-browser';
import { useState } from 'react';
import { KeyboardAvoidingView, StyleSheet, Text, TextInput, useColorScheme, View } from 'react-native';
import { dark, light } from './colors';
import { Springy } from './Motion';

const GOOGLE_FAILED = "Google sign-in didn't work. Use email and password";
const UNREACHABLE = "Couldn't reach sosu. Try again";

export function SignIn({ auth }: { auth: SupabaseClient['auth'] }) {
  const isLight = useColorScheme() === 'light';
  const colors = isLight ? light : dark;
  const styles = makeStyles(colors);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [problem, setProblem] = useState('');

  async function withPassword() {
    if (!email.trim() || !password) return setProblem('Type your email and password');
    setProblem('');
    try {
      const { error } = await auth.signInWithPassword({ email: email.trim(), password });
      // never show the server's own words
      if (error) setProblem(error.status === 400 ? 'Wrong email or password' : UNREACHABLE);
    } catch {
      setProblem(UNREACHABLE);
    }
  }

  // Google's page opens on top, then sends us back with a one-time code. Needs our own build, not Expo Go.
  async function withGoogle() {
    setProblem('');
    try {
      const back = Linking.createURL('auth');
      const { data, error } = await auth.signInWithOAuth({ provider: 'google', options: { redirectTo: back, skipBrowserRedirect: true } });
      if (error || !data.url) return setProblem(GOOGLE_FAILED);
      const result = await WebBrowser.openAuthSessionAsync(data.url, back);
      if (result.type !== 'success') return; // you closed the page
      const code = result.url.match(/[?&]code=([^&#]+)/)?.[1];
      if (!code) return setProblem(GOOGLE_FAILED);
      if ((await auth.exchangeCodeForSession(code)).error) setProblem(GOOGLE_FAILED);
    } catch {
      setProblem(GOOGLE_FAILED);
    }
  }

  return (
    <KeyboardAvoidingView behavior="padding" style={styles.screen}>
      <Text style={styles.title}>sosu</Text>
      <Springy style={[styles.button, styles.google]} onPress={withGoogle} accessibilityLabel="Continue with Google">
        <Text style={styles.body}>Continue with Google</Text>
      </Springy>
      <View style={styles.rule} />
      <TextInput style={styles.input} value={email} onChangeText={setEmail} placeholder="Email" placeholderTextColor={colors.soft} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" textContentType="username" />
      <TextInput style={styles.input} value={password} onChangeText={setPassword} placeholder="Password" placeholderTextColor={colors.soft} secureTextEntry textContentType="password" onSubmitEditing={withPassword} />
      <Text style={styles.problem} accessibilityLiveRegion="polite">{problem}</Text>
      <Springy style={[styles.button, styles.main]} onPress={withPassword} accessibilityLabel="Sign in">
        <Text style={styles.mainText}>Sign in</Text>
      </Springy>
      <StatusBar style={isLight ? 'dark' : 'light'} />
    </KeyboardAvoidingView>
  );
}

const makeStyles = (colors: typeof dark) =>
  StyleSheet.create({
    screen: { flex: 1, justifyContent: 'center', padding: 24, gap: 12, backgroundColor: colors.background },
    title: { color: colors.text, fontSize: 40, fontWeight: '800', letterSpacing: -1, marginBottom: 24 },
    button: { height: 56, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
    google: { backgroundColor: colors.card },
    main: { backgroundColor: colors.aux },
    mainText: { color: colors.onAux, fontSize: 17, fontWeight: '600' },
    body: { color: colors.text, fontSize: 17, fontWeight: '600' },
    rule: { height: 1, marginVertical: 12, backgroundColor: colors.line },
    input: { height: 48, borderRadius: 12, borderWidth: 1, borderColor: colors.line, color: colors.text, paddingHorizontal: 16, fontSize: 16 },
    problem: { color: colors.text, fontSize: 14, minHeight: 20 },
  });
