// Resync: a source that changed, brought up to date. Wrong removals come first.
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { startFake, type Fake } from "./fake.ts";
import { APPLE_LINK, appleSong, musicWorld, track, type Track } from "./music.ts";
import { admin, api, invoke, makeWorld, rpc, type Person, type World } from "./helpers.ts";

let world: World;
let fake: Fake;
let music: ReturnType<typeof musicWorld>;
const essence = track("Essence", "Wizkid");
const peru = track("Peru", "Fireboy DML");
const halo = track("Halo", "Beyoncé");
const rush = track("Rush", "Ayra Starr");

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
  music.mine = { road1: { name: "Road", tracks: [essence, peru] } };
  music.apple = [appleSong("Halo", "Beyoncé"), appleSong("Rush", "Ayra Starr")];
  music.catalog = [essence, peru, halo, rush];
});

let runs = 0;
const newRun = () => `00000000-0000-4000-8000-${String(++runs).padStart(12, "0")}`;
const call = (who: Person, extra: object) => invoke("import", who, { mix_id: world.carMix, run_id: newRun(), ...extra });
const good = async (reply: ReturnType<typeof call>) => {
  const got = await reply;
  assert.equal(got.status, 200, got.text);
  return got.body;
};
const bring = (only?: Track[], id = "road1") =>
  good(call(world.tomi, { spotify_playlist_ids: [id], name: "Road", ...(only ? { only: only.map((t) => t.id) } : {}) }));
const bringLink = () => good(call(world.her, { apple_link: APPLE_LINK, name: "Hers" }));
const resync = (source = "road1", mode = "all", who = world.tomi, extra: object = {}) =>
  call(who, { resync: { source, mode }, ...extra });
const resyncLink = (mode = "all") => resync(APPLE_LINK, mode, world.her);

const her = (...titles: string[]) => titles.map((title) => ({ title, artist: "Beyoncé", duration_ms: 200_000 }));
const bringLibrary = (titles: string[], picked = false) =>
  good(call(world.her, { apple_playlist: { id: "77", picked, songs: her(...titles) }, name: "Gym" }));
const resyncLibrary = (titles: string[], mode = "all", more: object = {}) =>
  resync("library:77", mode, world.her, { apple_playlist: { id: "77", songs: her(...titles), ...more } });

const songs = () => admin.select("mix_songs", "order=title.asc");
const there = async () => (await songs()).filter((s) => !s.removed_at && s.match_status !== "duplicate").map((s) => s.title);
const copy = () => Object.values(music.made).flat().sort();
const uris = (...tracks: Track[]) => tracks.map((t) => t.uri).sort();
const takeOut = async (title: string) => {
  const ids = (await songs()).filter((s) => s.title === title && s.match_status !== "duplicate").map((s) => s.id);
  assert.equal((await invoke("remove-song", world.her, { song_ids: ids })).status, 200);
};

test("a song the source dropped leaves the Mix and the Spotify copy, and nothing else does", async () => {
  await bring();
  music.mine.road1.tracks = [essence];
  const reply = await good(resync());
  assert.deepEqual([reply.added, reply.removed, reply.remaining], [0, 1, 0]);
  assert.deepEqual(await there(), ["Essence"]);
  assert.deepEqual(copy(), uris(essence));
});

test("another source that still holds it keeps it", async () => {
  music.mine.road1.tracks = [essence, peru, halo];
  await bringLink(); // Halo and Rush, hers
  await bring();
  music.mine.road1.tracks = [essence];
  const reply = await good(resync());
  assert.equal(reply.removed, 1, "only Peru, which nobody else has");
  assert.deepEqual(await there(), ["Essence", "Halo", "Rush"]);
});

test("her copy of his song keeps it, and it goes once neither has it", async () => {
  music.mine.road1.tracks = [essence, peru, halo];
  await bring();
  await bringLink(); // her Halo turns out to be his
  music.apple = [appleSong("Rush", "Ayra Starr")];
  music.mine.road1.tracks = [essence, halo];
  assert.equal((await good(resync())).removed, 1, "Peru");
  assert.equal((await good(resyncLink())).removed, 0, "he still has Halo");
  music.mine.road1.tracks = [essence];
  assert.equal((await good(resync())).removed, 1, "Halo");
  assert.deepEqual(await there(), ["Essence", "Rush"]);
});

test("a song of hers that is his leaves when only hers ever had it left", async () => {
  music.mine.road1.tracks = [essence, halo];
  await bring();
  await bringLink();
  music.mine.road1.tracks = [essence];
  assert.equal((await good(resync())).removed, 0, "she still has Halo");
  music.apple = [appleSong("Rush", "Ayra Starr")];
  assert.equal((await good(resyncLink())).removed, 1);
  assert.deepEqual(await there(), ["Essence", "Rush"]);
});

test("a song added by hand stays, and a ticked one does not count as by hand", async () => {
  await bring([essence, peru]);
  assert.equal((await invoke("add-song", world.her, { mix_id: world.carMix, to: "mix", track: { spotify_track_id: essence.id, title: "Essence", artist: "Wizkid", duration_ms: 200_000, isrc: essence.external_ids.isrc } })).status, 200);
  music.mine.road1.tracks = [halo];
  const reply = await good(resync("road1", "picks"));
  assert.equal(reply.removed, 1, "Peru");
  assert.deepEqual(await there(), ["Essence"]);
});

for (const [what, breakIt, code] of [
  ["a playlist Spotify will not open", () => delete music.mine.road1, "playlist_closed"],
  ["a playlist with no songs", () => (music.mine.road1.tracks = []), "no_songs"],
] as const) {
  test(`${what} removes nothing`, async () => {
    music.mine.road1.tracks = [essence, peru, halo];
    await bring();
    music.mine.road1.tracks = [essence, peru];
    assert.equal((await good(resync())).removed, 1, "a normal resync removes");
    breakIt();
    const reply = await resync();
    assert.equal(reply.body.error?.code, code, reply.text);
    assert.deepEqual(await there(), ["Essence", "Peru"]);
  });
}

test("her page not opening, or empty, removes nothing", async () => {
  music.apple.push(appleSong("Gone", "Nobody"));
  await bringLink();
  music.apple.pop();
  assert.equal((await good(resyncLink())).removed, 1, "a normal resync removes");
  music.apple = [];
  assert.equal((await resyncLink()).body.error?.code, "no_songs");
  fake.on("GET /apple/ca/playlist/hers/pl.u-abc123", { status: 500 });
  assert.equal((await resyncLink()).body.error?.code, "apple_unreachable");
  assert.deepEqual(await there(), ["Halo", "Rush"]);
});

test("an empty library list is refused", async () => {
  await bringLibrary(["Halo", "Lost"]);
  assert.equal((await good(resyncLibrary(["Halo"]))).removed, 1, "a normal resync removes");
  assert.equal((await resyncLibrary([])).status, 400);
  assert.deepEqual(await there(), ["Halo"]);
});

const page = (items: unknown[], extra: object) => () => ({ body: { items, ...extra } });
for (const [what, answer] of [
  ["says there is more and gives none", (call: { query: URLSearchParams }) =>
    ({ body: call.query.get("offset") === "0" ? { items: [{ item: essence }], next: "more", total: 2 } : { items: [], next: "more", total: 2 } })],
  ["stops short of its own total", page([{ item: essence }], { next: null, total: 2 })],
  ["has a song it will not show", page([{ item: essence }, { item: null }], { next: null, total: 2 })],
] as const) {
  test(`a Spotify playlist that ${what} removes nothing, and loses no memory of the drop`, async () => {
    music.mine.road1.tracks = [essence, peru, halo];
    await bring();
    music.mine.road1.tracks = [essence, peru];
    assert.equal((await good(resync())).removed, 1, "a normal resync removes");
    fake.on("GET /spotify/playlists/road1/items", answer);
    assert.equal((await good(resync())).removed, 0);
    assert.deepEqual(await there(), ["Essence", "Peru"]);
    fake.reset();
    music.mine.road1.tracks = [essence];
    assert.equal((await good(resync())).removed, 1, "removed once the whole list can be read");
  });
}

test("her page claiming more songs than it shows removes nothing", async () => {
  music.apple.push(appleSong("Gone", "Nobody"));
  await bringLink();
  music.apple.pop();
  assert.equal((await good(resyncLink())).removed, 1, "a normal resync removes");
  const data = { data: [{ data: { sections: [{ items: [{ title: "Halo", artistName: "Beyoncé", duration: 200_000 }] }] } }] };
  fake.on("GET /apple/ca/playlist/hers/pl.u-abc123", {
    text: `<meta property="music:song_count" content="2"><script id="serialized-server-data">${JSON.stringify(data)}</script>`,
  });
  assert.equal((await good(resyncLink())).removed, 0);
  assert.deepEqual(await there(), ["Halo", "Rush"]);
});

test("her phone saying the playlist is longer than what it sent removes nothing", async () => {
  await bringLibrary(["Halo", "Lost", "Gone"]);
  assert.equal((await good(resyncLibrary(["Halo", "Lost"]))).removed, 1, "a normal resync removes");
  assert.equal((await good(resyncLibrary(["Halo"], "all", { total: 2 }))).removed, 0);
  assert.deepEqual(await there(), ["Halo", "Lost"]);
});

test("a source imported before song lists were kept removes nothing until it has been resynced once", async () => {
  music.mine.road1.tracks = [essence, peru, halo];
  await bring();
  await admin.update("imports", "source=eq.road1", { songs: null });
  music.mine.road1.tracks = [essence, peru];
  assert.equal((await good(resync())).removed, 0);
  assert.deepEqual(await there(), ["Essence", "Halo", "Peru"]);
  music.mine.road1.tracks = [essence];
  assert.equal((await good(resync())).removed, 1, "from then on the list is known");
});

test("while another source's songs are unknown, nothing is removed", async () => {
  music.mine.road1.tracks = [essence, peru, halo];
  await bring();
  await bringLink();
  music.mine.road1.tracks = [essence, halo];
  assert.equal((await good(resync())).removed, 1, "a normal resync removes");
  await admin.update("imports", `source=eq.${encodeURIComponent(APPLE_LINK)}`, { songs: null });
  music.mine.road1.tracks = [halo];
  assert.equal((await good(resync())).removed, 0);
  assert.deepEqual(await there(), ["Essence", "Halo", "Rush"]);
  await good(resyncLink());
  assert.equal((await good(resync())).removed, 1, "her list is known again");
});

test("a song from an import that was never written down stays", async () => {
  await good(invoke("import", world.tomi, { mix_id: world.carMix, spotify_playlist_ids: ["road1"], only: [essence.id] }));
  await bring([essence, peru]);
  music.mine.road1.tracks = [halo];
  assert.equal((await good(resync("road1", "picks"))).removed, 1, "Peru");
  assert.deepEqual(await there(), ["Essence"]);
});

test("a whole import again does not forget what was dropped", async () => {
  await bring();
  music.mine.road1.tracks = [essence];
  await bring();
  assert.equal((await good(resync())).removed, 1);
});

test("a song someone removed never comes back by resync, only by ticking", async () => {
  await bring();
  await bringLink();
  await takeOut("Peru");
  await takeOut("Rush");
  assert.equal((await good(resync())).added, 0);
  assert.equal((await good(resyncLink())).added, 0);
  assert.deepEqual(await there(), ["Essence", "Halo"]);
  await bring([peru]);
  assert.deepEqual(await there(), ["Essence", "Halo", "Peru"]);
});

test("removing a song resync had already removed still counts as removing it", async () => {
  await bring();
  const [id] = (await songs()).filter((s) => s.title === "Peru").map((s) => s.id);
  music.mine.road1.tracks = [essence];
  await good(resync());
  assert.equal((await invoke("remove-song", world.her, { song_ids: [id] })).status, 200);
  music.mine.road1.tracks = [essence, peru];
  assert.equal((await good(resync())).added, 0);
  assert.deepEqual(await there(), ["Essence"]);
});

for (const mode of ["all", "picks"]) {
  test(`a song resync removed comes back when the source has it again (${mode})`, async () => {
    await bring(mode === "picks" ? [essence, peru] : undefined);
    music.mine.road1.tracks = [essence];
    assert.equal((await good(resync("road1", mode))).removed, 1);
    music.mine.road1.tracks = [essence, peru];
    assert.equal((await good(resync("road1", mode))).added, 1);
    assert.deepEqual(await there(), ["Essence", "Peru"]);
    assert.deepEqual(copy(), uris(essence, peru));
  });
}

test("hers comes back too, by resync and by importing again", async () => {
  await bringLink();
  music.apple = [appleSong("Halo", "Beyoncé")];
  await good(resyncLink());
  music.apple.push(appleSong("Rush", "Ayra Starr"));
  assert.equal((await good(resyncLink())).added, 1);
  music.apple.pop();
  await good(resyncLink());
  music.apple.push(appleSong("Rush", "Ayra Starr"));
  assert.equal((await bringLink()).added, 1);
  assert.deepEqual(await there(), ["Halo", "Rush"]);
});

test("her renaming a song does not lose it, even when Spotify has nothing under the new name", async () => {
  await bringLink();
  music.apple = [appleSong("Halo", "Beyoncé"), appleSong("Rush (feat. Tems)", "Ayra Starr", 300_000)];
  assert.equal((await good(resyncLink())).removed, 0);
  assert.deepEqual(copy(), uris(halo, rush));
});

test("only the person who imported a source may resync it", async () => {
  await bring();
  await bringLibrary(["Halo", "Lost"]);
  music.mine.road1.tracks = [essence];
  assert.equal((await resync("road1", "all", world.her)).status, 403);
  assert.equal((await resync("library:77", "all", world.tomi, { apple_playlist: { id: "77", songs: her("Halo") } })).status, 403);
  assert.equal((await resync("never")).status, 404);
  assert.equal((await resync("road1", "all", world.stranger)).status, 403);
  assert.deepEqual(await there(), ["Essence", "Halo", "Lost", "Peru"]);
  assert.equal((await good(resync())).removed, 1, "he can");
});

test("a resync that is not clearly asked for touches nothing", async () => {
  await bringLibrary(["Halo", "Lost"]);
  await bring();
  for (const extra of [
    { resync: { source: "library:77", mode: "all" } }, // no list
    { resync: { source: "library:77", mode: "all" }, apple_playlist: { id: "88", songs: her("Other") } }, // another playlist's
    { resync: { source: "library:77", mode: "some" }, apple_playlist: { id: "77", songs: her("Halo") } },
    { resync: { source: "library:77", mode: "all" }, apple_playlist: { id: "77", songs: her("Halo") }, apple_link: APPLE_LINK },
    { resync: { source: "library:77", mode: "all" }, apple_playlist: { id: "77", songs: her("Halo") }, run_id: undefined },
    { resync: { source: "library:77", mode: "picks" }, apple_playlist: { id: "77", songs: her("Halo") } }, // whole: no picks
    { resync: null },
  ]) {
    const reply = await call(world.her, extra);
    assert.equal(reply.status, 400, `${JSON.stringify(extra)}: ${reply.text}`);
  }
  assert.deepEqual(await there(), ["Essence", "Halo", "Lost", "Peru"]);
  assert.equal((await good(resyncLibrary(["Halo"]))).removed, 1, "asked properly, it removes");
});

test("picks keeps the ticked songs up to date and brings in nothing new", async () => {
  await bring([essence, peru]);
  music.mine.road1.tracks = [essence, halo, rush];
  const reply = await good(resync("road1", "picks"));
  assert.deepEqual([reply.added, reply.removed], [0, 1]);
  assert.deepEqual(await there(), ["Essence"]);
});

test("all brings in everything, and the source counts as whole from then on", async () => {
  await bring([essence]);
  music.mine.road1.tracks = [essence, peru, halo];
  const reply = await good(resync());
  assert.deepEqual([reply.added, reply.removed], [2, 0]);
  assert.deepEqual(await there(), ["Essence", "Halo", "Peru"]);
  assert.equal((await resync("road1", "picks")).status, 400);
});

test("a lost reply repeated reports the same, and applies nothing twice", async () => {
  await bring();
  music.mine.road1.tracks = [essence, halo, rush];
  const run_id = newRun();
  const first = await good(resync("road1", "all", world.tomi, { run_id }));
  assert.deepEqual([first.added, first.removed], [2, 1]);
  delete music.mine.road1; // the repeat does not need to read it again
  const again = await good(resync("road1", "all", world.tomi, { run_id }));
  assert.deepEqual([again.added, again.removed, again.run_added], [2, 1, 2]);
  assert.equal((await songs()).length, 4);
});

test("a resync done in pieces keeps its totals", async () => {
  await bringLibrary(["Lost"]);
  const run_id = newRun();
  const body = { resync: { source: "library:77", mode: "all" }, apple_playlist: { id: "77", songs: her("Halo", "Other") }, run_id, limit: 1 };
  const first = await good(call(world.her, body));
  assert.deepEqual([first.added, first.removed, first.remaining], [2, 1, 1]);
  const second = await good(call(world.her, body));
  assert.deepEqual([second.added, second.removed, second.remaining], [2, 1, 0]);
});

test("a resync and an import do not overlap", async () => {
  await bring();
  music.mine.road1.tracks = [essence];
  await admin.update("mixes", `id=eq.${world.carMix}`, { import_started_at: new Date().toISOString() });
  const reply = await resync();
  assert.equal(reply.body.error?.code, "import_running", reply.text);
  assert.deepEqual(await there(), ["Essence", "Peru"]);
});

test("the app can list what is imported, and only members can", async () => {
  music.mine.road1.tracks = [essence, peru, halo];
  await bring([essence, peru]);
  await bringLink();
  const list = async (who: Person) => (await rpc("imported_sources", who, { p_mix: world.carMix })).body;
  const shape = (rows: any[]) => rows.map((r) => [r.source, r.name, r.person_id, r.picked, r.songs, r.total]);
  assert.deepEqual(shape(await list(world.her)), [["road1", "Road", world.tomi.id, true, 2, 3], [APPLE_LINK, "Hers", world.her.id, false, 2, 2]]);
  assert.deepEqual(await list(world.stranger), []);
  music.mine.road1.tracks = [essence, halo, rush, peru];
  await good(resync());
  assert.deepEqual(shape(await list(world.tomi))[0], ["road1", "Road", world.tomi.id, false, 4, 4]);
  const write = await api("POST", "/rest/v1/rpc/resync_songs", { token: world.tomi.token, body: {} });
  assert.ok(write.status >= 400, write.text);
});

test("picks of her library go by title and artist", async () => {
  await bringLibrary(["Halo", "Lost"], true);
  const first = await good(resyncLibrary(["Halo", "Other"], "picks"));
  assert.deepEqual([first.added, first.removed], [0, 1]);
  const second = await good(resyncLibrary(["Halo", "Lost", "Other"], "picks"));
  assert.deepEqual([second.added, second.removed], [1, 0]);
  assert.deepEqual(await there(), ["Halo", "Lost"]);
});

test("Spotify swapping in another copy of a song removes nothing", async () => {
  await bring([essence, peru]);
  const other = { ...essence, id: "anothercopyxxxxxxxxxxx", uri: "spotify:track:anothercopyxxxxxxxxxxx" };
  music.mine.road1.tracks = [other, peru];
  const reply = await good(resync("road1", "picks"));
  assert.deepEqual([reply.added, reply.removed], [0, 0]);
  assert.deepEqual(await there(), ["Essence", "Peru"]);
});

test("the biggest picked playlist resyncs in time", async () => {
  const titles = Array.from({ length: 2000 }, (_, i) => `Tune ${i}`);
  await good(call(world.her, { apple_playlist: { id: "77", picked: true, songs: her(...titles) }, limit: 1 }));
  const reply = await good(resyncLibrary([...titles.slice(1), "New"], "picks", {}));
  assert.deepEqual([reply.added, reply.removed], [0, 1]);
});

const asked = (more: object = {}) => call(world.tomi, { resync: { source: "road1", mode: "all", ask: true, ...more } });

test("asked first: a resync that would remove songs changes nothing until it is told to", async () => {
  await bring();
  music.mine.road1.tracks = [essence, halo];
  const question = await good(asked());
  assert.equal(question.confirm, 1);
  assert.deepEqual(await there(), ["Essence", "Peru"]); // nothing removed, and nothing added either
  assert.deepEqual(copy(), uris(essence, peru));
  const reply = await good(asked({ ok: true }));
  assert.deepEqual([reply.added, reply.removed], [1, 1]);
  assert.deepEqual(await there(), ["Essence", "Halo"]);
});

test("a resync with nothing to remove does not ask", async () => {
  await bring();
  music.mine.road1.tracks = [essence, peru, halo];
  const reply = await good(asked());
  assert.equal(reply.confirm, undefined);
  assert.equal(reply.added, 1);
});
