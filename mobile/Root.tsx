// Decides what you see first: the sign-in screen, or the app.
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import App from './App';
import { applePlayer } from './modules/apple-player';
import { supabaseServer } from './server';
import { SignIn } from './SignIn';
import { standInServer } from './standIn';
import { supabase } from './supabase';

// pretend songs only while developing: a real build with no settings must say so
const server = supabase ? supabaseServer(supabase) : __DEV__ ? standInServer() : null;

export default function Root() {
  const [signedIn, setSignedIn] = useState<boolean | null>(null); // null = still looking for a saved sign-in

  useEffect(() => {
    if (!supabase) return;
    // No signal means the saved sign-in could not be renewed, not that it is gone.
    supabase.auth.getSession().then(({ data, error }) => setSignedIn(!!data.session || error?.name === 'AuthRetryableFetchError'));
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      if (session) setSignedIn(true);
      else if (event === 'SIGNED_OUT') setSignedIn(false);
    });
    return () => data.subscription.unsubscribe();
  }, []);

  if (!server) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', padding: 32 }}>
        <Text>sosu was built without its settings. Publish it again with the production environment.</Text>
      </View>
    );
  }
  if (!supabase) return <App server={server} />;
  if (signedIn === null) return null;
  if (!signedIn) return <SignIn auth={supabase.auth} />;
  return <App server={server} player={applePlayer} onSignOut={() => supabase!.auth.signOut()} />;
}
