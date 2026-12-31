// The shared "play next" queue, handed to Spotify one song at a time (Option A).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { after, before, beforeEach, test } from "node:test";
import { startFake, type Fake } from "./fake.ts";
import { musicWorld, track } from "./music.ts";
import { admin, invoke, makeWorld, rpc, type Person, type World } from "./helpers.ts";

const QUEUE = "POST /spotify/me/player/queue";
let world: World;
let fake: Fake;
let music: ReturnType<typeof musicWorld>;
let songs: Record<string, any>;

before(async () => {
  fake = await startFake();
  music = musicWorld(fake);
});
after(() => fake.close());

const tick = () => invoke("tick", null, {}, { "x-tick-secret": "local-test-tick-secret" });

beforeEach(async () => {
  fake.reset();
  music.reset();
  world = await makeWorld();
  await invoke("spotify-login", world.tomi, { action: "connect", code: "c", code_verifier: "v", redirect_uri: "sosu://callback" });
  music.mine = { road1: { name: "Road", tracks: ["One", "Two", "Three", "Four", "Five"].map((n) => track(n, "Band")) } };
  await invoke("import", world.tomi, { mix_id: world.carMix, spotify_playlist_ids: ["road1"] });
  songs = Object.fromEntries((await admin.select("mix_songs")).map((s) => [s.title, s]));
  const started = await invoke("on-aux", world.tomi, { mix_id: world.carMix });
  assert.equal(started.status, 200, started.text);
  await tick(); // Spotify is on "One"
  fake.calls.length = 0;
});

const add = (who: Person, title: string) => rpc("queue_add", who, { p_mix: world.carMix, p_song: songs[title].id });
const added = async (who: Person, title: string): Promise<string> => {
  const reply = await add(who, title);
  assert.equal(reply.status, 200, reply.text);
  return reply.body;
};
const items = () => admin.select("queue_items", "order=position.asc");
const order = async () => (await items()).filter((i) => i.status === "waiting").map((i) => i.title);
const sent = () => fake.to(QUEUE).map((c) => Object.values(songs).find((s) => c.query.get("uri")!.endsWith(s.spotify_track_id))!.title);
const startsNext = async (title?: string) => {
  music.nextSong(title ? `spotify:track:${songs[title].spotify_track_id}` : undefined);
  assert.equal((await tick()).status, 200);
};

test("either of us adds, and who queued it is kept apart from whose song it is", async () => {
  await added(world.her, "Two");
  await added(world.tomi, "Three");
  const rows = await items();
  assert.deepEqual(rows.map((r) => [r.title, r.queued_by, r.owner_id]),
    [["Two", world.her.id, world.tomi.id], ["Three", world.tomi.id, world.tomi.id]]);
});

test("nobody on aux: nothing to queue into", async () => {
  await rpc("end_session", world.tomi, { p_mix: world.carMix });
  const reply = await add(world.her, "Two");
  assert.ok(reply.status >= 400);
  assert.match(reply.body.message, /Nobody is on aux/);
});

test("a stranger can do nothing with the queue", async () => {
  const item = await added(world.tomi, "Two");
  for (const who of [world.stranger, null]) {
    assert.ok((await rpc("queue_add", who, { p_mix: world.carMix, p_song: songs.Three.id })).status >= 400);
    assert.ok((await rpc("queue_move", who, { p_item: item, p_place: 1 })).status >= 400);
    assert.ok((await rpc("queue_remove", who, { p_item: item })).status >= 400);
  }
  assert.deepEqual(await order(), ["Two"]);
});

test("a song from another Mix, or one Spotify does not have, is refused", async () => {
  const other = await admin.insert("mixes", { name: "Private" });
  const foreign = await admin.insert("mix_songs", { mix_id: other.id, title: "X", artist: "Y", source: "search", spotify_track_id: "zzz", match_status: "matched" });
  const lost = await admin.insert("mix_songs", { mix_id: world.carMix, title: "Lost", artist: "Y", source: "apple_playlist", match_status: "unmatched" });
  for (const song of [foreign, lost]) {
    assert.ok((await rpc("queue_add", world.her, { p_mix: world.carMix, p_song: song.id })).status >= 400);
  }
  assert.equal((await items()).length, 0);
});

test("Spotify is given one song at a time, the next when that one starts", async () => {
  await added(world.tomi, "Three");
  await added(world.her, "Four");
  await added(world.her, "Five");
  await tick();
  await tick();
  assert.deepEqual(sent(), ["Three"]);
  await startsNext(); // Three, from Spotify's queue
  assert.deepEqual(sent(), ["Three", "Four"]);
  await startsNext();
  assert.deepEqual(sent(), ["Three", "Four", "Five"]);
  await startsNext();
  assert.deepEqual((await items()).map((i) => i.status), ["played", "played", "played"]);
  assert.equal(sent().length, 3);
});

test("reorder and remove change what Spotify gets next", async () => {
  await added(world.tomi, "Two");
  await tick();
  await added(world.tomi, "Three");
  const four = await added(world.tomi, "Four");
  const five = await added(world.her, "Five");
  assert.equal((await rpc("queue_move", world.her, { p_item: five, p_place: 1 })).status, 204);
  assert.deepEqual(await order(), ["Five", "Three", "Four"]);
  assert.equal((await rpc("queue_remove", world.tomi, { p_item: four })).status, 204);
  assert.equal((await rpc("queue_move", world.tomi, { p_item: five, p_place: 99 })).status, 204);
  assert.deepEqual(await order(), ["Three", "Five"]);
  await startsNext();
  await startsNext();
  await startsNext();
  assert.deepEqual(sent(), ["Two", "Three", "Five"]);
});

test("a song already given to Spotify cannot be moved or removed", async () => {
  const two = await added(world.tomi, "Two");
  await tick();
  for (const reply of [
    await rpc("queue_remove", world.her, { p_item: two }),
    await rpc("queue_move", world.her, { p_item: two, p_place: 1 }),
  ]) {
    assert.ok(reply.status >= 400);
    assert.match(reply.body.message, /already/);
  }
  assert.equal((await items())[0].status, "sent");
});

test("adds at the same moment each get their own place", async () => {
  await Promise.all(["Two", "Three", "Four", "Five"].map((t) => added(world.her, t)));
  assert.deepEqual((await items()).map((i) => i.position), [1, 2, 3, 4]);
});

test("two looks at the same moment send one song, once", async () => {
  await added(world.tomi, "Two");
  await added(world.tomi, "Three");
  await Promise.all([tick(), tick(), tick()]);
  assert.deepEqual(sent(), ["Two"]);
  music.nextSong("spotify:track:somethingElse");
  await Promise.all([tick(), tick(), tick()]); // one new song, however many look
  assert.deepEqual(sent(), ["Two"]);
});

test("a song Spotify did not take stays in the queue and is tried again", async () => {
  await added(world.tomi, "Two");
  for (const status of [404, 429]) {
    fake.reset();
    fake.on(QUEUE, { status });
    await tick();
    assert.equal((await items())[0].status, "waiting", String(status));
  }
  fake.reset();
  await tick();
  assert.equal((await items())[0].status, "sent");
});

test("a lost reply never puts the same song in twice", async () => {
  await added(world.tomi, "Two");
  fake.on(QUEUE, (call) => {
    music.queue.push(call.query.get("uri")!); // Spotify did it, then the reply vanished
    return { status: 503 };
  });
  await tick();
  await tick();
  await tick();
  assert.equal(fake.to(QUEUE).length, 1);
  assert.equal(music.queue.length, 1);
});

test("a song Spotify keeps refusing is set aside, and the queue moves on", async () => {
  await added(world.tomi, "Two");
  await added(world.tomi, "Three");
  const two = songs.Two.spotify_track_id;
  fake.on(QUEUE, (call) => (call.query.get("uri")!.endsWith(two) ? { status: 400 } : undefined));
  for (let i = 0; i < 5; i++) await tick();
  assert.deepEqual((await items()).map((i) => [i.title, i.status]), [["Two", "refused"], ["Three", "sent"]]);
  assert.equal(sent().filter((t) => t === "Two").length, 3);
});

// 5: a look that was slow to arrive must not be read as news
test("an out-of-date look is ignored", async () => {
  await added(world.tomi, "Two");
  await added(world.tomi, "Three");
  await tick();
  const [drive] = await admin.select("sessions", "ended_at=is.null");
  const look = (track: string, at: number) => admin.rpc("observe_playback", {
    p_session: drive.id, p_playing: true, p_track: track, p_progress: 0, p_device_id: "phone1",
    p_device_name: "p", p_looked_at: new Date(at).toISOString(),
  });
  const now = Date.now();
  assert.equal((await look("newer", now + 2000)).status, 204);
  await look("older", now - 60_000);
  await look("newer", now + 3000);
  assert.equal((await items())[0].status, "sent", "Spotify still holds Two");
});

test("a queued song that was skipped before we saw it does not block the queue", async () => {
  await added(world.tomi, "Two");
  await added(world.tomi, "Three");
  await tick();
  music.queue = []; // skipped within seconds
  await startsNext("Four");
  assert.deepEqual(sent(), ["Two"], "one other song is not proof");
  await startsNext("Five");
  assert.deepEqual(sent(), ["Two", "Three"]);
});

test("pausing or restarting a song sends nothing new", async () => {
  await added(world.tomi, "Two");
  await added(world.tomi, "Three");
  music.player!.progress_ms = 90_000;
  await tick();
  music.player!.is_playing = false;
  await tick();
  music.player!.is_playing = true;
  music.player!.progress_ms = 0; // "previous": the same song from the top
  await tick();
  await tick();
  assert.deepEqual(sent(), ["Two"]);
});

test("touching the queue counts as a tap for the one-hour rule", async () => {
  const long = new Date(Date.now() - 59 * 60_000).toISOString();
  await admin.update("sessions", "ended_at=is.null", { last_activity_at: long });
  await added(world.her, "Two");
  const [drive] = await admin.select("sessions", "ended_at=is.null");
  assert.ok(Date.now() - Date.parse(drive.last_activity_at) < 60_000);
});

const sql = (query: string) =>
  execFileSync("docker", ["exec", "supabase_db_sosu", "psql", "-U", "postgres", "-qtc", query], { encoding: "utf8" });

test("the database timer looks every few seconds while a drive is on, and not otherwise", async () => {
  await added(world.tomi, "Two");
  const wait = () => new Promise((done) => setTimeout(done, 13_000));
  sql(`select vault.create_secret('http://supabase_kong_sosu:8000/functions/v1/tick', 'sosu_tick_url');
       select vault.create_secret('local-test-tick-secret', 'sosu_tick_secret');`);
  try {
    await wait();
    assert.deepEqual(sent(), ["Two"], "nobody called tick but the timer");
    await rpc("end_session", world.tomi, { p_mix: world.carMix });
    await new Promise((done) => setTimeout(done, 2000));
    fake.calls.length = 0;
    await wait();
    assert.equal(fake.calls.length, 0);
  } finally {
    sql("delete from vault.secrets where name in ('sosu_tick_url', 'sosu_tick_secret')");
  }
});

// Tomi's rule: never send it again; say so, and whoever wants it queues it again.
const lose = (title: string, arrives: boolean) =>
  fake.on(QUEUE, (call) => {
    if (!call.query.get("uri")!.endsWith(songs[title].spotify_track_id)) return undefined;
    if (arrives) music.queue.push(call.query.get("uri")!);
    return { status: 503 };
  });
const statuses = async () => (await items()).map((i) => [i.title, i.status]);

test("a song with no reply is marked, not repeated, and the queue moves on", async () => {
  await added(world.tomi, "Two");
  await added(world.tomi, "Three");
  lose("Two", false);
  await tick();
  await tick();
  assert.deepEqual(await statuses(), [["Two", "unconfirmed"], ["Three", "sent"]]);
  assert.equal(sent().filter((t) => t === "Two").length, 1);
});

test("an outage does not empty the queue one song at a time", async () => {
  for (const title of ["Two", "Three", "Four", "Five"]) await added(world.tomi, title);
  fake.on(QUEUE, { status: 503 });
  for (let i = 0; i < 5; i++) await tick();
  assert.equal(fake.to(QUEUE).length, 2, "two tries, then wait for a new song");
  assert.deepEqual((await statuses()).slice(2), [["Four", "waiting"], ["Five", "waiting"]]);
  await startsNext("Four");
  assert.equal(fake.to(QUEUE).length, 3);
});

test("an unconfirmed song can be taken off the list but not moved", async () => {
  const two = await added(world.tomi, "Two");
  lose("Two", false);
  await tick();
  assert.ok((await rpc("queue_move", world.her, { p_item: two, p_place: 1 })).status >= 400);
  assert.ok((await rpc("queue_remove", world.stranger, { p_item: two })).status >= 400);
  assert.equal((await rpc("queue_remove", world.her, { p_item: two })).status, 204);
  assert.deepEqual(await statuses(), [["Two", "removed"]]);
});

test("one that arrived after all is marked played, without counting against the next", async () => {
  await added(world.tomi, "Two");
  await added(world.tomi, "Three");
  lose("Two", true);
  await tick();
  await tick(); // Three is now with Spotify, behind Two
  await startsNext(); // Two plays after all
  await startsNext("Four"); // one other song is still not proof that Three was skipped
  assert.deepEqual(await statuses(), [["Two", "played"], ["Three", "sent"]]);
});

test("queued again after a lost reply, one start marks only one of them", async () => {
  await added(world.tomi, "Two");
  lose("Two", true);
  await tick();
  fake.reset();
  await added(world.tomi, "Two");
  await tick();
  await startsNext();
  assert.deepEqual((await items()).map((i) => i.status), ["unconfirmed", "played"]);
});

// Spotify can play another copy of a song under its own ID ("Life Is Real").
const playing = (name: string, artist: string, id = "swapped".padEnd(22, "x")) => {
  music.player!.item = { id, uri: `spotify:track:${id}`, type: "track", name, artists: [{ name: artist }], album: { images: [{ url: "https://img.test/a.jpg" }] } } as never;
  music.player!.progress_ms = 0;
};
const drive = async () => (await admin.select("sessions", "ended_at=is.null"))[0];

test("a swapped copy of a queued song counts as that song, and the next one is handed over", async () => {
  await added(world.tomi, "Three");
  await added(world.tomi, "Four");
  await tick();
  playing("three", "Band");
  await tick();
  assert.equal((await items()).find((i) => i.title === "Three").status, "played");
  assert.equal((await drive()).current_track_id, songs.Three.spotify_track_id);
  assert.deepEqual(sent(), ["Three", "Four"]);
});

test("a swapped copy of a Mix song keeps the Mix song's ID, and can still be dragged and gone back from", async () => {
  await startsNext("Two");
  playing("Two", "Band");
  await tick();
  assert.equal((await drive()).current_track_id, songs.Two.spotify_track_id);
  const seek = await invoke("player", world.tomi, { mix_id: world.carMix, action: "seek", track_id: songs.Two.spotify_track_id, position_ms: 30_000 });
  assert.equal(seek.status, 200, seek.text);
  assert.equal(music.player!.progress_ms, 30_000);
  music.player!.progress_ms = 0;
  await invoke("player", world.tomi, { mix_id: world.carMix, action: "previous" });
  assert.equal(music.player!.item.id, songs.One.spotify_track_id);
});

test("a song sosu does not have is shown by Spotify's title, artist and cover, until a known one is on", async () => {
  playing("BODYGUARD", "Beyoncé", "outside".padEnd(22, "x"));
  await tick();
  assert.deepEqual((await drive()).outside,
    { trackId: "outside".padEnd(22, "x"), title: "BODYGUARD", artist: "Beyoncé", image: "https://img.test/a.jpg" });
  await startsNext("Two");
  assert.equal((await drive()).outside, null);
});
