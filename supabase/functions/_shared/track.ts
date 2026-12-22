import { SosuError } from "./http.ts";

// A search result sent back by a phone. Only that shape gets through.
export function readTrack(t: any) {
  const text = (v: unknown) => typeof v === "string" && v.length > 0 && v.length <= 500;
  if (!t || !/^[A-Za-z0-9]{1,64}$/.test(t.spotify_track_id) || !text(t.title) || !text(t.artist) ||
      !Number.isInteger(t.duration_ms) || (t.isrc != null && !text(t.isrc))) {
    throw new SosuError("bad_request", "Pick a song from the search results.");
  }
  const { spotify_track_id, title, artist, duration_ms } = t;
  return { spotify_track_id, title, artist, duration_ms, isrc: (t.isrc ?? null) as string | null };
}
