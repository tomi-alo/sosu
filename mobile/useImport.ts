// Brings playlists in, one at a time. Lives in the app, so closing the menu does not stop it.
import * as Crypto from 'expo-crypto';
import { useRef, useState } from 'react';
import { type ImportReply, type Playlist, type Server, ServerError } from './server';
import { CODE } from './words';

export type Source = { name: string } & ({ apple_link: string } | { spotify_playlist_ids: string[] });
export type Line = { name: string; state: 'waiting' | 'working' | 'done' | 'failed'; note: string };

const BUSY_WAIT_MS = 5000;
const BUSY_TRIES = 60; // a crashed import frees itself after 5 minutes
const LOST_TRIES = 3;

export function useImport(server: Server, mixId: string | undefined, onSongs: () => void) {
  const [lines, setLines] = useState<Line[]>([]);
  const [unmatched, setUnmatched] = useState<ImportReply['unmatched']>([]);
  const [running, setRunning] = useState(false);
  const busy = useRef(false);
  const [mine, setMine] = useState<Playlist[] | null>(null); // kept here so the page has a list to show while it asks again

  async function one(source: Source, show: (state: Line['state'], note: string) => void) {
    const body = { ...source, run_id: Crypto.randomUUID() };
    let added = 0;
    let left = Infinity;
    let waits = 0;
    let lost = 0;
    show('working', 'Importing…');
    for (;;) {
      try {
        const reply = await server.importSongs(mixId!, body);
        added += reply.added;
        setUnmatched(reply.unmatched);
        const failure = reply.sources.find((s) => !s.ok)?.error;
        if (failure) return show('failed', failure.message);
        if (!reply.remaining) return show('done', `${added} new`);
        // no progress means another call would not help
        if (reply.remaining >= left) return show('failed', `${reply.remaining} songs still to match. Import again to carry on.`);
        left = reply.remaining;
        show('working', `${left} songs left to match…`);
        onSongs();
      } catch (error) {
        const { code } = error as ServerError;
        // the phone locking drops the reply, not the import, and repeating one adds nothing twice
        if ((code === CODE.importRunning && waits++ < BUSY_TRIES) || (code === CODE.offline && lost++ < LOST_TRIES)) {
          await new Promise((done) => setTimeout(done, BUSY_WAIT_MS));
          continue;
        }
        return show('failed', code === CODE.offline ? 'Some songs may be saved. Import again to carry on.' : (error as Error).message);
      }
    }
  }

  async function run(sources: Source[]) {
    if (busy.current || !mixId || !sources.length) return;
    busy.current = true;
    setRunning(true);
    setLines(sources.map((s) => ({ name: s.name, state: 'waiting', note: 'Waiting' })));
    for (const [place, source] of sources.entries()) {
      await one(source, (state, note) => setLines((old) => old.map((line, i) => (i === place ? { ...line, state, note } : line))));
      onSongs();
    }
    busy.current = false;
    setRunning(false);
  }

  return { lines, unmatched, running, run, mine, setMine };
}
