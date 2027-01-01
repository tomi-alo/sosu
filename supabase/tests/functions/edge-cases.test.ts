// Each test does the bad thing: lost replies, taps that cross, bad input, and calls a phone must never make.
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { startFake, type Fake } from "./fake.ts";
import { appleSong, APPLE_LINK, musicWorld, track } from "./music.ts";
import { admin, invoke, makeWorld, rpc, type Person, type World } from "./helpers.ts";

const PLAY = "PUT /spotify/me/player/play";
const PAUSE = "PUT /spotify/me/player/pause";
const NEXT = "POST /spotify/me/player/next";
const QUEUE = "POST /spotify/me/player/queue";
const ADD = "POST /spotify/playlists/made1/items";
let world: World;
let fake: Fake;
let music: ReturnType<typeof musicWorld>;
let songs: Record<string, any>;

before(async () => {
  fake = await startFake();
  music = musicWorld(fake);
});
after(() => fake.close());

beforeEach(async () => {
  fake.reset();
  music.reset();
  world = await makeWorld();
  await invoke("spotify-login", world.tomi, { action: "connect", code: "c", code_verifier: "v", redirect_uri: "sosu://callback" });
  music.mine = { road1: { name: "Road", tracks: ["One", "Two", "Three"].map((n) => track(n, "Band")) } };
  assert.equal((await importRoad()).status, 200);
  songs = Object.fromEntries((await admin.select("mix_songs")).map((s) => [s.title, s]));
  fake.calls.length = 0;
});

const importRoad = () => invoke("import", world.tomi, { mix_id: world.carMix, spotify_playlist_ids: ["road1"] });
const onAux = () => invoke("on-aux", world.tomi, { mix_id: world.carMix });
const tick = () => invoke("tick", null, {}, { "x-tick-secret": "local-test-tick-secret" });
const player = (who: Person, action: string, what: object = {}) => invoke("player", who, { mix_id: world.carMix, action, ...what });
const active = () => admin.select("sessions", "ended_at=is.null");
const items = () => admin.select("queue_items", "order=position.asc");
const now = () => music.player!.item.uri;
const uri = (title: string) => `spotify:track:${songs[title].spotify_track_id}`;
const queued = async (title: string): Promise<string> => (await rpc("queue_add", world.her, { p_mix: world.carMix, p_song: songs[title].id })).body;
// Let the short "do not trust looks yet" window after a play pass.
const settle = () => admin.update("sessions", "ended_at=is.null", { looked_at: new Date(Date.now() - 1000).toISOString() });
const drive = async () => {
  assert.equal((await onAux()).status, 200);
  await tick();
  fake.calls.length = 0;
};
// A matched song that has not reached the Spotify playlist yet.
const unsent = (name: string) => {
  const t = track(name, "Band");
  return admin.insert("mix_songs", { mix_id: world.carMix, title: name, artist: "Band", source: "search", spotify_track_id: t.id, match_status: "matched" });
};
// Answer one call differently, then behave normally again.
const once = (route: string, answer: () => any) => {
  let used = false;
  fake.on(route, async () => {
    if (used) return undefined;
    used = true;
    return await answer();
  });
};

test("1: a new song Spotify will not take does not stop the drive from starting", async () => {
  await unsent("Fresh");
  fake.on(ADD, { status: 503 });
  const reply = await onAux();
  assert.equal(reply.status, 200, reply.text);
  assert.equal(music.player?.is_playing, true);
});

test("2: one song Spotify refuses does not block the good one behind it", async () => {
  const bad = await unsent("Broken");
  const good = await unsent("Fine");
  fake.on(ADD, (call) => call.body.uris.includes(`spotify:track:${bad.spotify_track_id}`) ? { status: 400 } : undefined);
  const reply = await importRoad();
  assert.equal(reply.status, 200, reply.text);
  assert.equal(fake.to(ADD).length, 3, "the batch, then each of the two once");
  assert.ok(music.made.made1.includes(`spotify:track:${good.spotify_track_id}`), "the good song arrived");
  const status = Object.fromEntries((await admin.select("mix_songs")).map((s) => [s.id, s.sync_status]));
  assert.equal(status[good.id], "sent");
  assert.equal(status[bad.id], "failed");
});

test("3: ending while the music is still starting leaves no music behind", async () => {
  once(PLAY, async () => void (await player(world.her, "end")));
  const reply = await onAux();
  assert.notEqual(reply.status, 200, "must not claim the drive started");
  assert.equal(music.player?.is_playing ?? false, false);
  assert.equal((await active()).length, 0);
});

test("4: a queued song that was played, with the reply lost, is not sent to Spotify again", async () => {
  await drive();
  const id = await queued("Three");
  fake.on(PLAY, () => {
    music.nextSong(uri("Three"));
    return { status: 503 };
  });
  assert.equal((await player(world.tomi, "play", { item_id: id })).status, 503);
  await settle();
  await tick();
  assert.equal(fake.to(QUEUE).length, 0);
  assert.notEqual((await items())[0].status, "waiting");
});

test("5: tapping the song that just started does not skip it", async () => {
  await drive();
  const id = await queued("Three");
  await tick();
  music.nextSong(); // it starts in Spotify before sosu has looked
  const reply = await player(world.tomi, "play", { item_id: id });
  assert.equal(reply.status, 200, reply.text);
  assert.equal(now(), uri("Three"));
});

test("6: End pauses the music even if the timer let the drive go stale", async () => {
  await drive();
  await admin.update("sessions", "ended_at=is.null", { last_activity_at: new Date(Date.now() - 61 * 60_000).toISOString() });
  const reply = await player(world.tomi, "end");
  assert.ok(!reply.body.paused || !music.player!.is_playing, "said paused while the music plays");
  assert.equal(music.player!.is_playing, false);
});

test("7: nothing is handed to Spotify after End was tapped", async () => {
  await drive();
  await queued("Three");
  once(PAUSE, async () => void (await tick()));
  assert.equal((await player(world.her, "end")).status, 200);
  assert.equal(fake.to(PAUSE).length, 1);
  assert.equal(fake.to(QUEUE).length, 0);
});

test("8: after a next that failed, tapping again really skips", async () => {
  await drive();
  once(NEXT, () => ({ status: 404 }));
  assert.equal((await player(world.her, "next")).status, 409);
  assert.equal((await player(world.her, "next")).status, 200);
  assert.equal(now(), uri("Two"));
});

test("9: a lost reply to 'make the playlist' does not leave a second Car Mix", async () => {
  await admin.update("mixes", `id=eq.${world.carMix}`, { spotify_playlist_id: null });
  await admin.update("mix_songs", "mix_id=not.is.null", { sync_status: "pending" });
  music.made = {};
  once("POST /spotify/me/playlists", () => {
    music.made.lost = [];
    return "hang";
  });
  await importRoad();
  await importRoad();
  assert.equal(Object.keys(music.made).length, 1);
});

const forgetCopy = async () => {
  await admin.update("mixes", `id=eq.${world.carMix}`, { spotify_playlist_id: null });
  await admin.update("mix_songs", "mix_id=not.is.null", { sync_status: "pending" });
  music.made = {};
};
const copyId = async () => (await admin.select("mixes", `id=eq.${world.carMix}`))[0].spotify_playlist_id;

test("9: the lost playlist is found behind a full page of others, and the songs go into it", async () => {
  await forgetCopy();
  once("POST /spotify/me/playlists", () => {
    music.made.lost = [];
    return "hang";
  });
  await importRoad();
  const { description } = fake.to("POST /spotify/me/playlists")[0].body;
  fake.on("GET /spotify/me/playlists", (call) => call.query.get("offset") === "0"
    ? { body: { items: [null, ...Array.from({ length: 49 }, (_, n) => ({ id: `other${n}`, name: "Other", description: null }))], next: "more" } }
    : { body: { items: [{ id: "lost", name: "Car Mix", description }], next: null } });
  await importRoad();
  assert.equal(await copyId(), "lost");
  assert.equal(music.made.lost.length, 3);
});

test("9: Tomi's own playlist with the Mix's name is never taken for the copy", async () => {
  await forgetCopy();
  const { name } = (await admin.select("mixes", `id=eq.${world.carMix}`))[0];
  music.mine.own = { name, tracks: [track("Mine", "Band")] };
  assert.equal((await importRoad()).status, 200);
  assert.equal(await copyId(), "made1");
});

test("9: a list Spotify will not show does not stop a new Mix from getting its copy", async () => {
  await forgetCopy();
  fake.on("GET /spotify/me/playlists", { status: 403 });
  assert.equal((await importRoad()).status, 200);
  assert.equal(await copyId(), "made1");
});

test("10: a made-up search result is refused and nothing is stored", async () => {
  const good = { spotify_track_id: track("Extra", "Guest").id, title: "Extra", artist: "Guest", duration_ms: 1000 };
  const before = (await admin.select("mix_songs")).length;
  for (const bad of [{ spotify_track_id: "abc" }, { spotify_track_id: [good.spotify_track_id] }, { duration_ms: 3_000_000_000 }, { duration_ms: -1 }]) {
    const reply = await invoke("add-song", world.her, { mix_id: world.carMix, to: "mix", track: { ...good, ...bad } });
    assert.equal(reply.status, 400, `${JSON.stringify(bad)} -> ${reply.text}`);
  }
  assert.equal((await admin.select("mix_songs")).length, before);
});

test("11: an Apple page without song lengths is a loud error, not 'unmatched' for good", async () => {
  music.apple = [{ title: "Essence", artistName: "Wizkid" } as ReturnType<typeof appleSong>];
  const reply = await invoke("import", world.her, { mix_id: world.carMix, apple_link: APPLE_LINK });
  assert.equal(reply.body.error?.code, "no_songs", reply.text);
  assert.equal((await admin.select("mix_songs", "source=eq.apple_playlist")).length, 0);
});

test("12: no phone can call the server-only database functions", async () => {
  const id = world.carMix;
  const calls: [string, object][] = [
    ["import_songs", { p_mix: id, p_owner: world.her.id, p_source: "search", p_songs: [] }],
    ["set_match", { p_song: id, p_track: "x", p_isrc: "y" }],
    ["claim_import", { p_mix: id }],
    ["queue_add_track", { p_mix: id, p_who: world.her.id, p_track: "x", p_isrc: null, p_title: "t", p_artist: "a", p_ms: 1 }],
    ["claim_next", { p_session: id }],
    ["observe_playback", { p_session: id, p_playing: true, p_track: "x", p_progress: 0, p_device_id: "d", p_device_name: "n", p_looked_at: new Date().toISOString() }],
    ["claim_skip", { p_session: id }],
    ["refuse_queue_item", { p_item: id }],
    ["lose_queue_item", { p_item: id }],
    ["take_over", { p_session: id, p_who: world.her.id, p_epoch: 0, p_device_name: "x" }],
    ["move_drive", { p_session: id, p_mix: id }],
  ];
  for (const who of [null, world.stranger, world.her]) {
    for (const [name, args] of calls) {
      const reply = await rpc(name, who, args);
      // 42501 = "permission denied". A wrong argument name would give another code and prove nothing.
      assert.equal(reply.body?.code, "42501", `${who?.email ?? "signed out"} ${name}: ${reply.text}`);
    }
  }
});

test("13: a key Spotify refuses early is renewed once and the song is queued once", async () => {
  await drive();
  once("GET /spotify/search", () => ({ status: 401 }));
  assert.equal((await invoke("search", world.her, { q: "one" })).status, 200);
  once(QUEUE, () => ({ status: 401 }));
  await queued("Three");
  await tick();
  assert.deepEqual(music.queue, [uri("Three")]);
});

test("14: a killed import blocks for a few minutes, not forever", async () => {
  const startedAgo = (m: number) => admin.update("mixes", `id=eq.${world.carMix}`, { import_started_at: new Date(Date.now() - m * 60_000).toISOString() });
  await startedAgo(4);
  assert.equal((await importRoad()).status, 409);
  await startedAgo(6);
  assert.equal((await importRoad()).status, 200);
});

test("15: an empty entry in Tomi's playlists does not hide the others", async () => {
  fake.on("GET /spotify/me/playlists", { body: { items: [null, { id: "road1", name: "Road", items: { total: 3 } }], next: null } });
  const reply = await invoke("import", world.tomi, { action: "playlists" });
  assert.equal(reply.status, 200, reply.text);
  assert.equal(reply.body.playlists.length, 1);
});

test("16: a song tapped just before End does not bring the music back", async () => {
  await drive();
  once(PLAY, async () => void (await player(world.tomi, "end")));
  const reply = await player(world.her, "play", { song_id: songs.Three.id });
  assert.equal(reply.body.error?.code, "drive_ended", reply.text);
  assert.equal(music.player!.is_playing, false);
});

test("17: tapping End again after a failed pause really pauses", async () => {
  await drive();
  let down = true;
  fake.on(PAUSE, () => (down ? { status: 503 } : undefined));
  assert.equal((await player(world.tomi, "end")).body.paused, false);
  down = false;
  const again = await player(world.tomi, "end");
  assert.ok(!again.body.paused || !music.player!.is_playing, "said paused while the music plays");
  assert.equal(music.player!.is_playing, false);
});

test("18: a malformed ID is refused, not a crash", async () => {
  const song = (await admin.select("mix_songs"))[0];
  assert.equal((await invoke("player", world.tomi, { mix_id: "nonsense", action: "pause" })).status, 400);
  assert.equal((await invoke("remove-song", world.tomi, { song_id: "nonsense" })).status, 400);
  assert.equal((await invoke("remove-song", world.tomi, { song_id: song.id.toUpperCase() })).status, 200);
});
