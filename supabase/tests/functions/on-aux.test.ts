// "I'm on aux", Done, and LINE 6: a drive ends on Done, or after an hour of no taps and no music.
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { startFake, type Fake } from "./fake.ts";
import { musicWorld, PHONE, track } from "./music.ts";
import { admin, invoke, makeWorld, rpc, type Person, type World } from "./helpers.ts";

const PLAY = "PUT /spotify/me/player/play";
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
  music.mine = { road1: { name: "Road", tracks: [track("Essence", "Wizkid"), track("Peru", "Fireboy DML")] } };
  const reply = await invoke("import", world.tomi, { mix_id: world.carMix, spotify_playlist_ids: ["road1"] });
  assert.equal(reply.status, 200, reply.text);
  fake.calls.length = 0;
});

const onAux = (who: Person = world.tomi, mix = world.carMix) => invoke("on-aux", who, { mix_id: mix });
const tick = () => invoke("tick", null, {}, { "x-tick-secret": "local-test-tick-secret" });
const active = () => admin.select("sessions", "ended_at=is.null");
const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
const lastActivity = (m: number) => admin.update("sessions", "ended_at=is.null", { last_activity_at: minutesAgo(m) });

test("on aux: Car Mix plays on Tomi's phone and the device is named", async () => {
  const reply = await onAux();
  assert.equal(reply.status, 200, reply.text);
  assert.equal(reply.body.device_name, "Tomi's iPhone");
  assert.equal(reply.body.already, false);
  const play = fake.to(PLAY)[0];
  assert.equal(play.query.get("device_id"), "phone1");
  assert.equal(play.body.context_uri, "spotify:playlist:made1");
  const [session] = await active();
  assert.equal(session.device_name, "Tomi's iPhone");
  assert.equal(session.started_by, world.tomi.id);
});

test("a phone that is open but not playing yet is used", async () => {
  music.devices = [{ ...PHONE, is_active: false }];
  assert.equal((await onAux()).status, 200);
});

test("an idle iPhone that will not start is handed the player, then plays", async () => {
  let asleep = true;
  fake.on(PLAY, () => {
    if (!asleep) return undefined;
    asleep = false;
    return { status: 404, body: { error: { reason: "NO_ACTIVE_DEVICE" } } };
  });
  const reply = await onAux();
  assert.equal(reply.status, 200, reply.text);
  assert.deepEqual(fake.to("PUT /spotify/me/player")[0].body.device_ids, ["phone1"]);
  assert.equal(fake.to(PLAY).length, 2);
  assert.equal((await active()).length, 1);
});

for (const [name, devices] of [
  ["nothing listed", []],
  ["only an idle computer", [{ ...PHONE, id: "pc", type: "Computer", is_active: false }]],
  ["a device that takes no commands", [{ ...PHONE, is_restricted: true }]],
] as const) {
  test(`no device (${name}): a clear message and no drive`, async () => {
    music.devices = [...devices];
    const reply = await onAux();
    assert.equal(reply.status, 409, reply.text);
    assert.equal(reply.body.error.code, "no_device");
    assert.match(reply.body.error.message, /Open Spotify/);
    assert.equal((await active()).length, 0);
    assert.equal(fake.to(PLAY).length, 0);
  });
}

test("the phone disappearing as we press play leaves no drive behind", async () => {
  fake.on(PLAY, { status: 404, body: { error: { reason: "NO_ACTIVE_DEVICE" } } });
  const reply = await onAux();
  assert.equal(reply.body.error?.code, "no_device", reply.text);
  assert.equal((await active()).length, 0);
});

test("Spotify failing on play leaves no drive behind", async () => {
  fake.on(PLAY, { status: 503 });
  assert.equal((await onAux()).status, 503);
  assert.equal((await active()).length, 0);
});

test("tapping twice gives one drive and does not restart the music", async () => {
  const first = await onAux();
  const second = await onAux();
  assert.equal(second.body.already, true, second.text);
  assert.equal(second.body.session_id, first.body.session_id);
  assert.equal(fake.to(PLAY).length, 1);
});

test("two taps at the same moment give one drive and one start", async () => {
  const replies = await Promise.all([onAux(), onAux()]);
  assert.deepEqual(replies.map((r) => r.status), [200, 200], replies.map((r) => r.text).join());
  assert.equal((await active()).length, 1);
  assert.equal(fake.to(PLAY).length, 1);
});

test("one speaker: starting another Mix ends the first drive", async () => {
  await onAux();
  const chill = await admin.insert("mixes", { name: "Chill" });
  await admin.insert("mix_members", { mix_id: chill.id, user_id: world.tomi.id });
  await admin.insert("mix_songs", { mix_id: chill.id, title: "T", artist: "A", source: "search", spotify_track_id: "abc", match_status: "matched" });
  assert.equal((await onAux(world.tomi, chill.id)).status, 200);
  assert.deepEqual((await active()).map((s) => s.mix_id), [chill.id]);
});

test("a Mix with nothing to play says so", async () => {
  await admin.remove("mix_songs", `mix_id=eq.${world.carMix}`);
  const reply = await onAux();
  assert.equal(reply.body.error?.code, "empty_mix", reply.text);
  assert.equal((await active()).length, 0);
});

test("a dead Spotify login: reconnect message and no drive", async () => {
  await admin.update("spotify_login", "id=is.true", { needs_reconnect: true });
  const reply = await onAux();
  assert.equal(reply.body.error?.code, "reconnect_spotify", reply.text);
  assert.equal((await active()).length, 0);
});

test("strangers cannot start or touch a drive", async () => {
  assert.equal((await onAux(world.stranger)).status, 403);
  assert.equal((await invoke("on-aux", null, { mix_id: world.carMix })).status, 401);
  assert.equal(fake.calls.length, 0);
  await onAux();
  assert.ok((await rpc("end_session", world.stranger, { p_mix: world.carMix })).status >= 400);
  assert.equal((await active()).length, 1);
});

test("LINE 6: Done ends the drive, from either phone", async () => {
  await onAux();
  const done = await rpc("end_session", world.her, { p_mix: world.carMix });
  assert.equal(done.status, 204, done.text);
  assert.equal((await active()).length, 0);
});

test("LINE 6: an hour with no taps and no music ends the drive", async () => {
  await onAux();
  music.player!.is_playing = false;
  await lastActivity(59);
  await tick();
  assert.equal((await active()).length, 1, "59 minutes is not an hour");
  await lastActivity(61);
  assert.equal((await tick()).status, 200);
  assert.equal((await active()).length, 0);
});

test("LINE 6: music keeps a drive alive with no taps", async () => {
  await onAux();
  await lastActivity(120);
  await tick();
  assert.equal((await active()).length, 1);
});

test("LINE 6: an old drive ends even with no timer running", async () => {
  await onAux();
  await lastActivity(61);
  const seen = await rpc("active_session", world.her, { p_mix: world.carMix });
  assert.equal(seen.body, null, seen.text);
  assert.equal((await active()).length, 0);
});

test("LINE 6: a dead login does not keep a drive open forever", async () => {
  await onAux();
  await admin.update("spotify_login", "id=is.true", { needs_reconnect: true });
  await lastActivity(61);
  await tick();
  assert.equal((await active()).length, 0);
});

test("the device that is playing now is reported to both phones", async () => {
  await onAux();
  music.player!.device = { ...PHONE, id: "car", name: "Her car" };
  await tick();
  const seen = await rpc("active_session", world.her, { p_mix: world.carMix });
  assert.equal(seen.body.device_name, "Her car", seen.text);
  assert.equal(seen.body.is_playing, true);
});

test("the timer's door is shut without its password", async () => {
  await onAux();
  fake.calls.length = 0;
  assert.equal((await invoke("tick", null)).status, 401);
  assert.equal((await invoke("tick", null, {}, { "x-tick-secret": "guess" })).status, 401);
  assert.equal((await invoke("tick", world.stranger)).status, 403);
  assert.equal(fake.calls.length, 0);
});

test("an import in progress does not stop the music", async () => {
  await admin.update("mixes", `id=eq.${world.carMix}`, { import_started_at: new Date().toISOString() });
  await admin.insert("mix_songs", { mix_id: world.carMix, title: "New", artist: "A", source: "search", spotify_track_id: "abc", match_status: "matched" });
  const reply = await onAux();
  assert.equal(reply.status, 200, reply.text);
  assert.equal(fake.to(PLAY).length, 1);
});

const later = () => admin.update("sessions", "ended_at=is.null", { started_at: minutesAgo(5) });

test("tapping again after Spotify closed starts the music again", async () => {
  await onAux();
  await later();
  music.player = null;
  const again = await onAux();
  assert.equal(again.body.already, true, again.text);
  assert.equal(fake.to(PLAY).length, 2);
  assert.equal(fake.to(PLAY)[1].body.context_uri, "spotify:playlist:made1");
});

test("tapping again while paused resumes instead of starting over", async () => {
  await onAux();
  await later();
  music.player!.is_playing = false;
  await onAux();
  assert.equal(fake.to(PLAY).length, 2);
  assert.equal(fake.to(PLAY)[1].body, null);
});

const computer = { ...PHONE, id: "pc", name: "PC", type: "Computer" };
for (const [name, devices, chosen] of [
  ["a playing computer and an idle phone", [computer, { ...PHONE, is_active: false }], "phone1"],
  ["a playing speaker and an idle phone", [{ ...PHONE, is_active: false }, { ...PHONE, id: "amp", type: "Speaker" }], "amp"],
  ["only a playing computer", [computer], "pc"],
] as const) {
  test(`device choice: ${name}`, async () => {
    music.devices = [...devices];
    const reply = await onAux();
    assert.equal(reply.status, 200, reply.text);
    assert.equal(fake.to(PLAY)[0].query.get("device_id"), chosen);
  });
}

const SHUFFLE = "PUT /spotify/me/player/shuffle";
test("a drive starts in order even if Spotify was left on shuffle", async () => {
  music.shuffle = true;
  assert.equal((await onAux()).status, 200);
  assert.equal(music.shuffle, false);
});

test("asked to shuffle, the drive starts shuffled", async () => {
  assert.equal((await invoke("on-aux", world.tomi, { mix_id: world.carMix, shuffle: true })).status, 200);
  assert.equal(music.shuffle, true);
  assert.equal((await active())[0].shuffle, true);
  assert.ok(fake.to(PLAY)[0].body.offset.uri, "from a song picked at random");
});

for (const on of [true, false]) {
  test(`tapping again after Spotify closed keeps shuffle ${on ? "on, from a song picked at random" : "off, from the top"}, whatever Spotify was left on`, async () => {
    await invoke("on-aux", world.tomi, { mix_id: world.carMix, shuffle: on });
    await later();
    music.player = null;
    music.shuffle = !on;
    assert.equal((await onAux()).status, 200);
    const again = fake.to(PLAY)[1].body;
    assert.equal(again.context_uri, "spotify:playlist:made1");
    if (on) assert.ok(music.made.made1.includes(again.offset?.uri), "from a song of the Mix");
    else assert.equal(again.offset, undefined);
    assert.equal(music.shuffle, on);
    assert.equal((await active())[0].shuffle, on);
  });
}

for (const playing of [true, false]) {
  test(`tapping again while shuffled and ${playing ? "playing changes nothing" : "paused only resumes"}`, async () => {
    await invoke("on-aux", world.tomi, { mix_id: world.carMix, shuffle: true });
    await later();
    music.player!.is_playing = playing;
    fake.calls.length = 0;
    assert.equal((await onAux()).status, 200);
    assert.deepEqual(fake.to(PLAY).map((call) => call.body), playing ? [] : [null]);
    assert.equal(fake.to(SHUFFLE).length, 0);
  });
}

test("Spotify refusing shuffle does not stop the music starting again", async () => {
  await invoke("on-aux", world.tomi, { mix_id: world.carMix, shuffle: true });
  await later();
  music.player = null;
  fake.calls.length = 0;
  fake.on(SHUFFLE, { status: 500 });
  const again = await onAux();
  assert.equal(again.status, 200, again.text);
  assert.ok(fake.to(SHUFFLE).length, "shuffle was asked for");
  assert.equal(music.player!.is_playing, true);
  assert.equal((await active())[0].shuffle, true);
});

test("Spotify refusing shuffle does not stop the music", async () => {
  fake.on(SHUFFLE, { status: 500 });
  assert.equal((await onAux()).status, 200);
  assert.equal((await active()).length, 1);
});

const chill = async () => {
  const mix = await admin.insert("mixes", { name: "Chill" });
  await admin.insert("mix_members", { mix_id: mix.id, user_id: world.tomi.id });
  await admin.insert("mix_members", { mix_id: mix.id, user_id: world.her.id });
  await admin.insert("mix_songs", { mix_id: mix.id, title: "T", artist: "A", source: "search", spotify_track_id: "abc", match_status: "matched" });
  return mix;
};

test("starting just after the other one does not replace their session, whatever the Mix", async () => {
  await onAux(world.her);
  const other = await chill();
  for (const mix of [world.carMix, other.id]) {
    const reply = await onAux(world.tomi, mix);
    assert.equal(reply.body.error?.code, "taken", reply.text);
  }
  assert.deepEqual((await active()).map((s) => [s.host_id, s.mix_id]), [[world.her.id, world.carMix]]);
});

// she taps Start while his start is still waiting for Spotify
for (const where of ["the same Mix", "another Mix"]) {
  test(`her start during his slow start wins, on ${where}`, async () => {
    const hers = where === "the same Mix" ? world.carMix : (await chill()).id;
    let done = false;
    fake.on("GET /spotify/me/player/devices", () => {
      if (done) return undefined;
      done = true;
      return onAux(world.her, hers).then(() => undefined) as never;
    });
    const reply = await onAux();
    assert.equal(reply.body.error?.code, "taken", reply.text);
    assert.deepEqual((await active()).map((s) => [s.host_id, s.mix_id]), [[world.her.id, hers]]);
    assert.equal(fake.to(PLAY).length, 0);
  });
}

test("End sent with the Mix the session has left still ends it", async () => {
  await onAux();
  const other = await chill();
  const reply = await invoke("player", world.her, { mix_id: other.id, action: "end" });
  assert.equal(reply.status, 200, reply.text);
  assert.equal((await active()).length, 0);
});

test("End for a session that is already over leaves the newer one on", async () => {
  await onAux();
  const [old] = await active();
  await invoke("player", world.tomi, { mix_id: world.carMix, action: "end" });
  await onAux(world.her);
  const reply = await invoke("player", world.tomi, { mix_id: world.carMix, action: "end", session_id: old.id });
  assert.equal(reply.status, 200, reply.text);
  assert.deepEqual((await active()).map((s) => s.host_id), [world.her.id]);
});

test("take over reaches the session even when it has moved to another Mix", async () => {
  await onAux(world.her);
  const [before] = await active();
  const other = await chill();
  const reply = await invoke("on-aux", world.tomi, { mix_id: other.id, take_over: true });
  assert.equal(reply.status, 200, reply.text);
  assert.deepEqual((await active()).map((s) => [s.id, s.host_id]), [[before.id, world.tomi.id]]);
});

test("take over of a session that has ended starts nothing", async () => {
  const reply = await invoke("on-aux", world.tomi, { mix_id: world.carMix, take_over: true });
  assert.equal(reply.body.error?.code, "drive_ended", reply.text);
  assert.equal((await active()).length, 0);
});

test("a control sent with the Mix the session has left still works", async () => {
  await onAux();
  const other = await chill();
  const reply = await invoke("player", world.her, { mix_id: other.id, action: "pause" });
  assert.equal(reply.status, 200, reply.text);
  assert.equal(music.player!.is_playing, false);
});

test("only sosu's own songs keep a session alive: his other listening does not", async () => {
  await onAux();
  const other = track("Podcast", "Someone");
  music.player!.item = { id: other.id, uri: other.uri, type: "track" };
  await lastActivity(59);
  await tick();
  await lastActivity(61);
  await tick();
  assert.equal((await active()).length, 0);
  assert.equal(music.player!.is_playing, true, "and nobody's music is paused");
});

test("if his Spotify will not start when he takes over, he is told to tap a song, and tapping one works", async () => {
  await onAux(world.her);
  fake.on(PLAY, { status: 403 });
  const reply = await invoke("on-aux", world.tomi, { mix_id: world.carMix, take_over: true });
  assert.notEqual(reply.status, 200, reply.text);
  assert.match(reply.body.error.message, /Tap a song to start it here/);
  fake.reset();
  const [song] = await admin.select("mix_songs", "order=position&limit=1");
  const tap = await invoke("player", world.tomi, { mix_id: world.carMix, action: "play", song_id: song.id });
  assert.equal(tap.status, 200, tap.text);
  assert.equal(music.player!.item.id, song.spotify_track_id);
});

test("Next while his Spotify is paused plays the next song", async () => {
  await onAux();
  music.player!.is_playing = false;
  const before = music.player!.item.id;
  const reply = await invoke("player", world.tomi, { mix_id: world.carMix, action: "next" });
  assert.equal(reply.status, 200, reply.text);
  assert.notEqual(music.player!.item.id, before);
  assert.equal(music.player!.is_playing, true);
});
