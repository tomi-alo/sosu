// Takes songs out of a Mix. sosu forgets them at once; the Spotify copy follows.
import { db, ok, requireMember, requirePerson, serve, SosuError } from "../_shared/http.ts";
import { syncPlaylistInTurn } from "../_shared/playlist.ts";
import { UUID } from "../_shared/words.ts";

const MOST = 500;

serve(async (request, body) => {
  const person = await requirePerson(request);
  const ids = readIds(body);
  const song = ok(await db.from("mix_songs").select("mix_id").eq("id", ids[0]).maybeSingle());
  if (!song) throw new SosuError("bad_request", "That song is not in a Mix.");
  const mixId = await requireMember(person, song.mix_id);
  if (!ok(await db.rpc("remove_songs", { p_mix: mixId, p_songs: ids }))) {
    throw new SosuError("bad_request", "Those songs are not all in one Mix.");
  }
  try {
    await syncPlaylistInTurn(mixId);
  } catch (error) {
    if (!(error instanceof SosuError)) throw error; // Spotify is in trouble: the next sync takes them out
  }
  return { removed: true };
});

// song_id is what build 8 sends; song_ids is many at once.
function readIds(body: { song_id?: unknown; song_ids?: unknown }): string[] {
  if (body.song_id !== undefined && body.song_ids !== undefined) throw new SosuError("bad_request", "Which songs?");
  const ids = body.song_ids ?? [body.song_id];
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > MOST || !ids.every((id) => typeof id === "string" && UUID.test(id))) {
    throw new SosuError("bad_request", body.song_ids === undefined ? "Which song?" : `Pick between 1 and ${MOST} songs.`);
  }
  return ids;
}
