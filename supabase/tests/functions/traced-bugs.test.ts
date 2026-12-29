// Bugs found by reading the code paths: slow taps during an import, a lost shuffle, a copy that never synced,
// "0 new" after a lost reply, the wrong first song, and silence from a sleeping phone.
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { startFake, type Fake } from "./fake.ts";
import { musicWorld, track } from "./music.ts";
import { admin, invoke, makeWorld, rpc, type Person, type World } from "./helpers.ts";

const PLAY = "PUT /spotify/me/player/play";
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
  return reply.body;
};
const drive = async () => (await admin.select("sessions", "ended_at=is.null"))[0];
const report = async (who: Person) => {
  const at = await drive();
  await rpc("host_report", who, { p_session: at.id, p_epoch: at.epoch, p_playing: true, p_track: songs.Two.spotify_track_id, p_progress: 5000 });
};
const tick = () => invoke("tick", null, {}, { "x-tick-secret": "local-test-tick-secret" });

// an import is running, and has a matched song it has not sent to Spotify yet
async function importStillRunning() {
  const late = await admin.insert("mix_songs", {
    mix_id: world.carMix, source: "search", title: "Late", artist: "Band", duration_ms: 200_000,
    spotify_track_id: track("Late", "Band").id, match_status: "matched",
  });
  await admin.update("mixes", `id=eq.${world.carMix}`, { import_started_at: new Date().toISOString() });
  return late;
}
async function quickly(work: () => Promise<unknown>) {
  const from = Date.now();
  await work();
  assert.ok(Date.now() - from < 4000, `took ${Date.now() - from} ms`);
}

test("tapping a song during an import does not wait for the import", async () => {
  await onAux(world.tomi);
  const late = await importStillRunning();
  await quickly(() => player(world.tomi, "play", { song_id: late.id }));
  assert.equal(music.player!.item.id, late.spotify_track_id);
});

test("taking over during an import does not wait for the import", async () => {
  await onAux(world.her);
  await report(world.her);
  await importStillRunning();
  await quickly(() => onAux(world.tomi, { take_over: true }));
  assert.equal(music.player!.item.id, songs.Two.spotify_track_id);
});

for (const on of [true, false]) {
  test(`taking over keeps shuffle ${on ? "on" : "off"}, whatever Spotify was left on`, async () => {
    await onAux(world.her, { shuffle: on });
    await report(world.her);
    music.shuffle = !on;
    await onAux(world.tomi, { take_over: true });
    assert.equal(music.shuffle, on);
    await tick();
    assert.equal((await drive()).shuffle, on);
  });
}

test("a song copied to another Mix reaches that Mix's Spotify copy", async () => {
  const chill = (await rpc("create_mix", world.her, { p_name: "Chill" })).body as string;
  assert.equal((await rpc("mix_add_song", world.her, { p_song: songs.One.id, p_mix: chill })).body, true);
  const reply = await invoke("add-song", world.her, { mix_id: chill, to: "sync" });
  assert.equal(reply.status, 200, reply.text);
  const [mix] = await admin.select("mixes", `id=eq.${chill}`);
  assert.deepEqual(music.made[mix.spotify_playlist_id], [`spotify:track:${songs.One.spotify_track_id}`]);
});

test("only someone in the Mix can have it synced", async () => {
  const reply = await invoke("add-song", world.stranger, { mix_id: world.carMix, to: "sync" });
  assert.equal(reply.body.error?.code, "not_allowed", reply.text);
});

const RUN = "11111111-1111-4111-8111-111111111111";

test("an import says how many songs its run brought in, however often it is asked", async () => {
  music.mine.gym = { name: "Gym", tracks: ["Four", "Five", "One"].map((n) => track(n, "Band")) };
  const send = () => invoke("import", world.tomi, { mix_id: world.carMix, spotify_playlist_ids: ["gym"], run_id: RUN });
  const first = await send();
  assert.deepEqual([first.body.added, first.body.run_added], [2, 2], first.text);
  const again = await send();
  assert.deepEqual([again.body.added, again.body.run_added], [0, 2], again.text);
});

test("an older build that sends no run id gets no run count", async () => {
  const reply = await invoke("import", world.tomi, { mix_id: world.carMix, spotify_playlist_ids: ["road1"] });
  assert.equal(reply.status, 200, reply.text);
  assert.equal("run_added" in reply.body, false);
});

test("starting by tapping a song plays that song first, and only that", async () => {
  const reply = await onAux(world.tomi, { song_id: songs.Three.id });
  assert.equal(reply.started_song, true);
  assert.equal(fake.to(PLAY).length, 1);
  assert.equal(music.player!.item.id, songs.Three.spotify_track_id);
  assert.equal((await drive()).current_track_id, songs.Three.spotify_track_id);
});

test("shuffle on does not change which tapped song starts", async () => {
  await onAux(world.tomi, { song_id: songs.Two.id, shuffle: true });
  assert.equal(music.player!.item.id, songs.Two.spotify_track_id);
  assert.equal(music.shuffle, true);
});

test("a tapped song that is not in the Spotify copy yet still starts first", async () => {
  const late = await importStillRunning();
  await onAux(world.tomi, { song_id: late.id });
  assert.equal(music.player!.item.id, late.spotify_track_id);
});

test("on her phone, the tapped song is saved as the one to start with", async () => {
  const reply = await onAux(world.her, { song_id: songs.Three.id });
  assert.equal(reply.started_song, true);
  assert.equal((await drive()).current_track_id, songs.Three.spotify_track_id);
  assert.equal(fake.to(PLAY).length, 0);
});

test("joining a running session does not claim to have started the song", async () => {
  await onAux(world.tomi);
  const reply = await onAux(world.tomi, { song_id: songs.Three.id });
  assert.equal(reply.already, true);
  assert.equal(reply.started_song, undefined);
});

test("a song that is not in the Mix starts nothing", async () => {
  for (const song_id of ["nope", "22222222-2222-4222-8222-222222222222"]) {
    const reply = await invoke("on-aux", world.tomi, { mix_id: world.carMix, song_id });
    assert.equal(reply.body.error?.code, "bad_request", reply.text);
  }
  assert.equal(await drive(), undefined);
});

const ASLEEP = "Her phone is asleep. Open sosu on it.";
const secondsAgo = (s: number) => new Date(Date.now() - s * 1000).toISOString();
const lastHeard = (s: number) => admin.update("sessions", "ended_at=is.null", { looked_at: secondsAgo(s), started_at: secondsAgo(60) });

test("his taps on a sleeping phone say it is asleep, and are still left for it", async () => {
  await onAux(world.her);
  await lastHeard(20);
  for (const action of ["pause", "resume", "next"]) assert.equal((await player(world.tomi, action)).warning, ASLEEP, action);
  assert.equal((await admin.select("host_commands")).length, 3);
});

test("no warning while her phone is listening, or has only just started", async () => {
  await onAux(world.her);
  assert.equal((await player(world.tomi, "pause")).warning, undefined, "not reported yet");
  await report(world.her);
  assert.equal((await player(world.tomi, "pause")).warning, undefined);
});

test("she is never told her own phone is asleep", async () => {
  await onAux(world.her);
  await lastHeard(20);
  assert.equal((await player(world.her, "play", { song_id: songs.One.id })).warning, undefined);
});
