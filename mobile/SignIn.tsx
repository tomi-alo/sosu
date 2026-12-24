import type { SupabaseClient } from '@supabase/supabase-js';
import { StatusBar } from 'expo-status-bar';
import { useState } from 'react';
import { KeyboardAvoidingView, StyleSheet, Text, TextInput, useColorScheme } from 'react-native';
import { dark, light } from './colors';
import { Springy } from './Motion';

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

  return (
    <KeyboardAvoidingView behavior="padding" style={styles.screen}>
      <Text style={styles.title}>sosu</Text>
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
    main: { backgroundColor: colors.aux },
    mainText: { color: colors.onAux, fontSize: 17, fontWeight: '600' },
    input: { height: 48, borderRadius: 12, borderWidth: 1, borderColor: colors.line, color: colors.text, paddingHorizontal: 16, fontSize: 16 },
    problem: { color: colors.text, fontSize: 14, minHeight: 20 },
  });
