import { SosuError } from "./http.ts";

// A search result sent back by a phone. Only that shape gets through.
export function readTrack(t: any) {
  const text = (v: unknown) => typeof v === "string" && v.length > 0 && v.length <= 500;
  if (!t || typeof t.spotify_track_id !== "string" || !/^[A-Za-z0-9]{22}$/.test(t.spotify_track_id) || !text(t.title) || !text(t.artist) ||
      !Number.isInteger(t.duration_ms) || t.duration_ms < 0 || t.duration_ms > 86_400_000 || (t.isrc != null && !text(t.isrc))) {
    throw new SosuError("bad_request", "Pick a song from the search results.");
  }
  const { spotify_track_id, title, artist, duration_ms } = t;
  // a cover is a nicety: a bad one is left out rather than refused
  const image_url = text(t.image) && t.image.startsWith("https://") ? (t.image as string) : null;
  return { spotify_track_id, title, artist, duration_ms, image_url, isrc: (t.isrc ?? null) as string | null };
}
