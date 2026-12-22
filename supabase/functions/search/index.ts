// Spotify's catalog, searched with Tomi's login, for either of us.
import { requirePerson, serve, SosuError } from "../_shared/http.ts";
import { forPerson, spotifyOk } from "../_shared/spotify.ts";

serve(async (request, body) => {
  const person = await requirePerson(request);
  const q = typeof body.q === "string" ? body.q.trim() : "";
  if (!q || q.length > 200) throw new SosuError("bad_request", "Type a song or an artist.");
  try {
    // 10 is the most Spotify gives an app like ours; asking for more is an error.
    const found = await spotifyOk("GET", `/search?${new URLSearchParams({ q, type: "track", limit: "10" })}`);
    return {
      results: found.tracks.items.map((t: any) => ({
        spotify_track_id: t.id,
        isrc: t.external_ids?.isrc ?? null,
        title: t.name,
        artist: t.artists[0].name,
        duration_ms: t.duration_ms,
        image: t.album?.images?.[0]?.url ?? null,
      })),
    };
  } catch (error) {
    throw forPerson(error, person);
  }
});
