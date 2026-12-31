// run: her Apple Music link and/or Tomi's Spotify playlists into a Mix, or songs she picked on her iPhone.
// Safe to repeat.
// resync: brings one of those up to date, taking out what it dropped.
// undo: takes one of your own imports back out.
// playlists: Tomi's Spotify playlists, to choose from.
import { playlistPath, playlistSongs } from "../_shared/apple.ts";
import { db, ok, type Person, requireMember, requirePerson, serve, SosuError } from "../_shared/http.ts";
import { bestMatch, cleanTitle } from "../_shared/matching.ts";
import { readPlaylist, syncPlaylist } from "../_shared/playlist.ts";
import { forPerson, spotify, spotifyOk } from "../_shared/spotify.ts";
import { CODE, MATCH, SERVICE, UUID } from "../_shared/words.ts";

const PAUSE_MS = 100; // between searches, to be gentle with Spotify

serve(async (request, body) => {
  const person = await requirePerson(request);
  try {
    if (body.action === "playlists") return { playlists: await myPlaylists(person) };
    const mixId = await requireMember(person, body.mix_id);
    if (body.action === "songs") return body.apple_link === undefined ? { songs: await listSongs(person, body.playlist_id) } : await listLink(body.apple_link);
    if (!ok(await db.rpc("claim_import", { p_mix: mixId }))) {
      throw new SosuError(CODE.importRunning, "An import is already running. Wait a moment.", 409);
    }
    try {
      if (body.undo !== undefined) return await undo(person, mixId, body.undo);
      return body.resync === undefined ? await run(person, mixId, body) : await resync(person, mixId, body);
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
    playlists.push(...page.items.filter(Boolean).map((p: any) => ({ id: p.id, name: p.name, songs: p.items?.total ?? 0, ...(p.images?.[0]?.url && { image: p.images[0].url }) })));
    if (!page.next) return playlists;
  }
}

type Result = { source: string; ok: boolean; songs?: number; error?: { code: string; message: string } };

async function spotifySongs(id: string) {
  const { tracks, complete } = await readPlaylist(id);
  if (!tracks.length) throw new SosuError("no_songs", "Found 0 songs in that Spotify playlist.", 422);
  const songs = tracks.map((t) => ({
    title: t.name,
    artist: t.artists[0].name,
    duration_ms: t.duration_ms,
    isrc: t.external_ids?.isrc ?? null,
    spotify_track_id: t.id,
    image_url: t.album?.images?.[0]?.url ?? null,
  }));
  return { songs, complete };
}

const MAX_PICKED = 2000;

// One of his playlists, to tick songs in.
async function listSongs(person: Person, id: unknown) {
  onlyTomi(person);
  if (typeof id !== "string" || !/^\w+$/.test(id)) throw new SosuError("bad_request", "Which playlist?");
  return (await spotifySongs(id)).songs.map((s) => ({
    id: s.spotify_track_id, title: s.title, artist: s.artist, isrc: s.isrc, seconds: Math.round(s.duration_ms / 1000), image: s.image_url,
  }));
}

// The songs on a pasted link, to tick. The page gives them no id, so their place in the list stands in.
async function listLink(link: string) {
  const { songs, name, cut } = await playlistSongs(link);
  return {
    name,
    cut: cut || undefined,
    songs: songs.map((s, place) => ({
      id: String(place), title: s.title, artist: s.artist, isrc: null, seconds: Math.round(s.duration_ms / 1000), image: null,
    })),
  };
}

// as the app tells whether a song is already in the Mix: by name, forgiving only letter case
const named = (song: { title: string; artist: string }) => `${song.title.toLowerCase()}\n${song.artist.toLowerCase()}`;

// The songs ticked from a link, by name. Anything odd is refused, as below.
function tickedByName(only: unknown) {
  if (!Array.isArray(only) || !only.length || only.length > MAX_PICKED || only.some((s) => typeof s?.title !== "string" || typeof s?.artist !== "string")) {
    throw new SosuError("bad_request", "Which songs?");
  }
  return new Set<string>(only.map(named));
}

// The songs he ticked. Anything odd is refused: it must never fall back to the whole playlist.
function ticked(only: unknown, ids: string[]) {
  if (only === undefined) return null;
  if (ids.length !== 1 || !Array.isArray(only) || !only.length || only.length > MAX_PICKED || only.some((id) => typeof id !== "string")) {
    throw new SosuError("bad_request", "Which songs?");
  }
  return new Set<string>(only);
}

const words = (text: unknown) =>
  typeof text === "string" && text.trim() !== "" && text.length <= 300 && !/\p{Cc}/u.test(text) && text.isWellFormed(); // half a character breaks the database

// Songs her iPhone read from one of her playlists. Only the fields named here go on to the database.
function pickedPlaylist(person: Person, body: any) {
  if (person.service !== SERVICE.apple) throw new SosuError("not_allowed", "Only she can send songs from her iPhone.", 403);
  if (body.apple_link !== undefined || body.spotify_playlist_ids !== undefined) {
    throw new SosuError("bad_request", "Send picked songs on their own.");
  }
  const { id, songs, total } = body.apple_playlist ?? {};
  if (typeof id !== "string" || !/^[\w.-]{1,100}$/.test(id)) throw new SosuError("bad_request", "Which playlist?");
  if (!Array.isArray(songs) || !songs.length || songs.length > MAX_PICKED) {
    throw new SosuError("bad_request", `Pick 1 to ${MAX_PICKED} songs.`);
  }
  if (total !== undefined && (!Number.isInteger(total) || total < 0 || total > 1_000_000)) {
    throw new SosuError("bad_request", "Which playlist?");
  }
  return {
    id,
    total: total as number | undefined,
    songs: songs.map((song: any) => {
      const { title, artist, duration_ms: ms } = song ?? {};
      if (!words(title) || !words(artist) || !Number.isInteger(ms) || ms < 1 || ms > 2_147_483_647) {
        throw new SosuError("bad_request", "One of those songs cannot be read.");
      }
      return { title, artist, duration_ms: ms };
    }),
  };
}

async function run(person: Person, mixId: string, body: any) {
  // first, so that a pick sent with anything else is refused for what it is
  const picked = body.apple_playlist === undefined ? null : pickedPlaylist(person, body);
  const ids: unknown = body.spotify_playlist_ids ?? [];
  if (!Array.isArray(ids) || ids.some((id) => typeof id !== "string" || !/^\w+$/.test(id))) {
    throw new SosuError("bad_request", "Which playlists?");
  }
  if (ids.length) onlyTomi(person);
  const linkTicks = body.only !== undefined && body.apple_link !== undefined && !ids.length ? tickedByName(body.only) : null;
  const only = linkTicks ? null : ticked(body.only, ids as string[]);
  if (body.apple_link !== undefined) playlistPath(body.apple_link);
  // older builds send none, and their imports are not written down
  const runId: unknown = body.run_id;
  if (runId !== undefined && (typeof runId !== "string" || !UUID.test(runId))) throw new SosuError("bad_request", "Which import?");

  // between two calls of one import, its line was undone: carrying on would put the songs back
  if (runId && ok(await db.from("imports").select("id").eq("mix_id", mixId).eq("run_id", runId).not("undone_at", "is", null))!.length) {
    throw new SosuError("undone", "That import was undone.", 409);
  }

  // Nothing chosen means "resync her playlist". Picked songs have nothing to do with the saved link.
  let link: string | null = null;
  if (!picked) {
    link = body.apple_link ?? (ids.length ? null : ok(await db.from("mixes").select("apple_link").eq("id", mixId).single())!.apple_link);
    if (!link && !ids.length) throw new SosuError("bad_request", "Paste her playlist link, or pick a playlist.");
  }

  const partial = new Set<string>(); // sources holding more than could be read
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

  let linkTotal = 0;
  let hers = picked ? await read("apple", async () => picked.songs)
    : link ? await read("apple", async () => {
      const page = await playlistSongs(link);
      // ticked songs are all known, however little of the playlist the page showed
      if (!page.complete && !linkTicks) partial.add(link!);
      linkTotal = page.songs.length;
      return page.songs;
    }) : [];
  if (linkTicks && hers.length) {
    hers = hers.filter((song) => linkTicks.has(named(song)));
    if (!hers.length) throw new SosuError("bad_request", "Those songs are not in that playlist.");
  }
  const his = [];
  for (const id of ids as string[]) {
    const songs = await read(id, async () => {
      const list = await spotifySongs(id);
      if (!list.complete) partial.add(id);
      return list.songs;
    });
    const wanted = only ? songs.filter((song) => only.has(song.spotify_track_id)) : songs;
    if (only && songs.length && !wanted.length) throw new SosuError("bad_request", "Those songs are not in that playlist.");
    his.push({ id, songs: wanted, total: songs.length });
  }
  if (firstFailure && sources.every((s) => !s.ok)) throw firstFailure;

  const ownerOf = await owners();
  // one line in the history for each source that could be read
  async function note(kind: "link" | "spotify" | "library", source: string, picked: boolean, songs: any[], total: number | null): Promise<string | null> {
    if (!runId) return null;
    const name = (typeof body.name === "string" && body.name.trim()) || (kind === "spotify" ? "Spotify playlist" : "Apple Music playlist");
    return ok(await db.from("imports").upsert(
      { mix_id: mixId, run_id: runId, person_id: person.id, kind, source, name: name.slice(0, 100), picked, total, read_all: !partial.has(source),
        songs: songs.map((s) => ({ id: s.spotify_track_id, title: s.title, artist: s.artist })) },
      { onConflict: "mix_id,run_id,source" },
    ).select("id").single())!.id;
  }
  let added = 0;
  if (hers.length) {
    const p_revive = !!linkTicks || body.apple_playlist?.picked === true;
    const p_import = picked
      ? await note("library", `library:${picked.id}`, p_revive, hers, picked.total ?? (p_revive ? null : hers.length))
      : await note("link", link!, !!linkTicks, hers, linkTotal);
    added += ok(await db.rpc("import_songs", { p_mix: mixId, p_owner: ownerOf(SERVICE.apple), p_source: "apple_playlist", p_songs: hers, p_import, p_revive }))!;
    // only a whole import saves the link: a later blank import must not pull what was not ticked
    if (link && !linkTicks) ok(await db.from("mixes").update({ apple_link: link }).eq("id", mixId));
  }
  for (const { id, songs, total } of his) {
    if (!songs.length) continue; // it could not be read
    const p_import = await note("spotify", id, !!only, songs, total);
    added += ok(await db.rpc("import_songs", { p_mix: mixId, p_owner: ownerOf(SERVICE.spotify), p_source: "spotify_playlist", p_songs: songs, p_import, p_revive: !!only }))!;
  }

  const rest = await matchSome(mixId, body.limit);

  // Asked of the database, so a reply the phone never got does not turn into "0 new" on the next try.
  const broughtIn = async () => {
    const reply = await db.from("mix_songs").select("id, imports!inner(run_id)", { count: "exact", head: true })
      .eq("mix_id", mixId).eq("imports.run_id", runId as string).neq("match_status", MATCH.duplicate);
    ok(reply);
    return reply.count!;
  };
  return { ...(runId ? { run_added: await broughtIn() } : {}), sources, added, ...rest };
}

async function owners() {
  const people = ok(await db.from("people").select("user_id, service"))!;
  return (service: string) => people.find((p) => p.service === service)?.user_id;
}

// Matching is the slow part, so each call does a batch and says how many are left. Then the Spotify copy follows.
async function matchSome(mixId: string, asked: unknown) {
  const limit = Math.min(Math.max(Number(asked) || 50, 1), 200);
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
    matched: await count(MATCH.matched),
    remaining: await count(MATCH.pending),
    unmatched: ok(await db.from("mix_songs").select("title, artist").eq("mix_id", mixId).eq("match_status", MATCH.unmatched).is("removed_at", null).order("title"))!,
  };
}

// The whole source as it is now. Anything unreadable is an error, so nothing is changed on a guess.
async function current(person: Person, kind: string, source: string, body: any) {
  if (kind === "spotify") {
    onlyTomi(person);
    return await spotifySongs(source);
  }
  if (kind === "link") return await playlistSongs(source);
  const { songs, total } = pickedPlaylist(person, body);
  return { songs, complete: !(songs.length < (total ?? 0)) };
}

async function resync(person: Person, mixId: string, body: any) {
  const { source, mode, ask, ok: agreed } = body.resync ?? {};
  const runId: unknown = body.run_id;
  if (typeof source !== "string" || !source || (mode !== "picks" && mode !== "all")) throw new SosuError("bad_request", "Resync what?");
  if (typeof runId !== "string" || !UUID.test(runId)) throw new SosuError("bad_request", "Which import?");
  if (body.apple_link !== undefined || body.spotify_playlist_ids !== undefined || body.only !== undefined) {
    throw new SosuError("bad_request", "Resync one playlist on its own.");
  }
  const history = ok(await db.from("imports").select("id, run_id, person_id, kind, picked, resync_mode")
    .eq("mix_id", mixId).eq("source", source).is("undone_at", null).order("created_at", { ascending: false }))!;
  if (!history.length) throw new SosuError("no_such_source", "That playlist has not been imported.", 404);
  if (!history.some((line) => line.person_id === person.id)) {
    throw new SosuError("not_allowed", "Only the person who imported that playlist can resync it.", 403);
  }
  const { kind } = history[0];
  // another playlist's songs here would look like everything was dropped
  const sent = body.apple_playlist === undefined ? undefined : `library:${body.apple_playlist?.id}`;
  if (sent !== (kind === "library" ? source : undefined)) throw new SosuError("bad_request", "Which playlist?");

  // a repeat of a call whose reply was lost, or the next batch: the songs are already in
  const done = history.find((line) => line.run_id === runId);
  if (done && done.resync_mode !== mode) throw new SosuError("bad_request", "Which import?");
  let line: string | undefined = done?.id;
  if (!line) {
    if (mode === "picks" && history.some((l) => !l.picked)) {
      throw new SosuError("bad_request", "All of that playlist was imported, so resync all of it.");
    }
    const { songs, complete } = await current(person, kind, source, body);
    const ownerOf = await owners();
    const made = await db.rpc("resync_songs", {
      p_mix: mixId, p_person: person.id, p_owner: ownerOf(kind === "spotify" ? SERVICE.spotify : SERVICE.apple),
      p_source: source, p_mode: mode, p_run: runId, p_songs: songs, p_read_all: complete, p_ask: ask === true && agreed !== true,
    });
    if (made.error?.code === "SR001") return { confirm: Number(made.error.message) };
    line = ok(made) as string;
  }

  const rest = await matchSome(mixId, body.limit);
  // counted after matching, which can find that a removed song is still there under a new name
  const { added, removed, songs } = ok(await db.rpc("resync_counts", { p_import: line })) as { added: number; removed: number; songs: number };
  return { sources: [{ source: kind === "spotify" ? source : "apple", ok: true, songs }], added, run_added: added, removed, ...rest };
}

async function undo(person: Person, mixId: string, id: unknown) {
  if (typeof id !== "string" || !UUID.test(id)) throw new SosuError("bad_request", "Undo what?");
  const line = ok(await db.from("imports").select("person_id, resync_mode").eq("mix_id", mixId).eq("id", id).maybeSingle());
  if (!line) throw new SosuError("no_such_import", "That import is not there any more.", 404);
  if (line.person_id !== person.id) throw new SosuError("not_allowed", "You can only undo your own imports.", 403);
  if (line.resync_mode) throw new SosuError("bad_request", "A resync cannot be undone.");
  const reply = ok(await db.rpc("undo_import", { p_mix: mixId, p_import: id })) as { removed: number; blocked: string[]; cut: string[]; cut_theirs: string[] };
  try {
    await syncPlaylist(mixId);
  } catch (error) {
    if (!(error instanceof SosuError)) throw error; // Spotify is in trouble: the undo is done, and the next sync takes the songs off
  }
  return reply;
}
