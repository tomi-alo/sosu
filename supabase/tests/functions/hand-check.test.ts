// A song Spotify accepted and then lost. It must come back once, and nothing may ever play twice.
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { startFake, type Fake } from "./fake.ts";
import { musicWorld, track } from "./music.ts";
import { admin, api, invoke, makeWorld, rpc, type World } from "./helpers.ts";

const HAND = "POST /spotify/me/player/queue";
const LOOK = "GET /spotify/me/player/queue";
let world: World;
let fake: Fake;
let music: ReturnType<typeof musicWorld>;
let songs: Record<string, any>;

before(async () => {
  fake = await startFake();
  music = musicWorld(fake);
});
after(() => fake.close());

const tick = () => invoke("tick", null, {}, { "x-tick-secret": "local-test-tick-secret" }); // the timer
const items = () => admin.select("queue_items", "order=position.asc");
const state = async () => (await items()).map((i) => [i.title, i.status]);
const handed = () => fake.to(HAND).length;
const tenSecondsPass = () => admin.update("queue_items", "missing_at=not.is.null", { missing_at: new Date(Date.now() - 10_000).toISOString() });

beforeEach(async () => {
  fake.reset();
  music.reset();
  world = await makeWorld();
  await invoke("spotify-login", world.tomi, { action: "connect", code: "c", code_verifier: "v", redirect_uri: "sosu://callback" });
  music.mine = { road1: { name: "Road", tracks: ["One", "Two", "Three", "Four", "Five"].map((n) => track(n, "Band")) } };
  await invoke("import", world.tomi, { mix_id: world.carMix, spotify_playlist_ids: ["road1"] });
  songs = Object.fromEntries((await admin.select("mix_songs")).map((s) => [s.title, s]));
  await invoke("on-aux", world.tomi, { mix_id: world.carMix });
  await tick(); // Spotify is on "One"
  // queue two songs that are far enough down the Mix not to be in Spotify's list by themselves
  for (const title of ["Four", "Five"]) await rpc("queue_add", world.tomi, { p_mix: world.carMix, p_song: songs[title].id });
  music.context = music.context.slice(0, 2); // never empty after a skip: an empty list already means "don't know"
  fake.calls.length = 0;
  await tick(); // "Four" is handed over
});

test("a lost song is handed over once more, after two looks that are apart", async () => {
  music.queue = []; // Spotify loses it
  await tick();
  await tick(); // at once: not a second look
  assert.equal(handed(), 1);
  await tenSecondsPass();
  await tick();
  assert.equal(handed(), 2);
  assert.equal(music.queue.length, 1);
});

test("three timer runs at the same moment resend it only once", async () => {
  music.queue = [];
  await tick();
  await tenSecondsPass();
  await Promise.all([tick(), tick(), tick()]);
  assert.equal(handed(), 2);
});

test("a song skipped before we saw it is not brought back", async () => {
  music.nextSong(); // it starts
  music.nextSong(music.context.shift()); // and is skipped before any look
  await tick();
  await tenSecondsPass();
  await tick();
  await tick();
  assert.equal(handed(), 1);
});

test("an app's quick looks never check, so they cannot resend", async () => {
  music.queue = [];
  await invoke("tick", world.tomi);
  await invoke("tick", world.tomi);
  assert.equal(fake.to(LOOK).length, 0);
  assert.equal(handed(), 1);
});

test("an empty or refused answer is not proof the song is gone", async () => {
  music.queue = [];
  for (const reply of [{ status: 403 }, { body: { currently_playing: null, queue: [] } }, { status: 500 }]) {
    fake.on(LOOK, () => reply);
    await tick();
    await tenSecondsPass();
  }
  assert.equal(handed(), 1);
});

test("the same song under another ID counts as there", async () => {
  music.queue = [];
  fake.on(LOOK, () => ({ body: { currently_playing: music.player!.item, queue: [{ id: "another", name: "Four", artists: [{ name: "Band" }] }] } }));
  await tick();
  await tenSecondsPass();
  await tick();
  assert.equal(handed(), 1);
});

test("lost twice: it says so and sends nothing more until a new song starts", async () => {
  for (let i = 0; i < 2; i++) {
    music.queue = [];
    await tick();
    await tenSecondsPass();
    await tick();
  }
  await tick();
  assert.deepEqual(await state(), [["Four", "unconfirmed"], ["Five", "waiting"]]);
  assert.equal(handed(), 2); // Four, Four again, and then it stops
  music.nextSong(music.context.shift());
  await tick();
  assert.equal(handed(), 3);
});

test("paused or repeating one song, nothing is resent", async () => {
  music.queue = [];
  for (const stop of [() => (music.player!.is_playing = false), () => Object.assign(music.player!, { is_playing: true, repeat_state: "track" })]) {
    stop();
    await tick();
    await tenSecondsPass();
    await tick();
  }
  assert.equal(handed(), 1);
});

test("a phone cannot read or write the hand-over notes", async () => {
  assert.ok((await admin.select("queue_events")).length, "there is something to hide");
  const read = await api("GET", "/rest/v1/queue_events?select=*", { token: world.tomi.token });
  assert.ok(read.status === 401 || read.status === 403, read.text);
  const write = await api("POST", "/rest/v1/queue_events", { token: world.tomi.token, body: { session_id: world.carMix, item_id: world.carMix, event: "x" } });
  assert.ok(write.status === 401 || write.status === 403, write.text);
});
