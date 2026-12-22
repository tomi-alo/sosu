// A search result, into the Mix (to: "mix") or to play next (to: "queue").
import { db, ok, type Person, requireMember, requirePerson, serve, SosuError } from "../_shared/http.ts";
import { syncPlaylistInTurn } from "../_shared/playlist.ts";
import { forPerson } from "../_shared/spotify.ts";
import { tick } from "../_shared/tick.ts";

serve(async (request, body) => {
  const person = await requirePerson(request);
  const mixId = await requireMember(person, body.mix_id);
  const song = readTrack(body.track);
  try {
    if (body.to === "mix") return await toMix(person, mixId, song);
    if (body.to === "queue") return await toQueue(person, mixId, song);
    throw new SosuError("bad_request", "Add it to the Mix or to the queue?");
  } catch (error) {
    throw forPerson(error, person);
  }
});

// Only the shape of a search result gets through.
function readTrack(t: any) {
  const text = (v: unknown) => typeof v === "string" && v.length > 0 && v.length <= 500;
  if (!t || !/^[A-Za-z0-9]{1,64}$/.test(t.spotify_track_id) || !text(t.title) || !text(t.artist) ||
      !Number.isInteger(t.duration_ms) || (t.isrc != null && !text(t.isrc))) {
    throw new SosuError("bad_request", "Pick a song from the search results.");
  }
  const { spotify_track_id, title, artist, duration_ms } = t;
  return { spotify_track_id, title, artist, duration_ms, isrc: (t.isrc ?? null) as string | null };
}
type Song = ReturnType<typeof readTrack>;

async function toMix(person: Person, mixId: string, song: Song) {
  const added = ok(await db.rpc("import_songs", { p_mix: mixId, p_owner: person.id, p_source: "search", p_songs: [song] }));
  await syncPlaylistInTurn(mixId);
  return { already: added === 0 };
}

async function toQueue(person: Person, mixId: string, song: Song) {
  ok(await db.rpc("end_idle_sessions"));
  const drive = ok(await db.from("sessions").select("id").eq("mix_id", mixId).is("ended_at", null).maybeSingle());
  if (!drive) throw new SosuError("no_drive", "Nobody is on aux yet.", 409);
  const item = ok(await db.rpc("queue_add_track", {
    p_mix: mixId, p_who: person.id, p_track: song.spotify_track_id, p_isrc: song.isrc,
    p_title: song.title, p_artist: song.artist, p_ms: song.duration_ms,
  }));
  await tick(); // hand it to Spotify now if the slot is free
  return { item_id: item };
}
