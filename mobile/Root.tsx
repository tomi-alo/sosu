// Decides what you see first: the sign-in screen, or the app.
import { useEffect, useState } from 'react';
import App from './App';
import { SignIn } from './SignIn';
import { supabase } from './supabase';

export default function Root() {
  const [signedIn, setSignedIn] = useState<boolean | null>(null); // null = still looking for a saved sign-in

  useEffect(() => {
    if (!supabase) return;
    supabase.auth.getSession().then(({ data }) => setSignedIn(!!data.session));
    const { data } = supabase.auth.onAuthStateChange((_event, session) => setSignedIn(!!session));
    return () => data.subscription.unsubscribe();
  }, []);

  if (!supabase) return <App />;
  if (signedIn === null) return null;
  if (!signedIn) return <SignIn auth={supabase.auth} />;
  return <App onSignOut={() => supabase!.auth.signOut()} />;
}
