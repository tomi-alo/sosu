// A Mix's copy in Tomi's Spotify.
import { db, ok, SosuError } from "./http.ts";
import { spotify, spotifyOk } from "./spotify.ts";

// Every entry of a playlist, following the pages. Spotify calls the entry "item" (it used to be "track").
export async function playlistTracks(id: string): Promise<any[]> {
  const tracks: any[] = [];
  for (let offset = 0; ; ) {
    const reply = await spotify("GET", `/playlists/${encodeURIComponent(id)}/items?limit=100&offset=${offset}`);
    if (reply.status !== 200) {
      throw new SosuError("playlist_closed", "Spotify would not open that playlist. It has to be one of Tomi's own.", 502);
    }
    tracks.push(...reply.body.items.map((entry: any) => entry.item).filter((t: any) => t?.type === "track" && t.id));
    offset += reply.body.items.length; // Spotify may give fewer than asked for
    if (!reply.body.next || !reply.body.items.length) return tracks;
  }
}

export async function ensurePlaylist(mixId: string): Promise<string> {
  const mix = ok(await db.from("mixes").select("name, spotify_playlist_id").eq("id", mixId).single())!;
  if (mix.spotify_playlist_id) return mix.spotify_playlist_id;
  const made = await spotifyOk("POST", "/me/playlists", { name: mix.name, public: false });
  ok(await db.from("mixes").update({ spotify_playlist_id: made.id }).eq("id", mixId));
  return made.id;
}

// Sends the Mix's matched songs that are not in the Spotify copy yet. It reads the playlist first, so a song
// whose "added" reply got lost last time is not added again.
export async function syncPlaylist(mixId: string) {
  let unsent = await unsentSongs(mixId);
  if (!unsent.length) return;
  const playlist = await ensurePlaylist(mixId);
  const there = new Set((await playlistTracks(playlist)).map((t) => t.id));

  // A refused song stays unsent, so each one is tried once per run or this would never finish.
  const tried = new Set<string>();

  // The database hands out at most 1000 rows at a time, so ask again until none are left.
  for (let start = 0; unsent.length; start += 100) {
    if (start >= unsent.length) {
      unsent = (await unsentSongs(mixId)).filter((s) => !tried.has(s.id));
      start = 0;
      if (!unsent.length) return;
    }
    const batch = unsent.slice(start, start + 100);
    const ids = batch.map((s) => s.id);
    ids.forEach((id) => tried.add(id));
    const uris = batch.filter((s) => !there.has(s.spotify_track_id)).map((s) => `spotify:track:${s.spotify_track_id}`);
    const refused: string[] = [];
    try {
      const status = uris.length ? await addTo(playlist, uris) : 201;
      // One bad song refuses its whole batch, so send that batch one at a time to find it.
      if (status === 400) {
        for (const song of batch.filter((s) => !there.has(s.spotify_track_id))) {
          if (await addTo(playlist, [`spotify:track:${song.spotify_track_id}`]) === 400) refused.push(song.id);
        }
      }
    } catch (error) {
      ok(await db.from("mix_songs").update({ sync_status: "failed" }).in("id", ids));
      throw error;
    }
    if (refused.length) ok(await db.from("mix_songs").update({ sync_status: "failed" }).in("id", refused));
    ok(await db.from("mix_songs").update({ sync_status: "sent" }).in("id", ids.filter((id) => !refused.includes(id))));
  }
}

// 201, or 400 = Spotify will not take something in this list. Anything else is thrown.
async function addTo(playlist: string, uris: string[]) {
  const reply = await spotify("POST", `/playlists/${playlist}/items`, { uris });
  if (reply.status >= 300 && reply.status !== 400) throw new SosuError("spotify_refused", "Spotify said no. Try again later.", 502);
  return reply.status;
}

async function unsentSongs(mixId: string) {
  return ok(await db.from("mix_songs").select("id, spotify_track_id").eq("mix_id", mixId)
    .eq("match_status", "matched").neq("sync_status", "sent").order("created_at"))!;
}

// syncPlaylist for callers that are not an import: waits its turn, so two senders never double a song.
// false = still busy; the songs stay unsent and the next sync takes them.
export async function syncPlaylistInTurn(mixId: string, attempts = 20): Promise<boolean> {
  if (!(await unsentSongs(mixId)).length) return true;
  for (let tries = 0; tries < attempts; tries++) {
    if (ok(await db.rpc("claim_import", { p_mix: mixId }))) {
      try {
        await syncPlaylist(mixId);
        return true;
      } finally {
        ok(await db.from("mixes").update({ import_started_at: null }).eq("id", mixId));
      }
    }
    if (tries + 1 < attempts) await new Promise((done) => setTimeout(done, 500));
  }
  return false;
}
