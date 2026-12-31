// Spotify can play another copy of a song under its own ID. sosu goes by the ID it already has.
import { db, ok } from "./http.ts";
import { cleanTitle } from "./matching.ts";
import { MATCH } from "./words.ts";

const same = (item: any, row: any) =>
  cleanTitle(row.title ?? "").toLowerCase() === cleanTitle(item.name ?? "").toLowerCase() &&
  (row.artist ?? "").split(",")[0].toLowerCase() === (item.artists?.[0]?.name ?? "").toLowerCase();

// null = sosu has no such song
export async function knownId(sessionId: string, mixId: string, item: any): Promise<string | null> {
  const ids = [item.id, item.linked_from?.id].filter(Boolean);
  const queued = ok(await db.from("queue_items").select("spotify_track_id, title, artist, status").eq("session_id", sessionId))!;
  const mix = () => db.from("mix_songs").select("spotify_track_id, title, artist").eq("mix_id", mixId)
    .eq("match_status", MATCH.matched).is("removed_at", null);
  // the exact ID wins over a name two songs share
  const exact = queued.find((row) => ids.includes(row.spotify_track_id)) ?? ok(await mix().in("spotify_track_id", ids).limit(1))![0];
  if (exact) return exact.spotify_track_id;
  if (!item.name) return null;
  // the queue first: the song being waited for is the likelier one
  const waiting = [...queued].sort((a, b) => Number(b.status === "sent") - Number(a.status === "sent"));
  return (waiting.find((row) => same(item, row)) ?? ok(await mix())!.find((row) => same(item, row)))?.spotify_track_id ?? null;
}
