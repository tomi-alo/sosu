// Choosing songs from a pasted Apple Music link: only those come in, and nothing later pulls the rest.
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { startFake, type Fake } from "./fake.ts";
import { APPLE_LINK, appleSong, musicWorld, track } from "./music.ts";
import { admin, invoke, makeWorld, type Person, type World } from "./helpers.ts";

let world: World;
let fake: Fake;
let music: ReturnType<typeof musicWorld>;
const titles = ["Halo", "Rush", "Essence"];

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
  music.apple = titles.map((t) => appleSong(t, "Band", 200_400));
  music.catalog = titles.map((t) => track(t, "Band"));
});

let runs = 0;
const newRun = () => `00000000-0000-4000-9000-${String(++runs).padStart(12, "0")}`;
const call = (who: Person, extra: object) => invoke("import", who, { mix_id: world.carMix, run_id: newRun(), ...extra });
const good = async (reply: ReturnType<typeof call>) => {
  const got = await reply;
  assert.equal(got.status, 200, got.text);
  return got.body;
};
const ticks = (...wanted: string[]) => wanted.map((title) => ({ title, artist: "Band" }));
const pick = (wanted: string[], extra: object = {}) => call(world.her, { apple_link: APPLE_LINK, only: ticks(...wanted), ...extra });
const list = (who: Person, apple_link: unknown = APPLE_LINK) => invoke("import", who, { action: "songs", mix_id: world.carMix, apple_link });
const songs = () => admin.select("mix_songs", "order=title.asc");
const there = async () => (await songs()).filter((s) => !s.removed_at && s.match_status !== "duplicate").map((s) => s.title);
const lines = () => admin.select("imports", "order=created_at.asc");
const savedLink = async () => (await admin.select("mixes", `id=eq.${world.carMix}`))[0].apple_link;
// the page holds these, and says the playlist is this long
const page = (shown: string[], claimed: number) => {
  const items = shown.map((t) => appleSong(t, "Band"));
  fake.on("GET /apple/ca/playlist/hers/pl.u-abc123", {
    text: `<meta property="music:song_count" content="${claimed}"><script id="serialized-server-data">${JSON.stringify({ data: [{ data: { sections: [{ items }] } }] })}</script>`,
  });
};

test("either of them can list a link's songs, and listing imports nothing", async () => {
  for (const who of [world.her, world.tomi]) {
    const reply = await list(who);
    assert.equal(reply.status, 200, reply.text);
    assert.equal(reply.body.songs?.length, 3);
    assert.deepEqual(reply.body.songs[0], { id: "0", title: "Halo", artist: "Band", isrc: null, seconds: 200, image: null });
  }
  assert.equal((await songs()).length, 0);
  assert.equal((await lines()).length, 0);
  assert.equal((await list(world.her, "https://example.com/playlist/x")).status, 400);
});

test("only the ticked songs of a link come in, matched, and the history says they were picked", async () => {
  music.catalog = [track("Halo", "Band")];
  const reply = await good(pick(["Halo", "Rush"], { name: "Hers" }));
  assert.deepEqual(await there(), ["Halo", "Rush"]);
  assert.deepEqual(reply.unmatched, [{ title: "Rush", artist: "Band" }]);
  assert.equal(reply.run_added, 2);
  assert.equal((await songs()).every((s) => s.owner_id === world.her.id), true);
  const [line] = await lines();
  assert.deepEqual([line.kind, line.source, line.picked, line.total, line.read_all], ["link", APPLE_LINK, true, 3, true]);
  assert.deepEqual(line.songs, [{ title: "Halo", artist: "Band" }, { title: "Rush", artist: "Band" }]);
});

test("picking from a link saves no link, so a blank import cannot pull the whole playlist", async () => {
  await good(pick(["Halo"]));
  assert.equal(await savedLink(), null);
  assert.equal((await call(world.her, {})).status, 400);
  assert.deepEqual(await there(), ["Halo"]);
});

test("ticks forgive letter case, and a ticked removed song comes back while an unticked one stays out", async () => {
  await good(call(world.her, { apple_link: APPLE_LINK }));
  await admin.update("mix_songs", "removed_at=is.null", { removed_at: new Date().toISOString() });
  await good(call(world.her, { apple_link: APPLE_LINK, only: [{ title: "HALO", artist: "band" }] }));
  assert.deepEqual(await there(), ["Halo"]);
});

test("bad ticks on a link are refused, and never turn into the whole playlist", async () => {
  for (const only of [[], "all", ["Halo"], [{ title: "Halo" }], ticks("Not there")]) {
    const reply = await call(world.her, { apple_link: APPLE_LINK, only });
    assert.equal(reply.status, 400, `${JSON.stringify(only)}: ${reply.text}`);
  }
  assert.equal((await call(world.her, { apple_link: APPLE_LINK, spotify_playlist_ids: ["x"], only: ticks("Halo") })).status >= 400, true);
  assert.equal((await songs()).length, 0);
  assert.equal(await savedLink(), null);
});

test("undo takes the picked songs back out", async () => {
  await good(pick(["Halo"]));
  const [line] = await lines();
  assert.equal((await good(call(world.her, { undo: line.id }))).removed, 1);
  assert.deepEqual(await there(), []);
});

test("resyncing picks from a link adds nothing new, and a partial page removes nothing", async () => {
  await good(pick(["Halo", "Rush"]));
  const resync = () => good(call(world.her, { resync: { source: APPLE_LINK, mode: "picks" } }));
  page(["Halo"], 3);
  assert.equal((await resync()).removed, 0);
  assert.deepEqual(await there(), ["Halo", "Rush"]);
  page(["Halo", "Essence"], 2);
  const reply = await resync();
  assert.deepEqual([reply.added, reply.removed], [0, 1]);
  assert.deepEqual(await there(), ["Halo"]);
});

test("picks from a page that shows only part of the playlist do not hold back removals elsewhere", async () => {
  music.mine = { road1: { name: "Road", tracks: [track("Peru", "Fireboy DML"), track("Calm Down", "Rema")] } };
  music.catalog.push(...music.mine.road1.tracks);
  await good(call(world.tomi, { spotify_playlist_ids: ["road1"] }));
  page(["Halo"], 9);
  await good(pick(["Halo"]));
  music.mine.road1.tracks = [track("Peru", "Fireboy DML")];
  assert.equal((await good(call(world.tomi, { resync: { source: "road1", mode: "all" } }))).removed, 1);
});

test("a link's songs come with the playlist's name, when the page gives one", async () => {
  const data = { data: [{ data: { sections: [{ items: [appleSong("Halo", "Band")] }] } }] };
  fake.on("GET /apple/ca/playlist/hers/pl.u-abc123", {
    text: `<meta name="apple:title" content="Sunday &amp; Chill"><script id="serialized-server-data">${JSON.stringify(data)}</script>`,
  });
  assert.equal((await list(world.her)).body.name, "Sunday & Chill");
  page(["Halo"], 1);
  assert.equal((await list(world.her)).body.name, undefined);
});

// Apple's page stops at 300 and then says the playlist is 300 long
const full = () => ["Halo", ...Array.from({ length: 299 }, (_, i) => `Song ${i}`)];

test("a page with 300 songs may be cut off, so a resync removes nothing and the list says so", async () => {
  page(["Halo", "Rush"], 2);
  await good(call(world.her, { apple_link: APPLE_LINK }));
  assert.equal((await list(world.her)).body.cut, undefined);
  page(full(), 300);
  assert.equal((await list(world.her)).body.cut, true);
  const reply = await good(call(world.her, { resync: { source: APPLE_LINK, mode: "all" }, limit: 1 }));
  assert.equal(reply.removed, 0);
  assert.equal((await there()).includes("Rush"), true);
});
