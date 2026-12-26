// run: her Apple Music link and/or Tomi's Spotify playlists into a Mix. Safe to repeat.
// playlists: Tomi's Spotify playlists, to choose from.
import { playlistPath, playlistSongs } from "../_shared/apple.ts";
import { db, ok, type Person, requireMember, requirePerson, serve, SosuError } from "../_shared/http.ts";
import { bestMatch, cleanTitle } from "../_shared/matching.ts";
import { playlistTracks, syncPlaylist } from "../_shared/playlist.ts";
import { forPerson, spotify, spotifyOk } from "../_shared/spotify.ts";
import { CODE, MATCH, SERVICE } from "../_shared/words.ts";

const PAUSE_MS = 100; // between searches, to be gentle with Spotify

serve(async (request, body) => {
  const person = await requirePerson(request);
  try {
    if (body.action === "playlists") return { playlists: await myPlaylists(person) };
    const mixId = await requireMember(person, body.mix_id);
    if (!ok(await db.rpc("claim_import", { p_mix: mixId }))) {
      throw new SosuError(CODE.importRunning, "An import is already running. Wait a moment.", 409);
    }
    try {
      return await run(person, mixId, body);
    } finally {
      ok(await db.from("mixes").update({ import_started_at: null }).eq("id", mixId));
    }
  } catch (error) {
    throw forPerson(error, person);
  }
});

function onlyTomi(person: Person) {
  if (person.service !== SERVICE.spotify) throw new SosuError("not_allowed", "Only Tomi can use his Spotify playlists.", 403);
}

async function myPlaylists(person: Person) {
  onlyTomi(person);
  const playlists = [];
  for (let offset = 0; ; offset += 50) {
    const page = await spotifyOk("GET", `/me/playlists?limit=50&offset=${offset}`);
    playlists.push(...page.items.filter(Boolean).map((p: any) => ({ id: p.id, name: p.name, songs: p.items?.total ?? 0 })));
    if (!page.next) return playlists;
  }
}

type Result = { source: string; ok: boolean; songs?: number; error?: { code: string; message: string } };

async function spotifySongs(id: string) {
  const tracks = await playlistTracks(id);
  if (!tracks.length) throw new SosuError("no_songs", "Found 0 songs in that Spotify playlist.", 422);
  return tracks.map((t) => ({
    title: t.name,
    artist: t.artists[0].name,
    duration_ms: t.duration_ms,
    isrc: t.external_ids?.isrc ?? null,
    spotify_track_id: t.id,
    image_url: t.album?.images?.[0]?.url ?? null,
  }));
}

async function run(person: Person, mixId: string, body: any) {
  const ids: unknown = body.spotify_playlist_ids ?? [];
  if (!Array.isArray(ids) || ids.some((id) => typeof id !== "string" || !/^\w+$/.test(id))) {
    throw new SosuError("bad_request", "Which playlists?");
  }
  if (ids.length) onlyTomi(person);
  if (body.apple_link !== undefined) playlistPath(body.apple_link);

  const mix = ok(await db.from("mixes").select("apple_link").eq("id", mixId).single())!;
  // Nothing chosen means "resync her playlist".
  const link: string | null = body.apple_link ?? (ids.length ? null : mix.apple_link);
  if (!link && !ids.length) throw new SosuError("bad_request", "Paste her playlist link, or pick a playlist.");

  // Each source stands alone: one that fails is reported, and the others still come in.
  const sources: Result[] = [];
  let firstFailure: SosuError | undefined;
  async function read<T>(source: string, load: () => Promise<T[]>): Promise<T[]> {
    try {
      const songs = await load();
      sources.push({ source, ok: true, songs: songs.length });
      return songs;
    } catch (error) {
      // A signed-out Spotify breaks every source, so that one is not a row in the list.
      if (!(error instanceof SosuError) || error.code === CODE.reconnectSpotify || error.code === CODE.connectSpotify) throw error;
      firstFailure ??= error;
      sources.push({ source, ok: false, error: { code: error.code, message: error.message } });
      return [];
    }
  }

  const hers = link ? await read("apple", () => playlistSongs(link)) : [];
  const his = [];
  for (const id of ids as string[]) {
    his.push(...await read(id, () => spotifySongs(id)));
  }
  if (firstFailure && sources.every((s) => !s.ok)) throw firstFailure;

  const people = ok(await db.from("people").select("user_id, service"))!;
  const ownerOf = (service: string) => people.find((p) => p.service === service)?.user_id;
  let added = 0;
  if (hers.length) {
    added += ok(await db.rpc("import_songs", { p_mix: mixId, p_owner: ownerOf(SERVICE.apple), p_source: "apple_playlist", p_songs: hers }))!;
    ok(await db.from("mixes").update({ apple_link: link }).eq("id", mixId));
  }
  if (his.length) {
    added += ok(await db.rpc("import_songs", { p_mix: mixId, p_owner: ownerOf(SERVICE.spotify), p_source: "spotify_playlist", p_songs: his }))!;
  }

  // Matching is the slow part, so each call does a batch and says how many are left.
  const limit = Math.min(Math.max(Number(body.limit) || 50, 1), 200);
  const waiting = ok(await db.from("mix_songs").select("id, title, artist, duration_ms").eq("mix_id", mixId)
    .eq("match_status", MATCH.pending).is("removed_at", null).order("position").limit(limit))!;
  for (const song of waiting) {
    // Spotify refuses very long searches, and one bad song must not stop the rest.
    const query = encodeURIComponent(`${cleanTitle(song.title)} ${song.artist}`.slice(0, 200));
    const found = await spotify("GET", `/search?q=${query}&type=track&limit=10`);
    if (found.status !== 200 && found.status !== 400) {
      throw new SosuError("spotify_refused", "Spotify said no. Try again later.", 502);
    }
    const match = bestMatch(song, found.body?.tracks?.items ?? []);
    ok(await db.rpc("set_match", { p_song: song.id, p_track: match?.id ?? null, p_isrc: match?.external_ids?.isrc ?? null, p_image: match?.album?.images?.[0]?.url ?? null }));
    await new Promise((done) => setTimeout(done, PAUSE_MS));
  }

  await syncPlaylist(mixId);

  // Counted by the database: a plain list stops at 1000 rows.
  const count = async (status: string) => {
    const reply = await db.from("mix_songs").select("id", { count: "exact", head: true }).eq("mix_id", mixId).eq("match_status", status).is("removed_at", null);
    ok(reply);
    return reply.count!;
  };
  return {
    sources,
    added,
    matched: await count(MATCH.matched),
    remaining: await count(MATCH.pending),
    unmatched: ok(await db.from("mix_songs").select("title, artist").eq("mix_id", mixId).eq("match_status", MATCH.unmatched).is("removed_at", null).order("title"))!,
  };
}
