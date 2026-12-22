// Search Spotify's catalog, then put a result in the Mix or in the queue.
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { startFake, type Fake } from "./fake.ts";
import { musicWorld, track } from "./music.ts";
import { admin, invoke, makeWorld, type Person, type World } from "./helpers.ts";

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
  music.mine = { road1: { name: "Road", tracks: [track("One", "Band")] } };
  await invoke("import", world.tomi, { mix_id: world.carMix, spotify_playlist_ids: ["road1"] });
  music.catalog = [track("Halo", "Beyoncé", 261_000), track("Halo Remix", "Someone")];
  fake.calls.length = 0;
});

const search = (who: Person | null, q: unknown) => invoke("search", who, { q });
const addSong = async (who: Person, to: string, extra: object = {}) => {
  const [result] = (await search(who, "halo")).body.results;
  return invoke("add-song", who, { mix_id: world.carMix, to, track: result, ...extra });
};
const halo = async () => (await admin.select("mix_songs", "title=eq.Halo"));
const inPlaylist = () => music.made.made1.filter((uri) => uri === track("Halo", "Beyoncé").uri).length;

test("either of us searches Spotify's catalog", async () => {
  music.catalog[0] = { ...music.catalog[0], album: { images: [{ url: "https://img/big" }, { url: "https://img/small" }] } } as any;
  for (const who of [world.tomi, world.her]) {
    const reply = await search(who, "halo");
    assert.equal(reply.status, 200, reply.text);
    assert.deepEqual(reply.body.results[0], {
      spotify_track_id: track("Halo", "Beyoncé").id,
      isrc: track("Halo", "Beyoncé").external_ids.isrc,
      title: "Halo",
      artist: "Beyoncé",
      duration_ms: 261_000,
      image: "https://img/big",
    });
    assert.doesNotMatch(reply.text, /SECRET-/);
  }
  assert.equal(fake.to("GET /spotify/search")[0].query.get("limit"), "10", "Spotify refuses more than 10");
});

test("what was typed cannot change the request", async () => {
  await search(world.her, "a&limit=50&type=album");
  const call = fake.to("GET /spotify/search")[0];
  assert.equal(call.query.get("q"), "a&limit=50&type=album");
  assert.equal(call.query.get("limit"), "10");
  assert.equal(call.query.get("type"), "track");
});

test("empty or oversized searches and outsiders are refused before Spotify is asked", async () => {
  for (const q of ["", "   ", "x".repeat(201), 5]) assert.equal((await search(world.her, q)).status, 400);
  assert.equal((await search(world.stranger, "halo")).status, 403);
  assert.equal((await search(null, "halo")).status, 401);
  assert.equal(fake.calls.length, 0);
});

test("a result added to the Mix gets the adder's heart and reaches Spotify", async () => {
  const reply = await addSong(world.her, "mix");
  assert.equal(reply.status, 200, reply.text);
  assert.equal(reply.body.already, false);
  const [row] = await halo();
  assert.equal(row.owner_id, world.her.id);
  assert.equal(row.source, "search");
  assert.equal(row.sync_status, "sent");
  assert.equal(inPlaylist(), 1);
});

test("adding it again changes nothing and keeps the first heart", async () => {
  await addSong(world.her, "mix");
  const again = await addSong(world.tomi, "mix");
  assert.equal(again.body.already, true, again.text);
  assert.equal((await halo()).length, 1);
  assert.equal((await halo())[0].owner_id, world.her.id);
  assert.equal(inPlaylist(), 1);
});

test("a result added to the queue plays next without joining the Mix", async () => {
  await invoke("on-aux", world.tomi, { mix_id: world.carMix });
  const reply = await addSong(world.her, "queue");
  assert.equal(reply.status, 200, reply.text);
  const [item] = await admin.select("queue_items");
  assert.deepEqual([item.title, item.owner_id, item.queued_by], ["Halo", world.her.id, world.her.id]);
  assert.equal((await halo()).length, 0);
  assert.equal(fake.to("POST /spotify/me/player/queue").length, 1, "handed over at once, without waiting for the timer");
});

test("queueing with nobody on aux says so", async () => {
  const reply = await addSong(world.her, "queue");
  assert.equal(reply.status, 409, reply.text);
  assert.equal(reply.body.error.code, "no_drive");
});

test("a made-up or half-filled result is refused", async () => {
  const good = (await search(world.her, "halo")).body.results[0];
  for (const bad of [null, {}, { ...good, spotify_track_id: "x&y" }, { ...good, title: "" }, { ...good, duration_ms: "long" },
    { ...good, title: "y".repeat(501) }]) {
    const reply = await invoke("add-song", world.her, { mix_id: world.carMix, to: "mix", track: bad });
    assert.equal(reply.status, 400, `${JSON.stringify(bad)?.slice(0, 80)}: ${reply.text}`);
  }
  assert.equal((await invoke("add-song", world.her, { mix_id: world.carMix, to: "nowhere", track: good })).status, 400);
});

test("nobody adds to a Mix they are not in", async () => {
  const other = await admin.insert("mixes", { name: "Not hers" });
  assert.equal((await addSong(world.her, "mix", { mix_id: other.id })).status, 404);
  assert.equal((await invoke("add-song", world.stranger, { mix_id: world.carMix, to: "mix" })).status, 403);
  assert.equal((await halo()).length, 0);
});

test("two adds at the same moment do not double anything in Spotify", async () => {
  const results = (await search(world.her, "halo remix")).body.results; // the fake returns both tracks
  const replies = await Promise.all(results.map((r: object) => invoke("add-song", world.her, { mix_id: world.carMix, to: "mix", track: r })));
  assert.deepEqual(replies.map((r) => r.status), [200, 200], replies.map((r) => r.text).join());
  assert.equal(music.made.made1.length, new Set(music.made.made1).size);
  assert.equal(music.made.made1.length, 3);
});
