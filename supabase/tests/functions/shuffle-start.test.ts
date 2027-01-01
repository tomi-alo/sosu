// The shuffle button stays as you had it while a session starts.
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { startFake, type Fake } from "./fake.ts";
import { musicWorld, PHONE, track } from "./music.ts";
import { admin, invoke, makeWorld, type Person, type World } from "./helpers.ts";

const PLAY = "PUT /spotify/me/player/play";
const SHUFFLE = "PUT /spotify/me/player/shuffle";
const LOOK = "GET /spotify/me/player";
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
  music.mine = { road1: { name: "Road", tracks: ["One", "Two", "Three", "Four"].map((n) => track(n, "Band")) } };
  await invoke("import", world.tomi, { mix_id: world.carMix, spotify_playlist_ids: ["road1"] });
  songs = Object.fromEntries((await admin.select("mix_songs")).map((s) => [s.title, s]));
  fake.calls.length = 0;
});

const tick = async () => assert.equal((await invoke("tick", null, {}, { "x-tick-secret": "local-test-tick-secret" })).status, 200);
const onAux = async (who: Person, extra: object = {}) => {
  const reply = await invoke("on-aux", who, { mix_id: world.carMix, ...extra });
  assert.equal(reply.status, 200, reply.text);
};
const drive = async () => (await admin.select("sessions", "ended_at=is.null"))[0];
const uri = (title: string) => `spotify:track:${songs[title].spotify_track_id}`;

// a session that has got to 1:23 of a song
async function playingAt(song: { id: string; uri: string }, shuffle: boolean) {
  await onAux(world.tomi, { shuffle });
  music.player!.item = { id: song.id, uri: song.uri, type: "track" };
  music.player!.progress_ms = 83_000;
  await tick();
  const saved = await drive();
  assert.deepEqual([saved.current_track_id, saved.progress_ms], [song.id, 83_000], "the scene is set");
}
// Spotify forgets its own shuffle setting too, so it comes back as the opposite
async function closeSpotify(leftOn: boolean) {
  music.player = null;
  await tick();
  music.shuffle = leftOn;
  fake.calls.length = 0;
}
const three = () => ({ id: songs.Three.spotify_track_id as string, uri: uri("Three") });

// the timer looks while you are in Spotify, which has just opened with nothing loaded
async function openedEmpty() {
  music.devices = [{ ...PHONE, is_active: false }];
  music.player = { is_playing: false, device: PHONE, progress_ms: 0, item: null as never };
  await tick();
}

test("Spotify opened again with nothing loaded does not turn the button off", async () => {
  await playingAt(three(), true);
  await closeSpotify(false);
  await openedEmpty();
  assert.equal((await drive()).shuffle, true);
});

// SHUFFLE_PICK in run-functions.ts makes "random" always land near the end of the list, so the last song is the pick
test("I'm on aux, shuffled: the first song is the random pick, not the top of the Mix", async () => {
  await onAux(world.tomi, { shuffle: true });
  assert.equal(music.player!.item.uri, uri("Four"));
});

test("the session is saved as shuffled before Spotify is asked to play", async () => {
  const seen: boolean[] = [];
  fake.on(PLAY, async () => {
    seen.push((await drive()).shuffle);
    return undefined;
  });
  await onAux(world.tomi, { shuffle: true });
  assert.deepEqual(seen, [true]);
});

// Spotify is playing but has not been told about shuffle yet, and something looks at it
const lookBeforeShuffle = () => {
  const seen: boolean[] = [];
  fake.on(SHUFFLE, async () => {
    await tick();
    seen.push((await drive()).shuffle);
    return undefined;
  });
  return seen;
};

for (const on of [true, false]) {
  test(`a look at Spotify in the middle of a start does not turn the button ${on ? "off" : "on"}`, async () => {
    music.shuffle = !on;
    const seen = lookBeforeShuffle();
    await onAux(world.tomi, { shuffle: on });
    assert.deepEqual(seen, [on], "during the start");
    assert.equal((await drive()).shuffle, on, "after it");
  });
}

test("a look in the middle of his take over does not turn the button off", async () => {
  await onAux(world.her, { shuffle: true });
  music.shuffle = false;
  const seen = lookBeforeShuffle();
  await onAux(world.tomi, { take_over: true });
  assert.deepEqual(seen, [true]);
});

test("a look that began before shuffle was set and is answered after it does not turn the button off", async () => {
  let letGo = () => {};
  let late: Promise<void> | undefined;
  fake.on(SHUFFLE, async () => {
    const held = new Promise<void>((done) => (letGo = done));
    const asked = new Promise<void>((arrived) => {
      fake.on(LOOK, async () => {
        const old = { body: { ...music.player!, shuffle_state: false } };
        arrived();
        await held;
        return old;
      });
    });
    late = tick();
    await asked;
    return undefined;
  });
  await onAux(world.tomi, { shuffle: true });
  letGo();
  await late;
  assert.equal(music.shuffle, true, "Spotify is shuffling");
  assert.equal((await drive()).shuffle, true);
});

// Looks are held off while a session starts. That must never outlast the start by more than a few seconds.
test("looks are held off for 5 seconds at most, in case the start dies half way", async () => {
  let ahead = 0;
  fake.on(PLAY, async () => {
    ahead = Date.parse((await drive()).looked_at) - Date.now();
    return undefined;
  });
  await onAux(world.tomi, { shuffle: true });
  assert.ok(ahead > 0 && ahead <= 5000, `held for ${ahead} ms`);
});

for (const [what, route, status] of [["play", PLAY, 403], ["shuffle", SHUFFLE, 500]] as const) {
  test(`Spotify failing at ${what}: the next look is believed straight away`, async () => {
    await onAux(world.her, { shuffle: true });
    fake.on(route, { status });
    await invoke("on-aux", world.tomi, { mix_id: world.carMix, take_over: true });
    assert.ok(fake.to(route).length, "it was tried");
    fake.reset();
    music.player = { is_playing: true, device: PHONE, progress_ms: 7000, item: { ...three(), type: "track" } };
    music.shuffle = false;
    await tick();
    const seen = await drive();
    assert.deepEqual([seen.current_track_id, seen.progress_ms, seen.shuffle], [three().id, 7000, false]);
  });
}

test("shuffle flipped inside Spotify after the start still shows on the button", async () => {
  await onAux(world.tomi, { shuffle: true });
  music.shuffle = false;
  await tick();
  assert.equal((await drive()).shuffle, false);
});
