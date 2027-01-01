// A Mix's copy in Tomi's Spotify.
import { db, ok, SosuError } from "./http.ts";
import { spotify, spotifyOk } from "./spotify.ts";
import { MATCH, SYNC } from "./words.ts";

// Every entry of a playlist, following the pages. Spotify calls the entry "item" (it used to be "track").
// complete = false: it holds something that could not be read.
export async function readPlaylist(id: string): Promise<{ tracks: any[]; complete: boolean }> {
  const tracks: any[] = [];
  let complete = true;
  for (let offset = 0; ; ) {
    const reply = await spotify("GET", `/playlists/${encodeURIComponent(id)}/items?limit=100&offset=${offset}`);
    if (reply.status !== 200) {
      throw new SosuError("playlist_closed", "Spotify would not open that playlist. It has to be one of Tomi's own.", 502);
    }
    const { items, next, total } = reply.body;
    if (items.some((entry: any) => !entry.item)) complete = false;
    tracks.push(...items.map((entry: any) => entry.item).filter((t: any) => t?.type === "track" && t.id));
    offset += items.length; // Spotify may give fewer than asked for
    if (!next || !items.length) return { tracks, complete: complete && !next && !(offset < total) };
  }
}

export const playlistTracks = async (id: string) => (await readPlaylist(id)).tracks;

export async function ensurePlaylist(mixId: string): Promise<string> {
  const mix = ok(await db.from("mixes").select("name, spotify_playlist_id").eq("id", mixId).single())!;
  if (mix.spotify_playlist_id) return mix.spotify_playlist_id;
  const id = (await lostPlaylist(mixId)) ??
    (await spotifyOk("POST", "/me/playlists", { name: mix.name, public: false, description: madeFor(mixId) })).id;
  ok(await db.from("mixes").update({ spotify_playlist_id: id }).eq("id", mixId));
  return id;
}

const madeFor = (mixId: string) => `Made by sosu (${mixId})`;

// One made earlier whose reply got lost. Known by its description, because Tomi can have one with the same name.
async function lostPlaylist(mixId: string): Promise<string | null> {
  for (let offset = 0; ; offset += 50) {
    const page = await spotify("GET", `/me/playlists?limit=50&offset=${offset}`);
    if (page.status !== 200) return null; // a second playlist is better than no music
    const found = page.body.items.find((p: any) => p?.description?.includes(madeFor(mixId)));
    if (found) return found.id;
    if (!page.body.next) return null;
  }
}

// Sends the Mix's matched songs that are not in the Spotify copy yet. It reads the playlist first, so a song
// whose "added" reply got lost last time is not added again.
export async function syncPlaylist(mixId: string) {
  await takeOffRemoved(mixId); // first, so a song that was just added back is not seen as already there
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
      ok(await db.from("mix_songs").update({ sync_status: SYNC.failed }).in("id", ids));
      throw error;
    }
    if (refused.length) ok(await db.from("mix_songs").update({ sync_status: SYNC.failed }).in("id", refused));
    ok(await db.from("mix_songs").update({ sync_status: SYNC.sent }).in("id", ids.filter((id) => !refused.includes(id))));
  }
}

// 200, or 400 = Spotify will not take something in this list. Anything else is thrown.
async function takeFrom(playlist: string, rows: { spotify_track_id: string }[]) {
  const items = rows.map((r) => ({ uri: `spotify:track:${r.spotify_track_id}` }));
  const reply = await spotify("DELETE", `/playlists/${playlist}/items`, { items });
  if (reply.status >= 300 && reply.status !== 400) throw new SosuError("spotify_refused", "Spotify said no. Try again later.", 502);
  return reply.status;
}

// The Mix's songs that are in the Spotify copy, in order, starting after `current`. A removed song still
// marks its place, so what follows it is what followed it before.
export async function songsFrom(mixId: string, current: string | null): Promise<string[]> {
  const rows = ok(await db.from("mix_songs").select("spotify_track_id, sync_status, removed_at").eq("mix_id", mixId)
    .eq("match_status", MATCH.matched).order("position"))!;
  const at = current ? rows.findIndex((r) => r.spotify_track_id === current) : -1;
  return [...rows.slice(at + 1), ...rows.slice(0, at + 1)]
    .filter((r) => r.sync_status === SYNC.sent && !r.removed_at).map((r) => r.spotify_track_id as string);
}

// 201, or 400 = Spotify will not take something in this list. Anything else is thrown.
async function addTo(playlist: string, uris: string[]) {
  const reply = await spotify("POST", `/playlists/${playlist}/items`, { uris });
  if (reply.status >= 300 && reply.status !== 400) throw new SosuError("spotify_refused", "Spotify said no. Try again later.", 502);
  return reply.status;
}

async function unsentSongs(mixId: string) {
  return ok(await db.from("mix_songs").select("id, spotify_track_id").eq("mix_id", mixId)
    .eq("match_status", MATCH.matched).neq("sync_status", SYNC.sent).is("removed_at", null).order("position"))!;
}

async function toTakeOff(mixId: string) {
  return ok(await db.from("mix_songs").select("id, spotify_track_id").eq("mix_id", mixId)
    .not("removed_at", "is", null).is("taken_off_at", null).not("spotify_track_id", "is", null).limit(100))!;
}

// Removed songs leave the Spotify copy. One that will not go now is left for the next sync, and never
// holds up the songs waiting to be added.
async function takeOffRemoved(mixId: string) {
  try {
    for (let rows = await toTakeOff(mixId); rows.length; rows = await toTakeOff(mixId)) {
      const playlist = ok(await db.from("mixes").select("spotify_playlist_id").eq("id", mixId).single())!.spotify_playlist_id;
      // One bad song refuses its whole batch, so then they go one at a time. A song refused on its own
      // is one Spotify cannot be holding, so it counts as gone.
      if (playlist && await takeFrom(playlist, rows) === 400 && rows.length > 1) {
        for (const row of rows) await takeFrom(playlist, [row]);
      }
      ok(await db.from("mix_songs").update({ taken_off_at: new Date().toISOString(), sync_status: SYNC.pending })
        .in("id", rows.map((r) => r.id)).not("removed_at", "is", null));
    }
  } catch (error) {
    if (!(error instanceof SosuError)) throw error;
  }
}

// syncPlaylist for callers that are not an import: waits its turn, so two senders never double a song.
// false = still busy; the songs stay unsent and the next sync takes them.
export async function syncPlaylistInTurn(mixId: string, attempts = 20): Promise<boolean> {
  if (!(await unsentSongs(mixId)).length && !(await toTakeOff(mixId)).length) return true;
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
