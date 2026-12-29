// Decides what you see first: the sign-in screen, or the app.
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import App from './App';
import { Door } from './Door';
import { appleLibrary, applePlayer } from './modules/apple-player';
import { supabaseServer } from './server';
import { SignIn } from './SignIn';
import { standInServer } from './standIn';
import { supabase } from './supabase';

// pretend songs only while developing: a real build with no settings must say so
const server = supabase ? supabaseServer(supabase) : __DEV__ ? standInServer() : null;

export default function Root() {
  const [signedIn, setSignedIn] = useState<boolean | null>(null); // null = still looking for a saved sign-in
  // the sign-in page stays on top for a moment after you are in, so it can melt into Car Mix
  const [door, setDoor] = useState(false);
  if (signedIn === false && !door) setDoor(true);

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
  return (
    <View style={{ flex: 1 }}>
      {signedIn && <App server={server} player={applePlayer} library={appleLibrary} onSignOut={() => supabase!.auth.signOut()} />}
      {door && (
        <Door open={signedIn} onGone={() => setDoor(false)}>
          <SignIn auth={supabase.auth} />
        </Door>
      )}
    </View>
  );
}
