// Removing a song from a Mix: gone from sosu and its Spotify copy, and it stays gone.
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { startFake, type Fake } from "./fake.ts";
import { APPLE_LINK, appleSong, musicWorld, track } from "./music.ts";
import { admin, invoke, makeWorld, rpc, type Person, type World } from "./helpers.ts";

let world: World;
let fake: Fake;
let music: ReturnType<typeof musicWorld>;
const one = track("One", "Band");
const two = track("Two", "Band");
const hers = track("Halo", "Singer");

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
  music.mine = { road1: { name: "Road", tracks: [one, two] } };
  music.apple = [appleSong("Halo", "Singer")];
  music.catalog = [one, two, hers];
  await invoke("import", world.tomi, { mix_id: world.carMix, spotify_playlist_ids: ["road1"], apple_link: APPLE_LINK });
  fake.calls.length = 0;
});

const row = async (title: string) => (await admin.select("mix_songs", `title=eq.${title}&mix_id=eq.${world.carMix}`))[0];
const remove = async (who: Person | null, title: string) => invoke("remove-song", who, { song_id: (await row(title)).id });
const playlist = () => music.made.made1;
const DELETE = "DELETE /spotify/playlists/made1/items";
const add = (who: Person, t: typeof one) =>
  invoke("add-song", who, { mix_id: world.carMix, to: "mix", track: { spotify_track_id: t.id, isrc: t.external_ids.isrc, title: t.name, artist: t.artists[0].name, duration_ms: t.duration_ms } });

test("either of us can remove a song, and it leaves the Spotify copy", async () => {
  const reply = await remove(world.her, "One");
  assert.equal(reply.status, 200, reply.text);
  assert.ok((await row("One")).removed_at);
  assert.ok(!playlist().includes(one.uri));
  assert.ok(playlist().includes(two.uri));
  assert.deepEqual(fake.to(DELETE)[0].body, { items: [{ uri: one.uri }] });
});

test("an outsider cannot remove anything", async () => {
  assert.equal((await remove(world.stranger, "One")).status, 403);
  assert.equal((await remove(null, "One")).status, 401);
  assert.equal((await row("One")).removed_at, null);
});

test("a resync of her playlist and a re-import of his do not bring removed songs back", async () => {
  await remove(world.tomi, "Halo");
  await remove(world.tomi, "One");
  const again = await invoke("import", world.tomi, { mix_id: world.carMix, spotify_playlist_ids: ["road1"], apple_link: APPLE_LINK });
  assert.equal(again.status, 200, again.text);
  assert.equal(again.body.added, 0);
  assert.equal(again.body.matched, 1);
  assert.deepEqual(playlist(), [two.uri]);
});

test("with Spotify down the song still goes, and the next session takes it out of the copy", async () => {
  fake.on(DELETE, { status: 503 });
  const reply = await remove(world.tomi, "One");
  assert.equal(reply.status, 200, reply.text);
  assert.ok((await row("One")).removed_at);
  assert.ok(playlist().includes(one.uri));
  fake.reset();
  const aux = await invoke("on-aux", world.tomi, { mix_id: world.carMix });
  assert.equal(aux.status, 200, aux.text);
  assert.ok(!playlist().includes(one.uri));
});

test("a song whose add was never confirmed is still taken out", async () => {
  await admin.update("mix_songs", `id=eq.${(await row("One")).id}`, { sync_status: "failed" });
  await remove(world.tomi, "One");
  assert.ok(!playlist().includes(one.uri));
});

test("adding it from search brings it back, once, with the heart of whoever added it", async () => {
  await remove(world.tomi, "One");
  const reply = await add(world.her, one);
  assert.equal(reply.body.already, false, reply.text);
  const back = await row("One");
  assert.equal(back.removed_at, null);
  assert.equal(back.owner_id, world.her.id);
  assert.equal(playlist().filter((uri) => uri === one.uri).length, 1);
});

test("copying it in from another Mix brings it back too", async () => {
  const other = (await rpc("create_mix", world.tomi, { p_name: "Chill" })).body;
  assert.equal((await rpc("mix_add_song", world.tomi, { p_song: (await row("One")).id, p_mix: other })).status, 200);
  await remove(world.tomi, "One");
  const [copy] = await admin.select("mix_songs", `mix_id=eq.${other}`);
  const reply = await rpc("mix_add_song", world.tomi, { p_song: copy.id, p_mix: world.carMix });
  assert.equal(reply.body, true, reply.text);
  assert.equal((await row("One")).removed_at, null);
});

test("a removed song cannot be queued or played", async () => {
  const id = (await row("One")).id;
  await invoke("on-aux", world.tomi, { mix_id: world.carMix });
  await remove(world.tomi, "One");
  assert.equal((await rpc("queue_add", world.tomi, { p_mix: world.carMix, p_song: id })).status, 400);
  assert.equal((await invoke("player", world.tomi, { mix_id: world.carMix, action: "play", song_id: id })).status, 400);
});

test("one song Spotify refuses does not keep the others in the copy, or block the next add", async () => {
  fake.on(DELETE, (call) => (call.body.items.some((i: { uri: string }) => i.uri === one.uri) ? { status: 400 } : undefined));
  fake.on(DELETE, { status: 503 });
  await remove(world.tomi, "One");
  await remove(world.tomi, "Two");
  fake.reset();
  fake.on(DELETE, (call) => (call.body.items.some((i: { uri: string }) => i.uri === one.uri) ? { status: 400 } : undefined));
  await add(world.tomi, track("Three", "Band"));
  assert.ok(!playlist().includes(two.uri));
  assert.ok(playlist().includes(track("Three", "Band").uri));
  assert.ok((await row("One")).taken_off_at);
});

test("a song added back goes to the end, where Spotify puts it", async () => {
  const before = (await row("One")).position;
  await remove(world.tomi, "One");
  await add(world.tomi, one);
  assert.ok((await row("One")).position > before);
});

test("taking over while the removed song plays carries on from that place, not from the start", async () => {
  await invoke("on-aux", world.her, { mix_id: world.carMix });
  const songs = await admin.select("mix_songs", `mix_id=eq.${world.carMix}&order=position`);
  await admin.update("sessions", "ended_at=is.null", { current_track_id: songs[1].spotify_track_id, progress_ms: 5000 });
  await remove(world.her, songs[1].title);
  fake.calls.length = 0;
  const reply = await invoke("on-aux", world.tomi, { mix_id: world.carMix, take_over: true });
  assert.equal(reply.status, 200, reply.text);
  const [play] = fake.to("PUT /spotify/me/player/play");
  assert.deepEqual(play.body.uris.slice(0, 2), [songs[1], songs[2]].map((s) => `spotify:track:${s.spotify_track_id}`));
});
