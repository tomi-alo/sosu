// Choosing songs inside a playlist: only those come in, and ticking a removed one brings it back.
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { startFake, type Fake } from "./fake.ts";
import { appleSong, musicWorld, track } from "./music.ts";
import { admin, invoke, makeWorld, type Person, type World } from "./helpers.ts";

const RUN = "11111111-1111-4111-8111-111111111111";
let world: World;
let fake: Fake;
let music: ReturnType<typeof musicWorld>;
const essence = track("Essence", "Wizkid");
const peru = track("Peru", "Fireboy DML");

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
  music.mine = { road1: { name: "Road", tracks: [essence, peru] } };
  music.catalog = [essence, peru, track("Halo", "Beyoncé")];
});

const run = (who: Person, extra: object) => invoke("import", who, { mix_id: world.carMix, run_id: RUN, ...extra });
const songs = () => admin.select("mix_songs", "order=title.asc");
const there = async () => (await songs()).filter((s) => !s.removed_at).map((s) => s.title);
const remove = () => admin.update("mix_songs", "removed_at=is.null", { removed_at: new Date().toISOString() });
const pick = (only: unknown) => run(world.tomi, { spotify_playlist_ids: ["road1"], only });
const hers = (picked: boolean, ...titles: string[]) =>
  run(world.her, { apple_playlist: { id: "77", picked, songs: titles.map((title) => ({ title, artist: "Beyoncé", duration_ms: 200_000 })) } });

test("he can list a playlist's songs, past the first hundred, and she cannot", async () => {
  music.mine.big = { name: "Big", tracks: Array.from({ length: 130 }, (_, i) => track(`Song ${i}`, "Band")) };
  const reply = await invoke("import", world.tomi, { action: "songs", mix_id: world.carMix, playlist_id: "big" });
  assert.equal(reply.status, 200, reply.text);
  assert.equal(reply.body.songs?.length, 130);
  assert.deepEqual(reply.body.songs[0], { id: track("Song 0", "Band").id, title: "Song 0", artist: "Band", isrc: track("Song 0", "Band").external_ids.isrc, seconds: 200, image: null });
  assert.equal((await invoke("import", world.her, { action: "songs", mix_id: world.carMix, playlist_id: "big" })).status, 403);
  assert.equal((await songs()).length, 0, "listing must not import");
});

test("only the ticked songs come in, and the history says they were picked", async () => {
  const reply = await pick([peru.id]);
  assert.equal(reply.status, 200, reply.text);
  assert.deepEqual(await there(), ["Peru"]);
  const [line] = await admin.select("imports");
  assert.equal(line.picked, true);
  assert.deepEqual(line.songs, [{ id: peru.id, title: "Peru", artist: "Fireboy DML" }]);
});

test("a whole import records every song it saw", async () => {
  await run(world.tomi, { spotify_playlist_ids: ["road1"] });
  const [line] = await admin.select("imports");
  assert.equal(line.picked, false);
  assert.equal(line.songs?.length, 2);
});

test("bad ticks are refused, and never turn into the whole playlist", async () => {
  for (const only of [[], "all", [7], ["not-in-the-playlist"]]) {
    const reply = await pick(only);
    assert.equal(reply.status >= 400 && reply.status < 500, true, `${JSON.stringify(only)}: ${reply.text}`);
  }
  assert.equal((await run(world.tomi, { spotify_playlist_ids: ["road1", "road1"], only: [peru.id] })).status, 400);
  assert.equal((await songs()).length, 0);
});

test("ticking a removed song brings it back; the unticked one stays out", async () => {
  await run(world.tomi, { spotify_playlist_ids: ["road1"] });
  await remove();
  const reply = await pick([peru.id]);
  assert.equal(reply.status, 200, reply.text);
  assert.deepEqual(await there(), ["Peru"]);
  const back = (await songs()).find((s) => s.title === "Peru");
  assert.equal(back.by_hand, false, "a tick is not an add by hand");
  assert.equal(back.sync_status, "sent", "and it is back in the Spotify copy");
});

test("her tick brings a removed song back, and her whole import does not", async () => {
  await hers(false, "Halo");
  await remove();
  await hers(false, "Halo");
  assert.deepEqual(await there(), []);
  await hers(true, "Halo");
  assert.deepEqual(await there(), ["Halo"]);
  assert.equal((await songs()).length, 1, "the same row, not a second one");
});
