// The pretend music world inside the fake: a Spotify catalog, Tomi's playlists, her Apple page, a player.
import type { Fake } from "./fake.ts";

export type Track = {
  id: string; uri: string; type: "track"; name: string; duration_ms: number;
  artists: { name: string }[]; external_ids: { isrc?: string };
};

export const track = (name: string, artist: string, ms = 200_000): Track => {
  const id = `${name}-${artist}`.replace(/[^A-Za-z0-9]/g, "").padEnd(22, "x").slice(0, 22);
  return { id, uri: `spotify:track:${id}`, type: "track", name, duration_ms: ms, artists: [{ name: artist }], external_ids: { isrc: `ISRC-${id}` } };
};

export const appleSong = (title: string, artistName: string, duration = 200_000) => ({ title, artistName, duration });
export const APPLE_LINK = "https://music.apple.com/ca/playlist/hers/pl.u-abc123";

export function musicWorld(fake: Fake) {
  const world = {
    catalog: [] as Track[],
    apple: [] as ReturnType<typeof appleSong>[],
    mine: {} as Record<string, { name: string; tracks: Track[] }>, // Tomi's playlists
    made: {} as Record<string, string[]>, // playlists sosu created: id -> track uris
    reset() {
      world.catalog = [];
      world.apple = [];
      world.mine = {};
      world.made = {};
    },
  };

  fake.addDefault((call) => {
    const path = call.path.replace(/^\/spotify/, "");
    if (call.path.startsWith("/apple/")) {
      const data = { data: [{ data: { sections: [{ items: [{ title: "header" }] }, { items: world.apple }] } }] };
      return { text: `<html><script type="application/json" id="serialized-server-data">${JSON.stringify(data)}</script></html>` };
    }
    if (call.path === path) return undefined; // not a Spotify call

    if (call.method === "GET" && path === "/search") {
      const q = call.query.get("q")!.toLowerCase();
      const items = world.catalog.filter((t) => q.includes(t.name.toLowerCase().replace(/ \(feat\..*\)/, ""))).slice(0, Number(call.query.get("limit")));
      return { body: { tracks: { items } } };
    }
    if (path === "/me/playlists") {
      if (call.method === "GET") {
        const items = Object.entries(world.mine).map(([id, p]) => ({ id, name: p.name, items: { total: p.tracks.length } }));
        return { body: { items, next: null, total: items.length } };
      }
      const id = `made${Object.keys(world.made).length + 1}`;
      world.made[id] = [];
      return { status: 201, body: { id } };
    }
    const items = path.match(/^\/playlists\/(\w+)\/items$/);
    if (items) {
      const id = items[1];
      if (call.method === "POST") {
        if (!world.made[id]) return { status: 404 };
        if (call.body.uris.length > 100) return { status: 400 };
        world.made[id].push(...call.body.uris);
        return { status: 201, body: { snapshot_id: "s" } };
      }
      const tracks = world.mine[id]?.tracks ?? world.made[id]?.map((uri) => ({ uri, id: uri.split(":")[2], type: "track" }));
      if (!tracks) return { status: 404 };
      const offset = Number(call.query.get("offset") ?? 0);
      const page = tracks.slice(offset, offset + Number(call.query.get("limit") ?? 100));
      const next = offset + page.length < tracks.length ? "more" : null;
      return { body: { items: page.map((item) => ({ item })), next, total: tracks.length } };
    }
    return undefined;
  });
  return world;
}
