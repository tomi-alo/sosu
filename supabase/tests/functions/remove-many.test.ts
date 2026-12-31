// Removing many songs at once: one Mix, all or nothing, then one Spotify sync.
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { startFake, type Fake } from "./fake.ts";
import { musicWorld, track } from "./music.ts";
import { admin, api, invoke, makeWorld, rpc, type Person, type World } from "./helpers.ts";

let world: World;
let fake: Fake;
let music: ReturnType<typeof musicWorld>;
const one = track("One", "Band");
const two = track("Two", "Band");
const three = track("Three", "Band");
const DELETE = "DELETE /spotify/playlists/made1/items";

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
  music.mine = { road1: { name: "Road", tracks: [one, two, three] } };
  music.catalog = [one, two, three];
  await invoke("import", world.tomi, { mix_id: world.carMix, spotify_playlist_ids: ["road1"] });
  fake.calls.length = 0;
});

const songs = (mix = world.carMix) => admin.select("mix_songs", `mix_id=eq.${mix}&order=position`);
const ids = async (mix?: string) => (await songs(mix)).map((s) => s.id as string);
const removed = async (mix?: string) => (await songs(mix)).filter((s) => s.removed_at).length;
const remove = (who: Person | null, body: object) => invoke("remove-song", who, body);
const playlist = () => music.made.made1;

// Songs that are already in the Spotify copy, without the time an import of that many would take.
async function fill(count: number) {
  const rows = Array.from({ length: count }, (_, i) => {
    const t = track(`Many${i}`, "Band");
    return { mix_id: world.carMix, title: t.name, artist: "Band", source: "spotify_playlist", spotify_track_id: t.id, isrc: t.external_ids.isrc, match_status: "matched", sync_status: "sent" };
  });
  const reply = await api("POST", "/rest/v1/mix_songs", { token: process.env.SOSU_SERVICE_KEY, body: rows, headers: { Prefer: "return=representation" } });
  assert.equal(reply.status, 201, reply.text);
  playlist().push(...rows.map((r) => `spotify:track:${r.spotify_track_id}`));
  return reply.body.map((r: { id: string }) => r.id) as string[];
}

test("many songs go at once, with one call to Spotify, and the rest stay", async () => {
  const [a, b] = await ids();
  const reply = await remove(world.her, { song_ids: [a, b] });
  assert.equal(reply.status, 200, reply.text);
  assert.deepEqual(reply.body, { removed: true });
  assert.equal(await removed(), 2);
  assert.deepEqual(playlist(), [three.uri]);
  assert.equal(fake.to(DELETE).length, 1);
});

test("the old single song_id still works", async () => {
  const [a] = await ids();
  const reply = await remove(world.tomi, { song_id: a });
  assert.equal(reply.status, 200, reply.text);
  assert.equal(await removed(), 1);
  assert.deepEqual(playlist(), [two.uri, three.uri]);
});

test("500 songs, the most allowed, all leave sosu and the Spotify copy, a hundred at a time", async () => {
  const many = await fill(500);
  const reply = await remove(world.tomi, { song_ids: many });
  assert.equal(reply.status, 200, reply.text);
  assert.equal(await removed(), 500);
  assert.deepEqual(playlist(), [one.uri, two.uri, three.uri]);
  assert.deepEqual(fake.to(DELETE).map((c) => c.body.items.length), [100, 100, 100, 100, 100]);
  assert.equal((await songs()).filter((s) => s.taken_off_at).length, 500);
});

test("none, more than 500, both forms together, or anything that is not an id is refused", async () => {
  const [a] = await ids();
  const tooMany = Array.from({ length: 501 }, () => crypto.randomUUID());
  for (const body of [{ song_ids: [] }, { song_ids: tooMany }, { song_ids: a }, { song_ids: [a, "x"] }, { song_ids: [a, 7] }, { song_ids: [a], song_id: a }, {}]) {
    const reply = await remove(world.tomi, body);
    assert.equal(reply.status, 400, `${JSON.stringify(body).slice(0, 80)} -> ${reply.text}`);
    assert.equal(reply.body.error.code, "bad_request");
  }
  assert.equal(await removed(), 0);
});

test("a list spanning two Mixes removes nothing from either", async () => {
  const other = (await rpc("create_mix", world.tomi, { p_name: "Chill" })).body;
  const [a, b] = await ids();
  await rpc("mix_add_song", world.tomi, { p_song: a, p_mix: other });
  const [copy] = await ids(other);
  for (const list of [[a, b, copy], [copy, a]]) {
    const reply = await remove(world.tomi, { song_ids: list });
    assert.equal(reply.status, 400, reply.text);
  }
  assert.equal(await removed(), 0);
  assert.equal(await removed(other), 0);
});

test("one id that is in no Mix removes nothing", async () => {
  const [a] = await ids();
  const reply = await remove(world.tomi, { song_ids: [a, crypto.randomUUID()] });
  assert.equal(reply.status, 400, reply.text);
  assert.equal(await removed(), 0);
});

test("an outsider cannot remove any of them", async () => {
  const list = await ids();
  assert.equal((await remove(world.stranger, { song_ids: list })).status, 403);
  assert.equal((await remove(null, { song_ids: list })).status, 401);
  await admin.remove("mix_members", `mix_id=eq.${world.carMix}&user_id=eq.${world.her.id}`);
  const reply = await remove(world.her, { song_ids: list });
  assert.equal(reply.status, 404, reply.text);
  assert.equal(await removed(), 0);
});

test("a song already removed, or named twice, does not spoil the rest", async () => {
  const [a, b] = await ids();
  await remove(world.tomi, { song_id: a });
  const first = (await songs())[0].removed_at;
  const reply = await remove(world.tomi, { song_ids: [a, b, b] });
  assert.equal(reply.status, 200, reply.text);
  assert.equal(await removed(), 2);
  assert.equal((await songs())[0].removed_at, first);
});

test("with Spotify down they still go, and the next session takes them all out of the copy", async () => {
  const many = await fill(150);
  fake.on(DELETE, { status: 503 });
  const reply = await remove(world.tomi, { song_ids: many });
  assert.equal(reply.status, 200, reply.text);
  assert.equal(await removed(), 150);
  assert.equal(playlist().length, 153);
  fake.reset();
  const aux = await invoke("on-aux", world.tomi, { mix_id: world.carMix });
  assert.equal(aux.status, 200, aux.text);
  assert.deepEqual(playlist(), [one.uri, two.uri, three.uri]);
});

test("Spotify failing part way keeps what went, and the next sync takes the rest", async () => {
  const many = await fill(250);
  let calls = 0;
  fake.on(DELETE, () => (++calls > 1 ? { status: 503 } : undefined));
  assert.equal((await remove(world.tomi, { song_ids: many })).status, 200);
  assert.equal((await songs()).filter((s) => s.taken_off_at).length, 100);
  fake.reset();
  await invoke("on-aux", world.tomi, { mix_id: world.carMix });
  assert.deepEqual(playlist(), [one.uri, two.uri, three.uri]);
});

test("a song added from search says so, even when the Spotify copy cannot be updated just then", async () => {
  const extra = track("Extra", "Guest");
  fake.on("POST /spotify/playlists/made1/items", { status: 503 });
  const reply = await invoke("add-song", world.tomi, { mix_id: world.carMix, to: "mix", track: { spotify_track_id: extra.id, title: "Extra", artist: "Guest", duration_ms: 1000 } });
  assert.equal(reply.status, 200, reply.text);
  assert.equal((await songs()).some((song) => song.title === "Extra"), true);
});
