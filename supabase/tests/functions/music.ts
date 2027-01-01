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

export type Device = { id: string; name: string; type: string; is_active: boolean; is_restricted: boolean };
export type Player = { is_playing: boolean; device: Device; progress_ms: number; item: { id: string; uri: string; type: string } };
export const PHONE: Device = { id: "phone1", name: "Tomi's iPhone", type: "Smartphone", is_active: true, is_restricted: false };

export function musicWorld(fake: Fake) {
  const world = {
    catalog: [] as Track[],
    apple: [] as ReturnType<typeof appleSong>[],
    mine: {} as Record<string, { name: string; tracks: Track[] }>, // Tomi's playlists
    made: {} as Record<string, string[]>, // playlists sosu created: id -> track uris
    devices: [] as Device[],
    player: null as null | Player, // null: Spotify is closed or idle
    queue: [] as string[], // Spotify's own queue, which nobody can edit
    context: [] as string[], // what plays after that: the rest of the playlist
    shuffle: false,
    // The current song ends (or is skipped): Spotify's queue goes first.
    nextSong(uri = world.queue.shift()) {
      world.player!.item = { id: uri!.split(":")[2], uri: uri!, type: "track" };
      world.player!.progress_ms = 0;
    },
    reset() {
      world.catalog = [];
      world.apple = [];
      world.mine = {};
      world.made = {};
      world.devices = [{ ...PHONE }];
      world.player = null;
      world.queue = [];
      world.context = [];
      world.shuffle = false;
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
        const asked = fake.calls.filter((c) => c.method === "POST" && c.path === call.path);
        const ids = Object.keys(world.made);
        const made = ids.map((id, at) => {
          const { name, description } = asked[asked.length - ids.length + at]?.body ?? {};
          return { id, name, description, items: { total: world.made[id].length } };
        });
        const items = [...Object.entries(world.mine).map(([id, p]) => ({ id, name: p.name, items: { total: p.tracks.length } })), ...made];
        return { body: { items, next: null, total: items.length } };
      }
      const id = `made${Object.keys(world.made).length + 1}`;
      world.made[id] = [];
      return { status: 201, body: { id } };
    }
    if (path === "/me/player/devices") return { body: { devices: world.devices } };
    if (path === "/me/player" && call.method === "PUT") return { status: 204 }; // hand the player to a device
    if (path === "/me/player" && call.method === "GET") {
      return world.player ? { body: { ...world.player, shuffle_state: world.shuffle } } : { status: 204 };
    }
    if (path === "/me/player/play") {
      const named = call.query.get("device_id");
      const device = named ? world.devices.find((d) => d.id === named) : world.player?.device;
      if (!device) return { status: 404, body: { error: { reason: "NO_ACTIVE_DEVICE" } } };
      if (!call.body) {
        if (world.player!.is_playing) return { status: 403 }; // Spotify's answer to "play" while playing
        world.player!.is_playing = true;
        return { status: 204 };
      }
      const list: string[] = call.body.uris ?? world.made[call.body.context_uri.split(":")[2]] ?? [];
      const at = call.body.offset ? list.indexOf(call.body.offset.uri) : 0;
      if (at < 0) return { status: 404 };
      world.queue = []; // as on a real phone: a new start empties Spotify's queue
      world.context = list.slice(at + 1);
      const uri = list[at] ?? "spotify:track:none";
      world.player = { is_playing: true, device, progress_ms: call.body.position_ms ?? 0, item: { id: uri.split(":")[2], uri, type: "track" } };
      return { status: 204 };
    }
    if (path === "/me/player/shuffle") {
      if (!world.player) return { status: 404 };
      world.shuffle = call.query.get("state") === "true";
      return { status: 204 };
    }
    if (path === "/me/player/repeat") return world.player ? { status: 204 } : { status: 404 };
    if (path === "/me/player/seek") {
      if (!world.player) return { status: 404 };
      world.player.progress_ms = Number(call.query.get("position_ms"));
      return { status: 204 };
    }
    if (path === "/me/player/pause") {
      if (!world.player) return { status: 404 };
      if (!world.player.is_playing) return { status: 403 };
      world.player.is_playing = false;
      return { status: 204 };
    }
    if (path === "/me/player/next") {
      if (!world.player) return { status: 404 };
      world.nextSong(world.queue.shift() ?? world.context.shift() ?? "spotify:track:autoplay");
      return { status: 204 };
    }
    if (path === "/me/player/queue" && call.method === "GET") {
      if (!world.player) return { status: 204 };
      const next = [...world.queue, ...world.context].map((uri) => ({ id: uri.split(":")[2], uri }));
      return { body: { currently_playing: world.player.item, queue: next } };
    }
    if (path === "/me/player/queue") {
      if (!world.player) return { status: 404, body: { error: { reason: "NO_ACTIVE_DEVICE" } } };
      world.queue.push(call.query.get("uri")!);
      return { status: 204 };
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
      if (call.method === "DELETE") {
        if (!world.made[id]) return { status: 404 };
        const gone = new Set(call.body.items.map((item: { uri: string }) => item.uri));
        world.made[id] = world.made[id].filter((uri) => !gone.has(uri));
        return { body: { snapshot_id: "s" } };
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
