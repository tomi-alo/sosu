// Connect Spotify. The phone only gets the one-time code; the server trades it for the keys and keeps them.
import * as Crypto from 'expo-crypto';
import * as WebBrowser from 'expo-web-browser';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Appear, Springy } from './Motion';
import { supabase } from './supabase';
import { SERVICE, SERVICE_NAME } from './words';
import { RADIUS } from './sizes';

// must match the Spotify dashboard and docs/BACKEND.md letter for letter
const BACK = 'sosu://callback';
const SCOPES = 'user-read-private playlist-read-private playlist-modify-private playlist-modify-public user-modify-playback-state user-read-playback-state';
const FAILED = "Spotify didn't connect. Try again";
const UNREACHABLE = "Couldn't reach sosu. Try again";

async function server(body: object) {
  const { data, error } = await supabase!.functions.invoke('spotify-login', { body });
  if (!error) return data;
  // the server's friendly sentence is inside the reply; the error's own message is not for people
  const reply = await error.context?.json?.().catch(() => null);
  throw new Error(reply?.error?.message ?? UNREACHABLE);
}

// false = you closed Spotify's page
async function connect() {
  const clientId = process.env.EXPO_PUBLIC_SPOTIFY_CLIENT_ID;
  if (!clientId) throw new Error("Spotify isn't set up in this build");
  const random = async () => Array.from(await Crypto.getRandomBytesAsync(32), (byte) => byte.toString(16).padStart(2, '0')).join('');
  const verifier = await random();
  const state = await random();
  const challenge = (await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, verifier, { encoding: Crypto.CryptoEncoding.BASE64 }))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const query = Object.entries({ client_id: clientId, response_type: 'code', redirect_uri: BACK, scope: SCOPES, state, code_challenge_method: 'S256', code_challenge: challenge })
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
    .join('&');

  const result = await WebBrowser.openAuthSessionAsync(`https://accounts.spotify.com/authorize?${query}`, BACK);
  if (result.type !== 'success') return false;
  const read = (name: string) => result.url.match(new RegExp(`[?&]${name}=([^&#]+)`))?.[1];
  const code = read('code');
  // state proves this reply belongs to the login we just started
  if (!code || read('state') !== state) throw new Error(FAILED);
  await server({ action: 'connect', code, code_verifier: verifier, redirect_uri: BACK });
  return true;
}

type Colors = { card: string; text: string; soft: string; background: string; aux: string; onAux: string };
type Status = 'checking' | 'off' | 'on' | 'dead';

// Tomi's phone connects Spotify here. Hers plays Apple Music, and only hears of Spotify when his link needs him.
export function SpotifyCard({ colors, hers = false }: { colors: Colors; hers?: boolean }) {
  const [status, setStatus] = useState<Status>(supabase ? 'checking' : 'off');
  const [canConnect, setCanConnect] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [taps, setTaps] = useState(0); // a tap on the card replays the tick

  useEffect(() => {
    if (!supabase) return;
    (async () => {
      const { data } = await supabase.auth.getSession();
      const me = await supabase.from('people').select('service').eq('user_id', data.session?.user.id ?? '').maybeSingle();
      setCanConnect(me.data?.service === SERVICE.spotify);
      const now = await server({ action: 'status' });
      setStatus(now.needs_reconnect ? 'dead' : now.connected ? 'on' : 'off');
    })().catch(() => {
      setStatus('off');
      setProblem(UNREACHABLE);
    });
  }, []);

  async function tap() {
    if (busy) return;
    setBusy(true);
    setProblem('');
    try {
      if (await connect()) setStatus('on');
    } catch (error) {
      setProblem((error as Error).message);
    }
    setBusy(false);
  }

  if (hers) {
    // only once the server has answered: no signal is not a broken link
    const broken = !!supabase && !problem && (status === 'off' || status === 'dead');
    return (
      <>
        <Springy accessible={false} style={[styles.card, { backgroundColor: colors.card }]} onPress={() => { Haptics.selectionAsync(); setTaps(taps + 1); }}>
          <View style={styles.head}>
            <Text style={[styles.strong, { color: colors.text }]}>{SERVICE_NAME.apple}</Text>
            <Appear key={taps} from="small">
              <Ionicons name="checkmark-circle" size={20} color={colors.text} />
            </Appear>
          </View>
          <Text style={[styles.soft, { color: colors.soft }]}>Plays on this iPhone</Text>
        </Springy>
        {broken && <Text style={[styles.soft, { color: colors.soft }]}>Ask Tomi to reconnect Spotify</Text>}
      </>
    );
  }

  const words = {
    checking: 'Checking…',
    off: supabase && !canConnect ? "Tomi hasn't connected yet" : 'Not connected yet',
    on: 'Connected',
    dead: canConnect ? 'Signed out. Connect again' : 'Ask Tomi to reconnect',
  }[status];

  // accessible={false}: the button inside must stay reachable by VoiceOver
  return (
    <Springy accessible={false} style={[styles.card, { backgroundColor: colors.card }]} onPress={() => { Haptics.selectionAsync(); setTaps(taps + 1); }}>
      <View style={styles.head}>
        <Text style={[styles.strong, { color: colors.text }]}>Spotify</Text>
        {status === 'on' && (
          <Appear key={taps} from="small">
            <Ionicons name="checkmark-circle" size={20} color={colors.text} />
          </Appear>
        )}
      </View>
      <Text style={[styles.soft, { color: colors.soft }]}>{words}</Text>
      {!!problem && <Text style={[styles.soft, { color: colors.text }]} accessibilityLiveRegion="polite">{problem}</Text>}
      {canConnect && (status === 'off' || status === 'dead') && (
        <Springy style={[styles.button, { backgroundColor: colors.aux }]} onPress={tap} accessibilityLabel="Connect Spotify">
          <Text style={[styles.strong, { color: colors.onAux }]}>{busy ? 'Connecting…' : 'Connect Spotify'}</Text>
        </Springy>
      )}
    </Springy>
  );
}

const styles = StyleSheet.create({
  card: { padding: 16, borderRadius: RADIUS.large },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  strong: { fontSize: 16, fontWeight: '600' },
  soft: { fontSize: 14, marginTop: 4 },
  button: { height: 44, marginTop: 12, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
});
