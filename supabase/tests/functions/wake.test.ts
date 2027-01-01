// Pressing play after Spotify was closed brings back the same song, from where it stopped, with shuffle as you had it.
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { startFake, type Fake } from "./fake.ts";
import { musicWorld, PHONE, track } from "./music.ts";
import { admin, invoke, makeWorld, rpc, type Person, type World } from "./helpers.ts";

const PLAY = "PUT /spotify/me/player/play";
const SHUFFLE = "PUT /spotify/me/player/shuffle";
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
const resume = async (what: object = {}) => {
  const reply = await invoke("player", world.tomi, { mix_id: world.carMix, action: "resume", ...what });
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

for (const [name, open] of [["closed", false], ["open again with nothing loaded", true]] as const) {
  test(`play with Spotify ${name}: the same song, from where it stopped`, async () => {
    await playingAt(three(), true);
    const device = music.player!.device;
    await closeSpotify(false);
    if (open) music.player = { is_playing: false, device, progress_ms: 0, item: null as never };
    await resume();
    assert.equal(music.player!.item.uri, uri("Three"));
    assert.equal(music.player!.progress_ms, 83_000);
    assert.equal(music.player!.is_playing, true);
    assert.equal(fake.to(PLAY).length, 1, "started once");
    assert.equal(fake.to(PLAY)[0].body.context_uri, "spotify:playlist:made1");
    assert.deepEqual(music.context, [uri("Four")], "and the Mix goes on after it");
  });
}

test("play with Spotify closed: a song that is not in the Mix comes back too", async () => {
  await playingAt(track("Extra", "Guest"), false);
  await closeSpotify(false);
  await resume();
  assert.equal(music.player!.item.uri, track("Extra", "Guest").uri);
  assert.equal(music.player!.progress_ms, 83_000);
  assert.deepEqual(music.context, ["One", "Two", "Three", "Four"].map(uri), "with the Mix after it, in its order");
});

for (const on of [true, false]) {
  test(`play with Spotify closed: shuffle stays ${on ? "on" : "off"}, whatever Spotify was left on`, async () => {
    await playingAt(three(), on);
    await closeSpotify(!on);
    await resume();
    assert.equal(music.shuffle, on, "in Spotify");
    await tick();
    assert.equal((await drive()).shuffle, on, "on the button");
  });
}

// the timer looks while you are in Spotify, which has just opened with nothing loaded
async function openedEmpty() {
  music.devices = [{ ...PHONE, is_active: false }];
  music.player = { is_playing: false, device: PHONE, progress_ms: 0, item: null as never };
  await tick();
}

test("the whole way: play finds no Spotify, it is opened, play again: the same song, place and shuffle", async () => {
  await playingAt(three(), true);
  await closeSpotify(false);
  music.devices = [];
  const first = await invoke("player", world.tomi, { mix_id: world.carMix, action: "resume" });
  assert.equal(first.body.error?.code, "no_device", first.text);
  const saved = await drive();
  assert.deepEqual([saved.current_track_id, saved.progress_ms, saved.shuffle], [three().id, 83_000, true], "a failed press loses nothing");
  await openedEmpty();
  await resume();
  assert.equal(music.player!.item.uri, uri("Three"));
  assert.equal(music.player!.progress_ms, 83_000);
  assert.equal(music.shuffle, true);
  assert.equal(fake.to(PLAY).length, 1, "started once");
});

test("play with no song saved yet, shuffled: starts on a song picked from the Mix, like I'm on aux", async () => {
  await onAux(world.tomi, { shuffle: true });
  assert.equal((await drive()).current_track_id, null, "the scene is set");
  await closeSpotify(false);
  await resume();
  const what = fake.to(PLAY)[0].body;
  assert.equal(what.context_uri, "spotify:playlist:made1");
  assert.equal(what.offset?.uri, uri("Four"), "the random pick, not the top of the Mix");
  assert.equal(music.shuffle, true);
});

test("play with no song saved yet, shuffle off: starts at the top, in order", async () => {
  await onAux(world.tomi, { shuffle: false });
  await closeSpotify(true);
  await resume();
  assert.equal(music.player!.item.uri, uri("One"));
  assert.equal(music.shuffle, false);
});

test("play with Spotify closed: the queued song it was holding still plays next", async () => {
  await playingAt(three(), false);
  const queued = await rpc("queue_add", world.tomi, { p_mix: world.carMix, p_song: songs.One.id });
  assert.equal(queued.status, 200, queued.text);
  await tick();
  assert.deepEqual(music.queue, [uri("One")], "the scene is set");
  await closeSpotify(false);
  music.queue = [];
  await resume();
  await tick();
  assert.deepEqual(music.queue, [uri("One")]);
});

test("play with Spotify only paused: it carries on, and nothing is started or reshuffled", async () => {
  await playingAt(three(), true);
  music.player!.is_playing = false;
  fake.calls.length = 0;
  await resume();
  assert.deepEqual(fake.to(PLAY).map((call) => call.body), [null]);
  assert.equal(fake.to(SHUFFLE).length, 0);
  assert.equal(music.player!.is_playing, true);
});

test("play when music is already going, even something else: it is left alone", async () => {
  await playingAt(three(), true);
  const other = track("Podcast", "Someone");
  music.player!.item = { id: other.id, uri: other.uri, type: "track" };
  fake.calls.length = 0;
  await resume();
  assert.equal(fake.to(PLAY).length, 0);
  assert.equal(fake.to(SHUFFLE).length, 0);
  assert.equal(music.player!.item.uri, other.uri);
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

test("a look in the middle of play bringing the song back does not turn the button off", async () => {
  await playingAt(three(), true);
  await closeSpotify(false);
  const seen = lookBeforeShuffle();
  await resume();
  assert.deepEqual(seen, [true]);
});

// ---- the app's own try after coming back from Spotify says so with "woken" ----

// Spotify opens with a song of its own choosing, paused
const loaded = (item: object) => {
  music.player = { is_playing: false, device: PHONE, progress_ms: 5000, item: { type: "track", ...item } as never };
  fake.calls.length = 0;
};
const other = track("Podcast", "Someone");

test("back from Spotify with a different song paused in it: the session's song plays, from where it stopped", async () => {
  await playingAt(three(), true);
  await closeSpotify(false);
  loaded(other);
  await resume({ woken: true });
  assert.equal(music.player!.item.uri, uri("Three"));
  assert.equal(music.player!.progress_ms, 83_000);
  assert.equal(music.shuffle, true);
});

test("an ordinary play with a different song paused carries on with that song, never back to an older one", async () => {
  await playingAt(three(), true);
  loaded({ id: songs.Four.spotify_track_id, uri: uri("Four") });
  await resume();
  assert.deepEqual(fake.to(PLAY).map((call) => call.body), [null]);
  assert.equal(music.player!.item.uri, uri("Four"));
});

for (const [name, item] of [
  ["the same song", () => three()],
  ["another copy of the same song", () => ({ id: "copy", uri: "spotify:track:copy", name: "Three", artists: [{ name: "Band" }] })],
] as const) {
  test(`back from Spotify with ${name} paused in it: it just carries on`, async () => {
    await playingAt(three(), true);
    await closeSpotify(true);
    loaded(item());
    await resume({ woken: true });
    assert.deepEqual(fake.to(PLAY).map((call) => call.body), [null]);
  });
}

test("back from Spotify with music already going, even something else: it is left alone", async () => {
  await playingAt(three(), true);
  loaded(other);
  music.player!.is_playing = true;
  await resume({ woken: true });
  assert.equal(fake.to(PLAY).length, 0);
  assert.equal(music.player!.item.uri, other.uri);
});

test("a song tapped while Spotify was closed plays once it is open, and shuffle stays on", async () => {
  await playingAt(three(), true);
  await closeSpotify(false);
  await openedEmpty();
  const reply = await invoke("player", world.tomi, { mix_id: world.carMix, action: "play", song_id: songs.Two.id });
  assert.equal(reply.status, 200, reply.text);
  assert.equal(music.player!.item.uri, uri("Two"));
  assert.equal(music.shuffle, true, "in Spotify");
  assert.equal((await drive()).shuffle, true, "on the button");
});

// ---- Spotify opens with a song of its own in it, paused, and its own shuffle setting ----

const tapSong = async (title: string, what: object = {}) => {
  const reply = await invoke("player", world.tomi, { mix_id: world.carMix, action: "play", song_id: songs[title].id, ...what });
  assert.equal(reply.status, 200, reply.text);
  return reply.body;
};
const WAKES: [string, () => object, () => Promise<unknown>, string][] = [
  ["play, a different song loaded", () => other, () => resume({ woken: true }), "Three"],
  ["play, the same song loaded", three, () => resume({ woken: true }), "Three"],
  ["a tapped song, a different one loaded", () => other, () => tapSong("Two", { woken: true }), "Two"],
];
for (const [name, item, wake, title] of WAKES) {
  for (const looked of [true, false]) {
    for (const on of [true, false]) {
      test(`back from Spotify, ${name}, ${looked ? "" : "not "}looked at meanwhile: shuffle is still ${on ? "on" : "off"}`, async () => {
        await playingAt(three(), on);
        await closeSpotify(!on);
        loaded(item());
        if (looked) await tick();
        assert.equal((await drive()).shuffle, on, "on the button, before");
        await wake();
        assert.equal(music.player!.item.uri, uri(title));
        assert.equal(music.shuffle, on, "in Spotify");
        await admin.update("sessions", "ended_at=is.null", { looked_at: new Date(Date.now() - 1000).toISOString() });
        await tick();
        assert.equal((await drive()).shuffle, on, "on the button, after");
      });
    }
  }
}

for (const [name, item, wake] of WAKES) {
  test(`back from Spotify, ${name}: a look before shuffle is set does not turn the button off`, async () => {
    await playingAt(three(), true);
    await closeSpotify(false);
    loaded(item());
    const seen = lookBeforeShuffle();
    await wake();
    assert.deepEqual(seen, [true]);
  });
}

test("a song tapped with Spotify just opened: a look before shuffle is set does not turn the button off", async () => {
  await playingAt(three(), true);
  await closeSpotify(false);
  await openedEmpty();
  const seen = lookBeforeShuffle();
  await tapSong("Two");
  assert.deepEqual(seen, [true]);
});

test("a tapped song that Spotify refuses: the next look is believed straight away", async () => {
  await playingAt(three(), true);
  await closeSpotify(false);
  await openedEmpty();
  fake.on(PLAY, { status: 403 });
  const reply = await invoke("player", world.tomi, { mix_id: world.carMix, action: "play", song_id: songs.Two.id, woken: true });
  assert.equal(reply.body.error?.code, "spotify_refused", reply.text);
  fake.reset();
  music.player = { is_playing: true, device: PHONE, progress_ms: 7000, item: { id: songs.Four.spotify_track_id, uri: uri("Four"), type: "track" } };
  await tick();
  assert.equal((await drive()).current_track_id, songs.Four.spotify_track_id);
});

test("back from Spotify with his own music playing: the tapped song leaves it alone, and the session stays on its Mix", async () => {
  await playingAt(three(), true);
  const chill = await admin.insert("mixes", { name: "Chill" });
  await admin.insert("mix_members", { mix_id: chill.id, user_id: world.tomi.id });
  const song = await admin.insert("mix_songs", { mix_id: chill.id, title: "T", artist: "A", source: "search", spotify_track_id: "abc", match_status: "matched" });
  loaded(other);
  music.player!.is_playing = true;
  for (const song_id of [songs.Two.id, song.id]) {
    const reply = await invoke("player", world.tomi, { mix_id: world.carMix, action: "play", song_id, woken: true });
    assert.deepEqual([reply.status, reply.body.left_alone], [200, true], reply.text);
  }
  assert.equal(fake.to(PLAY).length, 0);
  assert.equal(music.player!.item.uri, other.uri);
  assert.equal((await drive()).mix_id, world.carMix);
});

test("an ordinary tap still plays over whatever is playing", async () => {
  await playingAt(three(), true);
  loaded(other);
  music.player!.is_playing = true;
  assert.equal((await tapSong("Two")).left_alone, undefined);
  assert.equal(music.player!.item.uri, uri("Two"));
});

// ---- shuffle tapped while the music is still starting: the newest choice wins ----

const tapShuffle = (on: boolean) => invoke("player", world.her, { mix_id: world.carMix, action: "shuffle", on });
const later = () => admin.update("sessions", "ended_at=is.null", { started_at: new Date(Date.now() - 60_000).toISOString() });
const closed = async (on: boolean) => {
  await playingAt(three(), on);
  await closeSpotify(on);
};
const STARTS: [string, (on: boolean) => Promise<unknown>, (on: boolean) => Promise<unknown>][] = [
  ["I'm on aux", async () => {}, (on) => onAux(world.tomi, { shuffle: on })],
  ["I'm on aux again after Spotify closed", async (on) => { await closed(on); await later(); }, () => onAux(world.tomi)],
  ["a take over", (on) => onAux(world.her, { shuffle: on }), () => onAux(world.tomi, { take_over: true })],
  ["play with Spotify closed", closed, () => resume()],
  ["back from Spotify, the same song loaded", async (on) => { await closed(on); loaded(three()); }, () => resume({ woken: true })],
  ["back from Spotify, a tapped song", async (on) => { await closed(on); loaded(other); }, () => tapSong("Two", { woken: true })],
];
for (const [name, set, start] of STARTS) {
  for (const [when, door] of [["before Spotify plays", PLAY], ["just before shuffle is sent", SHUFFLE]] as const) {
    for (const on of [true, false]) {
      test(`${name}: shuffle turned ${on ? "off" : "on"} ${when} stays ${on ? "off" : "on"}`, async () => {
        await set(on);
        music.shuffle = on;
        let tap: ReturnType<typeof tapShuffle> | undefined;
        fake.on(door, async () => {
          if (!tap) await (tap = tapShuffle(!on));
          return undefined;
        });
        await start(on);
        assert.equal((await tap)?.status, 200, "the tap is taken");
        assert.equal(music.shuffle, !on, "in Spotify");
        assert.equal((await drive()).shuffle, !on, "on the button");
      });
    }
  }
}

test("shuffle tapped with Spotify closed and nothing starting still says there is no device, and changes nothing", async () => {
  await playingAt(three(), true);
  await closeSpotify(true);
  const reply = await tapShuffle(false);
  assert.equal(reply.body.error?.code, "no_device", reply.text);
  assert.equal((await drive()).shuffle, true);
});

// ---- the tapped song is the queued one Spotify was given, and it is already loaded ----

async function heldSongLoaded(on: boolean) {
  await playingAt(three(), on);
  const queued = await rpc("queue_add", world.tomi, { p_mix: world.carMix, p_song: songs.Two.id });
  assert.equal(queued.status, 200, queued.text);
  await tick();
  await closeSpotify(!on);
  loaded({ id: songs.Two.spotify_track_id, uri: uri("Two") });
}
for (const on of [true, false]) {
  test(`back from Spotify, the tapped song is the queued one it has loaded: shuffle is still ${on ? "on" : "off"}`, async () => {
    await heldSongLoaded(on);
    await tapSong("Two", { woken: true });
    assert.deepEqual(fake.to(PLAY).map((call) => call.body), [null], "it just carries on");
    assert.equal(music.shuffle, on, "in Spotify");
    assert.equal((await drive()).shuffle, on, "on the button");
  });
}

test("an ordinary tap on the queued song Spotify has loaded sends no shuffle", async () => {
  await heldSongLoaded(true);
  await tapSong("Two");
  assert.deepEqual(fake.to(PLAY).map((call) => call.body), [null]);
  assert.equal(fake.to(SHUFFLE).length, 0);
});
