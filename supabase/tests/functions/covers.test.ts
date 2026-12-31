// The list of his playlists carries each one's cover.
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { startFake, type Fake } from "./fake.ts";
import { musicWorld } from "./music.ts";
import { invoke, makeWorld, type World } from "./helpers.ts";

let world: World;
let fake: Fake;
let music: ReturnType<typeof musicWorld>;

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
});

test("a playlist comes with its cover when it has one", async () => {
  fake.on("GET /spotify/me/playlists", { body: { next: null, items: [
    { id: "road1", name: "Road", items: { total: 3 }, images: [{ url: "https://i/road" }] },
    { id: "bare1", name: "Bare", items: { total: 0 }, images: null },
    { id: "none1", name: "None", items: { total: 1 }, images: [] },
  ] } });
  const reply = await invoke("import", world.tomi, { action: "playlists", mix_id: world.carMix });
  assert.equal(reply.status, 200, reply.text);
  assert.deepEqual(reply.body.playlists, [
    { id: "road1", name: "Road", songs: 3, image: "https://i/road" },
    { id: "bare1", name: "Bare", songs: 0 },
    { id: "none1", name: "None", songs: 1 },
  ]);
});
