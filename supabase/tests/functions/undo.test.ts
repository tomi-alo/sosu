// Undo: one import taken back out. Taking out too much comes first.
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { startFake, type Fake } from "./fake.ts";
import { APPLE_LINK, appleSong, musicWorld, track, type Track } from "./music.ts";
import { admin, invoke, makeWorld, rpc, type Person, type World } from "./helpers.ts";

let world: World;
let fake: Fake;
let music: ReturnType<typeof musicWorld>;
const essence = track("Essence", "Wizkid");
const peru = track("Peru", "Fireboy DML");
const halo = track("Halo", "Beyoncé");
const rush = track("Rush", "Ayra Starr");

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
  music.mine = { road1: { name: "Road", tracks: [essence, peru] }, road2: { name: "Gym", tracks: [halo] } };
  music.apple = [appleSong("Halo", "Beyoncé"), appleSong("Rush", "Ayra Starr")];
  music.catalog = [essence, peru, halo, rush];
});

let runs = 0;
const newRun = () => `10000000-0000-4000-8000-${String(++runs).padStart(12, "0")}`;
const call = (who: Person, extra: object) => invoke("import", who, { mix_id: world.carMix, run_id: newRun(), ...extra });
const good = async (reply: ReturnType<typeof call>) => {
  const got = await reply;
  assert.equal(got.status, 200, got.text);
  return got.body;
};
const bring = (id = "road1", only?: Track[]) =>
  good(call(world.tomi, { spotify_playlist_ids: [id], name: music.mine[id].name, ...(only ? { only: only.map((t) => t.id) } : {}) }));
const bringLink = () => good(call(world.her, { apple_link: APPLE_LINK, name: "Hers" }));
const resync = (source: string) => good(call(world.tomi, { resync: { source, mode: "all" } }));

const lines = () => admin.select("imports", "order=created_at.asc");
const lineOf = async (source: string) => (await lines()).filter((l) => l.source === source && !l.resync_mode).at(-1).id as string;
const undo = (id: string, who = world.tomi) => invoke("import", who, { mix_id: world.carMix, undo: id });
const undone = async (source: string, who = world.tomi) => good(undo(await lineOf(source), who));

const songs = () => admin.select("mix_songs", "order=title.asc");
const there = async () => (await songs()).filter((s) => !s.removed_at && s.match_status !== "duplicate").map((s) => s.title);
const copy = () => Object.values(music.made).flat().sort();
const uris = (...tracks: Track[]) => tracks.map((t) => t.uri).sort();

test("undo takes out what that import added, from the Mix and the Spotify copy, and nothing else", async () => {
  await bring("road2");
  await bring();
  const reply = await undone("road1");
  assert.deepEqual([reply.removed, reply.blocked], [2, []]);
  assert.deepEqual(await there(), ["Halo"]);
  assert.deepEqual(copy(), uris(halo));
});

test("a song someone added by hand stays", async () => {
  await bring();
  assert.equal((await invoke("add-song", world.her, { mix_id: world.carMix, to: "mix", track: { spotify_track_id: essence.id, title: "Essence", artist: "Wizkid", duration_ms: 200_000, isrc: essence.external_ids.isrc } })).status, 200);
  assert.equal((await undone("road1")).removed, 1);
  assert.deepEqual(await there(), ["Essence"]);
});

test("a song another import also has stays, and goes when that one is undone too", async () => {
  await bring();
  music.mine.road2.tracks = [essence, halo];
  await bring("road2");
  assert.equal((await undone("road1")).removed, 1, "Peru");
  assert.deepEqual(await there(), ["Essence", "Halo"]);
  assert.equal((await undone("road2")).removed, 2);
  assert.deepEqual(await there(), []);
});

test("her copy of his song holds it", async () => {
  music.mine.road1.tracks = [essence, halo];
  await bring();
  await bringLink(); // her Halo turns out to be his
  assert.equal((await undone("road1")).removed, 1, "Essence");
  assert.deepEqual(await there(), ["Halo", "Rush"]);
});

test("a song someone removed stays removed after undo and importing again", async () => {
  await bring();
  const [id] = (await songs()).filter((s) => s.title === "Peru").map((s) => s.id);
  assert.equal((await invoke("remove-song", world.her, { song_ids: [id] })).status, 200);
  assert.equal((await undone("road1")).removed, 1, "Essence");
  await bring();
  assert.deepEqual(await there(), ["Essence"]);
});

test("importing again, whole or ticked, brings undone songs back, and that import can be undone", async () => {
  await bring();
  await undone("road1");
  assert.equal((await bring()).run_added, 2);
  assert.deepEqual(await there(), ["Essence", "Peru"]);
  assert.deepEqual(copy(), uris(essence, peru));
  assert.equal((await undone("road1")).removed, 2);
  await bring("road1", [peru]);
  assert.deepEqual(await there(), ["Peru"]);
});

test("her link imported again brings hers back", async () => {
  await bringLink();
  assert.equal((await undone(APPLE_LINK, world.her)).removed, 2);
  assert.deepEqual(await there(), []);
  await bringLink();
  assert.deepEqual(await there(), ["Halo", "Rush"]);
});

test("a resync of another playlist that has an undone song brings it back", async () => {
  await bring("road2");
  await bring();
  await undone("road1");
  music.mine.road2.tracks = [halo, peru];
  await resync("road2");
  assert.deepEqual(await there(), ["Halo", "Peru"]);
});

test("undoing an import takes out what its resyncs added too", async () => {
  await bring();
  music.mine.road1.tracks = [essence, peru, rush];
  await resync("road1");
  assert.equal((await undone("road1")).removed, 3);
  assert.deepEqual(await there(), []);
});

test("an undone playlist no longer counts as imported", async () => {
  await bring();
  await bring("road2");
  await undone("road1");
  const list = (await rpc("imported_sources", world.tomi, { p_mix: world.carMix })).body;
  assert.deepEqual(list.map((r: any) => r.source), ["road2"]);
  assert.equal((await call(world.tomi, { resync: { source: "road1", mode: "all" } })).status, 404);
});

test("a later import with no recorded songs holds everything back, and says which", async () => {
  await bring();
  await bring("road2");
  await admin.update("imports", "source=eq.road2", { songs: null });
  const reply = await undone("road1");
  assert.deepEqual([reply.removed, reply.blocked], [0, ["Gym"]]);
  assert.deepEqual(await there(), ["Essence", "Halo", "Peru"]);
  assert.equal((await lines())[0].undone_at, null, "it can still be undone");
  await bring("road2"); // records the list
  assert.equal((await undone("road1")).removed, 2);
});

test("an earlier import with no recorded songs does not hold an undo back", async () => {
  await bring("road2");
  await admin.update("imports", "source=eq.road2", { songs: null });
  await bring();
  const reply = await undone("road1");
  assert.deepEqual([reply.removed, reply.blocked], [2, []]);
});

test("only the person who imported may undo, and only an import", async () => {
  await bring();
  const id = await lineOf("road1");
  assert.equal((await undo(id, world.her)).status, 403);
  assert.equal((await undo(id, world.stranger)).status, 403);
  assert.equal((await undo("20000000-0000-4000-8000-000000000000")).status, 404);
  assert.equal((await undo("nonsense")).status, 400);
  music.mine.road1.tracks = [essence, peru, rush];
  await resync("road1");
  const [resyncLine] = (await lines()).filter((l) => l.resync_mode);
  assert.equal((await undo(resyncLine.id)).status, 400);
  assert.deepEqual(await there(), ["Essence", "Peru", "Rush"]);
});

test("a lost reply repeated reports the same", async () => {
  await bring();
  assert.equal((await undone("road1")).removed, 2);
  assert.equal((await undone("road1")).removed, 2);
});

test("an undo waits for a running import", async () => {
  await bring();
  await admin.update("mixes", `id=eq.${world.carMix}`, { import_started_at: new Date().toISOString() });
  const reply = await undo(await lineOf("road1"));
  assert.equal(reply.body.error?.code, "import_running", reply.text);
  assert.deepEqual(await there(), ["Essence", "Peru"]);
});

test("an unfinished import that was undone cannot carry on", async () => {
  const run_id = newRun();
  const body = { apple_link: APPLE_LINK, name: "Hers", run_id, limit: 1 };
  await good(call(world.her, body));
  await undone(APPLE_LINK, world.her);
  const reply = await call(world.her, body);
  assert.equal(reply.body.error?.code, "undone", reply.text);
  assert.deepEqual(await there(), []);
});

test("the app can ask which lines are yours to undo", async () => {
  await bring();
  await bringLink();
  music.mine.road1.tracks = [essence, peru, rush];
  await resync("road1");
  await undone(APPLE_LINK, world.her);
  const [road, hers, again] = (await lines()).map((l) => l.id);
  const states = async (who: Person) => {
    const rows = (await rpc("import_states", who, { p_mix: world.carMix })).body as any[];
    return Object.fromEntries(rows.map((r) => [r.id, [r.can_undo, r.undone]]));
  };
  assert.deepEqual(await states(world.tomi), { [road]: [true, false], [hers]: [false, true], [again]: [false, false] });
  assert.deepEqual((await states(world.her))[road], [false, false]);
  assert.deepEqual(await states(world.stranger), {});
});

test("with Spotify down an undo still answers, and the next sync takes the songs off the copy", async () => {
  await bring("road2");
  await bring();
  // Halo has not reached the copy, so the sync after the undo has something to send too
  await admin.update("mix_songs", "title=eq.Halo", { sync_status: "failed" });
  const down = { status: 503 };
  fake.on("GET /spotify/playlists/made1/items", down);
  fake.on("POST /spotify/playlists/made1/items", down);
  fake.on("DELETE /spotify/playlists/made1/items", down);
  const reply = await undone("road1");
  assert.deepEqual([reply.removed, reply.blocked], [2, []]);
  assert.deepEqual(await there(), ["Halo"]);
  assert.deepEqual(copy(), uris(essence, halo, peru), "Spotify was down, so its copy is as it was");
  fake.reset();
  assert.equal((await invoke("add-song", world.tomi, { mix_id: world.carMix, to: "sync" })).status, 200);
  assert.deepEqual(copy(), uris(halo));
});

// Apple's page stops at 300 songs, so a link that long is never known in full, however often it is imported
const longLink = () => {
  music.apple = [appleSong("Rush", "Ayra Starr"), ...Array.from({ length: 299 }, (_, i) => appleSong(`Song ${i}`, "Nobody"))];
  return good(call(world.her, { apple_link: APPLE_LINK, name: "Hers", limit: 1 }));
};

test("a cut-off link holds an undo back and is named as cut, and undoing it lets the other undo go ahead", async () => {
  await bring();
  await longLink();
  const held = await undone("road1");
  assert.deepEqual([held.removed, held.blocked, held.cut], [0, ["Hers"], ["Hers"]]);
  await longLink(); // importing it again does not help
  assert.deepEqual((await undone("road1")).removed, 0);
  assert.deepEqual((await there()).filter((title) => ["Essence", "Peru"].includes(title)), ["Essence", "Peru"]);
  // it was imported twice, so both go, the newest first
  for (const line of (await lines()).filter((l) => l.source === APPLE_LINK).reverse()) await good(undo(line.id, world.her));
  const reply = await undone("road1");
  assert.deepEqual([reply.removed, reply.blocked, reply.cut], [2, [], []]);
  assert.deepEqual(await there(), []);
});

test("an import with no recorded songs is not called cut, even from a link", async () => {
  await bring();
  await bringLink();
  await bring("road2");
  await admin.update("imports", "source=neq.road1", { songs: null });
  const reply = await undone("road1");
  assert.deepEqual([reply.removed, reply.blocked, reply.cut], [0, ["Gym", "Hers"], []]);
});

test("the reply says when the cut-off link is the other person's to undo", async () => {
  await bring();
  await longLink();
  assert.deepEqual((await undone("road1")).cut_theirs, ["Hers"]);
  assert.equal((await undo(await lineOf(APPLE_LINK))).status, 403, "still not his to undo");
  await undone(APPLE_LINK, world.her);
  await good(call(world.tomi, { apple_link: APPLE_LINK, name: "Pasted", limit: 1 }));
  const reply = await undone("road1");
  assert.deepEqual([reply.cut, reply.cut_theirs], [["Pasted"], []]);
});
