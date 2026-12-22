// A Mix's copy in Tomi's Spotify.
import { db, ok, SosuError } from "./http.ts";
import { spotify, spotifyOk } from "./spotify.ts";

// Every entry of a playlist, following the pages. Spotify calls the entry "item" (it used to be "track").
export async function playlistTracks(id: string): Promise<any[]> {
  const tracks: any[] = [];
  for (let offset = 0; ; offset += 100) {
    const reply = await spotify("GET", `/playlists/${encodeURIComponent(id)}/items?limit=100&offset=${offset}`);
    if (reply.status !== 200) {
      throw new SosuError("playlist_closed", "Spotify would not open that playlist. It has to be one of Tomi's own.", 502);
    }
    tracks.push(...reply.body.items.map((entry: any) => entry.item).filter((t: any) => t?.type === "track" && t.id));
    if (!reply.body.next) return tracks;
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
  const unsent = ok(await db.from("mix_songs").select("id, spotify_track_id").eq("mix_id", mixId)
    .eq("match_status", "matched").neq("sync_status", "sent").order("created_at"))!;
  if (!unsent.length) return;
  const playlist = await ensurePlaylist(mixId);
  const there = new Set((await playlistTracks(playlist)).map((t) => t.id));

  for (let start = 0; start < unsent.length; start += 100) {
    const batch = unsent.slice(start, start + 100);
    const ids = batch.map((s) => s.id);
    const uris = batch.filter((s) => !there.has(s.spotify_track_id)).map((s) => `spotify:track:${s.spotify_track_id}`);
    try {
      if (uris.length) await spotifyOk("POST", `/playlists/${playlist}/items`, { uris });
    } catch (error) {
      ok(await db.from("mix_songs").update({ sync_status: "failed" }).in("id", ids));
      throw error;
    }
    ok(await db.from("mix_songs").update({ sync_status: "sent" }).in("id", ids));
  }
}

// syncPlaylist for callers that are not an import: waits its turn, so two senders never double a song.
// false = still busy; the songs stay unsent and the next sync takes them.
export async function syncPlaylistInTurn(mixId: string): Promise<boolean> {
  for (let tries = 0; tries < 20; tries++) {
    if (ok(await db.rpc("claim_import", { p_mix: mixId }))) {
      try {
        await syncPlaylist(mixId);
        return true;
      } finally {
        ok(await db.from("mixes").update({ import_started_at: null }).eq("id", mixId));
      }
    }
    await new Promise((done) => setTimeout(done, 500));
  }
  return false;
}
