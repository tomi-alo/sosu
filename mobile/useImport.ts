// Brings playlists in, one at a time. Lives in the app, so closing the menu does not stop it.
import * as Crypto from 'expo-crypto';
import { useRef, useState } from 'react';
import { ask, cardOpen } from './Cards';
import type { LibrarySong } from './modules/apple-player';
import { type ImportedSource, type ImportReply, type Playlist, type Resync, type Server, ServerError } from './server';
import { within } from './useMix';
import { CODE } from './words';

export type Source = { name: string } & (
  | { apple_link: string; only?: { title: string; artist: string }[] }
  | { spotify_playlist_ids: string[]; only?: string[] } // only: the ticked songs
  | { library: { id: string; picked?: true; songs: () => Promise<LibrarySong[]> } } // a playlist on her iPhone
  | { resync: Resync; fromPhone?: { id: string; songs: () => Promise<LibrarySong[]> } } // bring an imported one up to date
);
export type Line = { name: string; state: 'waiting' | 'working' | 'done' | 'failed'; note: string };

const BUSY_WAIT_MS = 5000;
const BUSY_TRIES = 60; // a crashed import frees itself after 5 minutes
const LOST_TRIES = 3;
const SONGS_GIVE_UP_MS = 60000; // a read that never answers would block every later import
const MOST_SONGS = 2000; // the server takes no more in one playlist

// The server refuses the whole list for one bad song, so each is tidied here. Never cut through a two-part character.
const tidy = (text: string) => text.replace(/[\u0000-\u001f\u007f-\u009f]/g, '').slice(0, 300).replace(/[\ud800-\udbff]$/, '');
export const readable = (songs: LibrarySong[]) =>
  songs
    .map(({ id, title, artist, durationMs }) => ({ ...(id && { id }), title: tidy(title), artist: tidy(artist), durationMs: Math.round(durationMs) }))
    .filter((song) => song.title.trim() && song.artist.trim() && song.durationMs > 0);
const usable = (songs: LibrarySong[]) => readable(songs).map(({ title, artist, durationMs }) => ({ title, artist, duration_ms: durationMs }));

export function useImport(server: Server, mixId: string | undefined, onSongs: () => void) {
  const [lines, setLines] = useState<Line[]>([]);
  const [unmatched, setUnmatched] = useState<ImportReply['unmatched']>([]);
  const [running, setRunning] = useState(false);
  const busy = useRef(false);
  const [mine, setMine] = useState<Playlist[] | null>(null); // kept here so the page has a list to show while it asks again
  const [imported, setImported] = useState<{ mixId: string; list: ImportedSource[] } | null>(null); // and what of it the Mix has

  async function one(source: Source, show: (state: Line['state'], note: string) => void) {
    show('working', 'Importing…');
    const run_id = Crypto.randomUUID();
    let body: Parameters<Server['importSongs']>[1];
    if ('resync' in source) {
      const { resync, fromPhone } = source;
      body = { run_id, resync };
      if (fromPhone) {
        const all = await within(fromPhone.songs(), SONGS_GIVE_UP_MS).catch(() => null);
        if (!all) return show('failed', "Couldn't read this playlist from your iPhone. Try again.");
        // total counts the unreadable ones too, so the server does not take them for dropped
        body.apple_playlist = { id: fromPhone.id, total: all.length, songs: usable(all) };
      }
    } else if ('library' in source) {
      // read once: every call must carry the same list, or the server would see a playlist that changed halfway
      const songs = await within(source.library.songs(), SONGS_GIVE_UP_MS).then(usable).catch(() => null);
      if (!songs) return show('failed', "Couldn't read this playlist from your iPhone. Try again.");
      if (!songs.length) return show('failed', 'This playlist has no songs.');
      const { id, picked } = source.library;
      if (songs.length > MOST_SONGS) {
        const why = picked ? `More than ${MOST_SONGS} songs are ticked, which is too many to import at once.` : `This playlist has more than ${MOST_SONGS} songs, which is too many to import.`;
        return show('failed', why);
      }
      body = { name: source.name, run_id, apple_playlist: { id, ...(picked && { picked }), songs } };
    } else if ('only' in source && source.only!.length > MOST_SONGS) {
      return show('failed', `More than ${MOST_SONGS} songs are ticked, which is too many to import at once.`);
    } else body = { ...source, run_id };
    const again = 'resync' in source ? 'Resync' : 'Import';
    let added = 0;
    let left = Infinity;
    let waits = 0;
    let lost = 0;
    for (;;) {
      try {
        const reply = await server.importSongs(mixId!, body);
        if (reply.confirm) {
          const title = `This removes ${reply.confirm === 1 ? '1 song' : `${reply.confirm} songs`}. Continue?`;
          // a card already up would swallow the question as a "no"
          while (cardOpen()) await new Promise((done) => setTimeout(done, 500));
          if (!(await ask({ title, yes: 'Continue', no: 'Keep them' }))) return show('done', 'Nothing changed');
          body = { ...body, resync: { ...body.resync!, ok: true } };
          continue;
        }
        // the server's count of this run includes what a lost reply had added
        added = reply.run_added ?? added + reply.added;
        setUnmatched(reply.unmatched);
        const failure = reply.sources.find((s) => !s.ok)?.error;
        if (failure) return show('failed', failure.message);
        if (!reply.remaining) return show('done', 'resync' in source ? `${added} added · ${reply.removed ?? 0} removed` : `${added} new`);
        // no progress means another call would not help
        if (reply.remaining >= left) return show('failed', `${reply.remaining} songs still to match. ${again} again to carry on.`);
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
        return show('failed', code === CODE.offline ? `Some songs may be saved. ${again} again to carry on.` : (error as Error).message);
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

  // an import and an undo never run together, so both use the one flag
  async function undo(importId: string) {
    if (busy.current || !mixId) return null;
    busy.current = true;
    setRunning(true);
    try {
      return await server.undoImport(mixId, importId);
    } finally {
      busy.current = false;
      setRunning(false);
      onSongs();
    }
  }

  return { lines, unmatched, running, run, undo, mine, setMine, imported, setImported };
}
