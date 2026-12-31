// Reads the songs off a public Apple Music playlist page (spikes/apple-scrape). Apple can change the page any day.
import { SosuError } from "./http.ts";

const BASE = Deno.env.get("APPLE_BASE_URL") ?? "https://music.apple.com";

// The server fetches whatever this returns, so only Apple playlist addresses get through.
export function playlistPath(link: unknown): string {
  const url = typeof link === "string" && URL.canParse(link) ? new URL(link) : null;
  if (url?.protocol !== "https:" || url.host !== "music.apple.com" || !url.pathname.includes("/playlist/")) {
    throw new SosuError("bad_link", "That is not an Apple Music playlist link.");
  }
  return url.pathname + url.search;
}

export async function playlistSongs(link: string) {
  const path = playlistPath(link);
  let html: string;
  try {
    const response = await fetch(BASE + path, { signal: AbortSignal.timeout(20_000) });
    if (!response.ok) throw new Error();
    html = await response.text();
  } catch {
    throw new SosuError("apple_unreachable", "Apple would not open that playlist. Check the link and try again.", 502);
  }

  let items: any[] = [];
  try {
    const block = html.match(/<script[^>]*id="serialized-server-data"[^>]*>(.*?)<\/script>/s);
    const sections = JSON.parse(block![1]).data[0].data.sections;
    items = sections.find((s: any) => s.items?.[0]?.artistName)?.items ?? [];
  } catch {
    // no data block, or a new shape: the same as finding nothing
  }
  const songs = items
    .filter((i) => i.title && i.artistName && i.duration > 0) // matching needs the length
    .map((i) => ({ title: String(i.title), artist: String(i.artistName), duration_ms: Math.round(i.duration) }));
  if (!songs.length) {
    throw new SosuError("no_songs", "Found 0 songs on her playlist page. Is it public? Apple may have changed the page.", 422);
  }
  // the page says how many songs the playlist has, and may show fewer
  const claimed = Number(html.match(/<meta[^>]*"music:song_count"[^>]*content="(\d+)"/)?.[1] ?? 0);
  return { songs, complete: songs.length === items.length && !(songs.length < claimed) };
}
