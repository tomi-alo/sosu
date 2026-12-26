// Pause, resume, next and "play this now", for either of us while a drive is on.
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { startFake, type Fake } from "./fake.ts";
import { musicWorld, PHONE, track } from "./music.ts";
import { admin, invoke, makeWorld, rpc, type Person, type World } from "./helpers.ts";

const PLAY = "PUT /spotify/me/player/play";
const NEXT = "POST /spotify/me/player/next";
const QUEUE = "POST /spotify/me/player/queue";
let world: World;
let fake: Fake;
let music: ReturnType<typeof musicWorld>;
let songs: Record<string, any>;
const extra = track("Extra", "Guest");

before(async () => {
  fake = await startFake();
  music = musicWorld(fake);
});
after(() => fake.close());

const tick = () => invoke("tick", null, {}, { "x-tick-secret": "local-test-tick-secret" });
const player = (who: Person | null, action: string, what: object = {}) => invoke("player", who, { mix_id: world.carMix, action, ...what });
const does = async (who: Person, action: string, what: object = {}) => {
  const reply = await player(who, action, what);
  assert.equal(reply.status, 200, reply.text);
  return reply.body;
};
const uri = (title: string) => `spotify:track:${songs[title].spotify_track_id}`;
const now = () => music.player!.item.uri;
const items = () => admin.select("queue_items", "order=position.asc");
const queued = async (title: string): Promise<string> => (await rpc("queue_add", world.her, { p_mix: world.carMix, p_song: songs[title].id })).body;
const result = { spotify_track_id: extra.id, isrc: "X1", title: "Extra", artist: "Guest", duration_ms: 1000 };
// Let the short "do not trust looks yet" window after a play pass.
const settle = () => admin.update("sessions", "ended_at=is.null", { looked_at: new Date(Date.now() - 1000).toISOString() });

beforeEach(async () => {
  fake.reset();
  music.reset();
  world = await makeWorld();
  await invoke("spotify-login", world.tomi, { action: "connect", code: "c", code_verifier: "v", redirect_uri: "sosu://callback" });
  music.mine = { road1: { name: "Road", tracks: ["One", "Two", "Three", "Four"].map((n) => track(n, "Band")) } };
  await invoke("import", world.tomi, { mix_id: world.carMix, spotify_playlist_ids: ["road1"] });
  songs = Object.fromEntries((await admin.select("mix_songs")).map((s) => [s.title, s]));
  assert.equal((await invoke("on-aux", world.tomi, { mix_id: world.carMix })).status, 200);
  await tick();
  fake.calls.length = 0;
});

test("either of us pauses, resumes and skips", async () => {
  for (const who of [world.her, world.tomi]) {
    await does(who, "pause");
    assert.equal(music.player!.is_playing, false);
    await does(who, "resume");
    assert.equal(music.player!.is_playing, true);
  }
  await does(world.her, "next");
  assert.equal(now(), uri("Two"));
});

test("pause while paused and resume while playing are not errors", async () => {
  await does(world.her, "resume");
  await does(world.her, "pause");
  await does(world.her, "pause");
});

test("Spotify really refusing is said out loud", async () => {
  fake.on("PUT /spotify/me/player/pause", { status: 403 });
  assert.equal((await player(world.her, "pause")).body.error?.code, "spotify_refused");
});

test("nobody on aux, outsiders and nonsense are refused and Spotify is not touched", async () => {
  assert.equal((await player(world.stranger, "pause")).status, 403);
  assert.equal((await player(null, "pause")).status, 401);
  assert.equal((await player(world.her, "stop")).status, 400);
  assert.equal((await player(world.her, "play")).status, 400);
  await rpc("end_session", world.tomi, { p_mix: world.carMix });
  for (const action of ["pause", "resume", "next", "play"]) {
    assert.equal((await player(world.her, action, { song_id: songs.Two.id })).body.error.code, "no_drive");
  }
  assert.equal(fake.calls.length, 0);
});

test("a gone phone gets a plain message", async () => {
  music.player = null;
  music.devices = [];
  for (const action of ["pause", "resume", "next"]) {
    assert.equal((await player(world.her, action)).body.error?.code, "no_device", action);
  }
});

test("music on a computer stays there", async () => {
  music.player!.device = { ...PHONE, id: "pc", type: "Computer" };
  music.devices.push(music.player!.device);
  await does(world.her, "play", { song_id: songs.Three.id });
  assert.equal(fake.to(PLAY)[0].query.get("device_id"), "pc");
});

test("next plays a just-queued song, not the next one in the Mix", async () => {
  await queued("Four");
  await does(world.her, "next");
  assert.equal(now(), uri("Four"));
});

test("two taps on next skip one song", async () => {
  await Promise.all([does(world.her, "next"), does(world.tomi, "next")]);
  assert.equal(fake.to(NEXT).length, 1);
});

test("playing a Mix song carries the Mix on from there", async () => {
  await does(world.her, "play", { song_id: songs.Three.id });
  assert.equal(now(), uri("Three"));
  assert.deepEqual(fake.to(PLAY)[0].body, { context_uri: "spotify:playlist:made1", offset: { uri: uri("Three") } });
});

test("playing a search result does not leave silence after it", async () => {
  await does(world.her, "play", { track: result });
  assert.equal(now(), extra.uri);
  assert.deepEqual(music.context, [uri("Two"), uri("Three"), uri("Four"), uri("One")], "then the Mix from where we were");
});

test("playing a waiting queued song plays it once", async () => {
  const id = await queued("Three");
  await does(world.tomi, "play", { item_id: id });
  assert.equal(now(), uri("Three"));
  await tick();
  assert.equal((await items())[0].status, "played");
  assert.equal(fake.to(QUEUE).length, 0);
});

test("playing the song Spotify already holds does not queue it to play twice", async () => {
  const id = await queued("Three");
  await tick();
  await does(world.tomi, "play", { item_id: id });
  assert.equal(now(), uri("Three"));
  assert.equal(music.queue.length, 0);
  await settle();
  await tick();
  assert.equal(music.queue.length, 0);
});

// Seen on a real phone: starting a new song empties Spotify's own queue.
test("tapping another song does not lose the queued one Spotify was holding", async () => {
  await queued("Four");
  await queued("Three");
  await tick();
  for (const title of ["Two", "One", "Two"]) {
    await does(world.her, "play", { song_id: songs[title].id });
    assert.deepEqual((await items()).map((i) => i.status), ["waiting", "waiting"]);
    await settle();
    await tick();
  }
  assert.deepEqual((await items()).map((i) => i.status), ["sent", "waiting"]);
  assert.deepEqual(music.queue, [uri("Four")], "handed over again, once");
  await does(world.her, "next");
  assert.equal(now(), uri("Four"));
});

test("tapping the held song plays that song even if Spotify has forgotten it", async () => {
  const id = await queued("Three");
  await tick();
  music.queue = [];
  await does(world.tomi, "play", { item_id: id });
  assert.equal(now(), uri("Three"));
  await settle();
  await tick();
  assert.equal((await items())[0].status, "played");
  assert.equal(music.queue.length, 0);
});

test("a look from just before the tap cannot undo it", async () => {
  await does(world.her, "play", { song_id: songs.Three.id });
  const [drive] = await admin.select("sessions", "ended_at=is.null");
  assert.ok(Date.parse(drive.looked_at) > Date.now());
  assert.equal(drive.current_track_id, songs.Three.spotify_track_id);
});

test("a play that fails leaves the queued song waiting", async () => {
  const id = await queued("Three");
  fake.on(PLAY, { status: 404 });
  assert.equal((await player(world.tomi, "play", { item_id: id })).body.error?.code, "no_device");
  assert.equal((await items())[0].status, "waiting");
});

test("songs and queue items from elsewhere are refused", async () => {
  const other = await admin.insert("mixes", { name: "Private" });
  const foreign = await admin.insert("mix_songs", { mix_id: other.id, title: "X", artist: "Y", source: "search", spotify_track_id: "zzz", match_status: "matched" });
  for (const what of [{ song_id: foreign.id }, { item_id: foreign.id }, { song_id: "nonsense" }, { track: { title: "x" } }]) {
    assert.equal((await player(world.her, "play", what)).status, 400, JSON.stringify(what));
  }
  assert.equal(fake.to(PLAY).length, 0);
});

test("using the player counts as a tap for the one-hour rule", async () => {
  await admin.update("sessions", "ended_at=is.null", { last_activity_at: new Date(Date.now() - 59 * 60_000).toISOString() });
  await does(world.her, "pause");
  const [drive] = await admin.select("sessions", "ended_at=is.null");
  assert.ok(Date.now() - Date.parse(drive.last_activity_at) < 60_000);
});

const ongoing = () => admin.select("sessions", "ended_at=is.null");

test("end session: the music pauses and the drive is over, from either phone", async () => {
  await does(world.her, "end");
  assert.equal(music.player!.is_playing, false);
  assert.equal((await ongoing()).length, 0);
  await does(world.tomi, "end"); // tapping it again is not an error
});

test("end session still ends the drive when Spotify will not pause", async () => {
  fake.on("PUT /spotify/me/player/pause", { status: 503 });
  assert.equal((await does(world.tomi, "end")).paused, false);
  assert.equal((await ongoing()).length, 0);
});

test("a stranger cannot end a drive or stop the music", async () => {
  assert.equal((await player(world.stranger, "end")).status, 403);
  assert.equal(music.player!.is_playing, true);
  assert.equal((await ongoing()).length, 1);
});

const SEEK = "PUT /spotify/me/player/seek";
// Skip, and let the timer see where that landed.
const skip = async () => {
  await admin.update("sessions", "ended_at=is.null", { skipped_at: null });
  await does(world.tomi, "next");
  await tick();
};

test("previous goes back a song, and again goes back further", async () => {
  await skip();
  await skip();
  assert.equal(now(), uri("Three"));
  await does(world.her, "previous");
  assert.equal(now(), uri("Two"));
  await settle();
  await tick();
  await does(world.her, "previous");
  assert.equal(now(), uri("One"), "it does not bounce back to Three");
});

test("previous well into a song starts it again", async () => {
  await skip();
  music.player!.progress_ms = 30_000;
  await does(world.tomi, "previous");
  assert.equal(now(), uri("Two"));
  assert.equal(music.player!.progress_ms, 0);
  assert.equal(fake.to(SEEK).length, 1);
});

test("previous with nothing before it starts the song again", async () => {
  await does(world.tomi, "previous");
  assert.equal(now(), uri("One"));
  assert.equal(fake.to(SEEK).length, 1);
});

test("going back from a queued song keeps it, as the next one", async () => {
  await queued("Four");
  await tick();
  await skip();
  assert.equal(now(), uri("Four"));
  assert.equal((await items())[0].status, "played");
  await does(world.tomi, "previous");
  assert.equal(now(), uri("One"));
  assert.equal((await items())[0].status, "waiting");
});

test("going back keeps the queue in its order", async () => {
  for (const title of ["Four", "Three", "Two"]) await queued(title);
  await tick();
  await skip();
  assert.equal(now(), uri("Four"));
  await tick();
  await does(world.tomi, "previous");
  const waiting = (await items()).filter((i) => i.status !== "played");
  assert.deepEqual(waiting.map((i) => i.title), ["Four", "Three", "Two"]);
});

test("a late start of the session does not leave the held song stuck", async () => {
  await queued("Three");
  await tick();
  await admin.update("sessions", "ended_at=is.null", { device_id: null }); // claimed, never started
  assert.equal((await invoke("on-aux", world.tomi, { mix_id: world.carMix })).status, 200);
  assert.equal((await items())[0].status, "waiting");
});

test("shuffle reaches Spotify and is remembered for both phones", async () => {
  await does(world.her, "shuffle", { on: true });
  assert.equal(music.shuffle, true);
  assert.equal((await admin.select("sessions", "ended_at=is.null"))[0].shuffle, true);
  music.shuffle = false; // turned off inside Spotify
  await tick();
  assert.equal((await admin.select("sessions", "ended_at=is.null"))[0].shuffle, false);
});

test("tapping the held song in the Mix does not play it twice", async () => {
  const item = await queued("Three");
  await tick();
  await does(world.tomi, "play", { song_id: songs.Three.id });
  await settle();
  await tick();
  assert.equal((await items()).find((i) => i.id === item)!.status, "played");
  assert.equal(fake.to(QUEUE).length, 1);
});

test("a lost reply to play puts the held song in doubt too", async () => {
  const item = await queued("Four");
  await tick();
  fake.on(PLAY, { status: 503 });
  assert.equal((await player(world.tomi, "play", { song_id: songs.Three.id })).status, 503);
  assert.equal((await items()).find((i) => i.id === item)!.status, "unconfirmed");
});
