// Her phone hosting, taking over, and more than one Mix.
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { startFake, type Fake } from "./fake.ts";
import { musicWorld, track } from "./music.ts";
import { admin, invoke, makeWorld, rpc, type Person, type World } from "./helpers.ts";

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
  await invoke("import", world.tomi, { mix_id: world.carMix, spotify_playlist_ids: ["road1"] });
  songs = Object.fromEntries((await admin.select("mix_songs")).map((s) => [s.title, s]));
  fake.calls.length = 0;
});

const onAux = async (who: Person, extra: object = {}) => {
  const reply = await invoke("on-aux", who, { mix_id: world.carMix, ...extra });
  assert.equal(reply.status, 200, reply.text);
  return reply.body;
};
const player = async (who: Person, action: string, what: object = {}) => {
  const reply = await invoke("player", who, { mix_id: world.carMix, action, ...what });
  assert.equal(reply.status, 200, reply.text);
};
const drive = async () => (await admin.select("sessions", "ended_at=is.null"))[0];
const report = async (who: Person, extra: object = {}) => {
  const at = await drive();
  return (await rpc("host_report", who, { p_session: at.id, p_epoch: at.epoch, p_playing: true, p_track: songs.Two.spotify_track_id, p_progress: 5000, ...extra })).body;
};
const tick = () => invoke("tick", null, {}, { "x-tick-secret": "local-test-tick-secret" });
const spotifyPlayerCalls = () => fake.calls.filter((c) => c.path.startsWith("/spotify/me/player"));

test("she starts a session on her own phone, and Spotify is left alone", async () => {
  await onAux(world.her);
  const at = await drive();
  assert.equal(at.service, "apple");
  assert.equal(at.host_id, world.her.id);
  await tick();
  assert.equal(spotifyPlayerCalls().length, 0);
});

test("her phone reports what is playing, so his screen shows it", async () => {
  await onAux(world.her);
  assert.equal((await report(world.her)).host, true);
  const at = await drive();
  assert.equal(at.current_track_id, songs.Two.spotify_track_id);
  assert.equal(at.progress_ms, 5000);
});

test("only the host can report", async () => {
  await onAux(world.her);
  assert.equal((await report(world.tomi)).host, false);
  assert.equal((await report(world.stranger)).host, false);
});

test("his taps reach her phone once, and old ones are thrown away", async () => {
  await onAux(world.her);
  await player(world.tomi, "pause");
  await player(world.tomi, "play", { song_id: songs.Three.id });
  assert.deepEqual((await report(world.her)).commands.map((c: any) => [c.action, c.trackId]), [
    ["pause", null],
    ["play", songs.Three.spotify_track_id],
  ]);
  assert.deepEqual((await report(world.her)).commands, []);
  await admin.insert("host_commands", { session_id: (await drive()).id, action: "next", created_at: new Date(Date.now() - 60_000).toISOString() });
  assert.deepEqual((await report(world.her)).commands, []);
  assert.equal(spotifyPlayerCalls().length, 0);
});

test("queue songs her phone has started are marked played", async () => {
  await onAux(world.her);
  const item = (await rpc("queue_add", world.tomi, { p_mix: world.carMix, p_song: songs.Three.id })).body;
  await report(world.her, { p_played: [item] });
  assert.equal((await admin.select("queue_items"))[0].status, "played");
});

test("she ends her session without touching Spotify", async () => {
  await onAux(world.her);
  await player(world.her, "end");
  assert.equal(await drive(), undefined);
  assert.equal(spotifyPlayerCalls().length, 0);
});

test("she takes over from him: his Spotify stops and the queue survives", async () => {
  await onAux(world.tomi);
  await rpc("queue_add", world.tomi, { p_mix: world.carMix, p_song: songs.Three.id });
  await tick();
  music.player!.progress_ms = 42_000;
  await onAux(world.her, { take_over: true });
  const at = await drive();
  assert.equal(at.service, "apple");
  assert.equal(at.progress_ms, 42_000);
  assert.equal(music.player!.is_playing, false);
  assert.equal((await admin.select("queue_items"))[0].status, "waiting");
});

test("he takes over from her, at the same place in the song", async () => {
  await onAux(world.her);
  await report(world.her, { p_progress: 30_000 });
  const before = await drive();
  await onAux(world.tomi, { take_over: true });
  assert.equal(music.player!.item.id, songs.Two.spotify_track_id);
  assert.equal(music.player!.progress_ms, 30_000);
  assert.equal(fake.to("PUT /spotify/me/player/play").at(-1)!.body.context_uri, "spotify:playlist:made1");
  const reply = await rpc("host_report", world.her, { p_session: before.id, p_epoch: before.epoch, p_playing: true, p_track: "x", p_progress: 0 });
  assert.equal(reply.body.host, false, "her old reports are ignored");
});

test("without saying take over, the other phone does not grab the drive", async () => {
  await onAux(world.tomi);
  const reply = await invoke("on-aux", world.her, { mix_id: world.carMix });
  assert.equal(reply.body.error?.code, "taken", reply.text);
  assert.equal((await drive()).host_id, world.tomi.id);
});

const newMix = async () => (await rpc("create_mix", world.her, { p_name: "Chill" })).body as string;

test("a new Mix belongs to both of us, and names are not repeated", async () => {
  const chill = await newMix();
  assert.equal((await admin.select("mix_members", `mix_id=eq.${chill}`)).length, 2);
  assert.match((await rpc("create_mix", world.tomi, { p_name: " chill " })).body.message, /already/);
  assert.equal((await rpc("create_mix", world.stranger, { p_name: "Mine" })).body.code, "P0001");
});

test("a song copied to another Mix keeps its heart, and only once", async () => {
  const chill = await newMix();
  const copy = () => rpc("mix_add_song", world.her, { p_song: songs.One.id, p_mix: chill });
  assert.equal((await copy()).body, true);
  assert.equal((await copy()).body, false);
  assert.equal((await admin.select("mix_songs", `mix_id=eq.${chill}`))[0].owner_id, world.tomi.id);
});

test("playing a song from another Mix moves the drive and its queue there", async () => {
  const chill = await newMix();
  await rpc("mix_add_song", world.her, { p_song: songs.One.id, p_mix: chill });
  const [copy] = await admin.select("mix_songs", `mix_id=eq.${chill}`);
  await onAux(world.tomi);
  await rpc("queue_add", world.her, { p_mix: world.carMix, p_song: songs.Three.id });
  await player(world.her, "play", { song_id: copy.id });
  assert.equal((await drive()).mix_id, chill);
  assert.equal((await admin.select("queue_items"))[0].mix_id, chill);
  assert.equal((await rpc("current_drive", world.her)).body.mix_id, chill);
});

const asleep = () => admin.update("sessions", "ended_at=is.null", { looked_at: new Date(Date.now() - 60_000).toISOString() });

test("ending a sleeping phone's session admits the music may still be playing", async () => {
  await onAux(world.her);
  await asleep();
  const reply = await invoke("player", world.tomi, { mix_id: world.carMix, action: "end" });
  assert.equal(reply.body.paused, false);
});

test("taking over from a sleeping phone warns that it may still be playing", async () => {
  await onAux(world.her);
  await asleep();
  assert.match((await onAux(world.tomi, { take_over: true })).warning, /still be playing/);
});

test("if Spotify will not start after a take over, tapping again plays the same song", async () => {
  await onAux(world.her);
  await report(world.her, { p_progress: 30_000 });
  fake.on("PUT /spotify/me/player/play", { status: 500 });
  assert.equal((await invoke("on-aux", world.tomi, { mix_id: world.carMix, take_over: true })).status, 503);
  fake.reset();
  await onAux(world.tomi);
  assert.equal(music.player!.item.id, songs.Two.spotify_track_id);
  assert.equal(music.player!.progress_ms, 30_000);
});

test("she takes over but Spotify will not pause: she is told", async () => {
  await onAux(world.tomi);
  fake.on("PUT /spotify/me/player/pause", { status: 500 });
  assert.match((await onAux(world.her, { take_over: true })).warning, /still be playing/);
});

test("her phone counts as listening for 10 seconds", async () => {
  for (const [ago, awake] of [[null, false], [5_000, true], [15_000, false]] as const) {
    const lookedAt = () => admin.update("sessions", "ended_at=is.null", { looked_at: ago === null ? null : new Date(Date.now() - ago).toISOString() });

    await onAux(world.her);
    await lookedAt();
    const ended = await invoke("player", world.tomi, { mix_id: world.carMix, action: "end" });
    assert.equal(ended.body.paused, awake, `end, looked ${ago} ago: ${ended.text}`);

    await onAux(world.her);
    await lookedAt();
    const took = await onAux(world.tomi, { take_over: true });
    assert.equal(!!took.warning, !awake, `take over, looked ${ago} ago`);
    await invoke("player", world.tomi, { mix_id: world.carMix, action: "end" });
  }
});

const quietFor = (hours: number) =>
  admin.update("sessions", "ended_at=is.null", { last_activity_at: new Date(Date.now() - hours * 3_600_000).toISOString() });
const REPEAT = "PUT /spotify/me/player/repeat";

// Her phone pauses as soon as it is told the session is over, so a time limit that ends it stops the music.
test("her sleeping phone is never cut off by a quiet time limit, playing or paused", async () => {
  for (const playing of [true, false]) {
    await onAux(world.her);
    await report(world.her, { p_playing: playing });
    await quietFor(24);
    assert.ok((await rpc("current_drive", world.her)).body, `gone when she woke, playing: ${playing}`);
    assert.equal((await report(world.her, { p_playing: playing })).host, true);
    await player(world.tomi, "end");
    assert.equal(await drive(), undefined, "End still ends it");
  }
});

test("his quiet session still closes, without pausing Spotify", async () => {
  await onAux(world.tomi);
  await quietFor(2);
  await rpc("current_drive", world.tomi);
  assert.equal(await drive(), undefined);
  assert.equal(fake.to("PUT /spotify/me/player/pause").length, 0);
});

test("on his Spotify the Mix starts over after the last song, shuffled or not", async () => {
  for (const shuffle of [false, true]) {
    fake.calls.length = 0;
    await onAux(world.tomi, { shuffle });
    assert.equal(fake.to(REPEAT).at(-1)?.query.get("state"), "context", `shuffle: ${shuffle}`);
    await player(world.tomi, "end");
  }
});

test("Spotify refusing to repeat does not stop the session starting", async () => {
  fake.on(REPEAT, { status: 500 });
  await onAux(world.tomi);
  assert.equal(music.player!.is_playing, true);
});
