// A session can be live without you being in it. Which one you said yes or no to is kept on this phone.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';
import type { Drive } from './server';

type Answer = { sessionId: string; joined: boolean };

export function useJoin(drive: Drive | null, me: string | undefined) {
  const [answer, setAnswer] = useState<Answer | null | undefined>(undefined); // undefined = still reading
  useEffect(() => {
    AsyncStorage.getItem('session').then((saved) => setAnswer(saved ? JSON.parse(saved) : null));
  }, []);

  // yours if you started it or it plays on your phone: a take-over keeps the session, so the old host stays in
  const mine = !!drive && (drive.hostId === me || drive.startedBy === me);
  const said = drive && answer?.sessionId === drive.sessionId ? answer.joined : null;
  const joined = mine || said === true;
  const live = !!drive && !joined && answer !== undefined;

  function decide(yes: boolean) {
    if (!drive) return;
    const next = { sessionId: drive.sessionId, joined: yes };
    setAnswer(next);
    AsyncStorage.setItem('session', JSON.stringify(next));
  }
  useEffect(() => {
    if (mine && said !== true && answer !== undefined) decide(true);
  }, [mine, said, answer]);

  return { joined, live, unanswered: live && said === null, join: () => decide(true), notNow: () => decide(false) };
}
