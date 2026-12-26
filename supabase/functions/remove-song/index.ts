// Takes a song out of a Mix. sosu forgets it at once; the Spotify copy follows.
import { db, ok, requireMember, requirePerson, serve, SosuError } from "../_shared/http.ts";
import { syncPlaylistInTurn } from "../_shared/playlist.ts";
import { UUID } from "../_shared/words.ts";

serve(async (request, body) => {
  const person = await requirePerson(request);
  if (typeof body.song_id !== "string" || !UUID.test(body.song_id)) {
    throw new SosuError("bad_request", "Which song?");
  }
  const song = ok(await db.from("mix_songs").select("mix_id").eq("id", body.song_id).maybeSingle());
  if (!song) throw new SosuError("bad_request", "That song is not in a Mix.");
  const mixId = await requireMember(person, song.mix_id);
  ok(await db.from("mix_songs").update({ removed_at: new Date().toISOString(), taken_off_at: null })
    .eq("id", body.song_id).is("removed_at", null));
  try {
    await syncPlaylistInTurn(mixId);
  } catch (error) {
    if (!(error instanceof SosuError)) throw error; // Spotify is in trouble: the next sync takes it out
  }
  return { removed: true };
});
