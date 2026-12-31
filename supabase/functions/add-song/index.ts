// A search result, into the Mix (to: "mix") or to play next (to: "queue"). "sync" brings the Mix's Spotify
// copy up to date after a song was copied in by the database, which cannot call Spotify.
import { db, ok, type Person, requireMember, requirePerson, serve, SosuError } from "../_shared/http.ts";
import { syncPlaylistInTurn } from "../_shared/playlist.ts";
import { forPerson } from "../_shared/spotify.ts";
import { tick } from "../_shared/tick.ts";
import { readTrack } from "../_shared/track.ts";

serve(async (request, body) => {
  const person = await requirePerson(request);
  const mixId = await requireMember(person, body.mix_id);
  try {
    if (body.to === "sync") {
      await syncPlaylistInTurn(mixId);
      return { synced: true };
    }
    const song = readTrack(body.track);
    if (body.to === "mix") return await toMix(person, mixId, song);
    if (body.to === "queue") return await toQueue(person, mixId, song);
    throw new SosuError("bad_request", "Add it to the Mix or to the queue?");
  } catch (error) {
    throw forPerson(error, person);
  }
});

type Song = ReturnType<typeof readTrack>;

async function toMix(person: Person, mixId: string, song: Song) {
  const added = ok(await db.rpc("import_songs", { p_mix: mixId, p_owner: person.id, p_source: "search", p_songs: [song] }));
  try {
    await syncPlaylistInTurn(mixId);
  } catch (error) {
    if (!(error instanceof SosuError)) throw error; // Spotify is in trouble: the song is in, and the next sync copies it
  }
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
