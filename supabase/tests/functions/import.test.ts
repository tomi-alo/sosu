// Her Apple Music link and Tomi's Spotify playlists into Car Mix.
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { startFake, type Fake } from "./fake.ts";
import { APPLE_LINK, appleSong, musicWorld, track } from "./music.ts";
import { admin, api, invoke, makeWorld, type Person, type World } from "./helpers.ts";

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
  const login = await invoke("spotify-login", world.tomi, { action: "connect", code: "c", code_verifier: "v", redirect_uri: "sosu://callback" });
  assert.equal(login.status, 200, login.text);

  music.apple = [appleSong("Halo", "Beyoncé"), appleSong("Crazy In Love (feat. JAY-Z)", "Beyoncé"), appleSong("Lost Song", "Nobody")];
  music.mine = { road1: { name: "Road", tracks: [track("Essence", "Wizkid"), track("Peru", "Fireboy DML")] } };
  music.catalog = [track("Halo", "Beyoncé"), track("Crazy In Love (feat. JAY-Z)", "Beyoncé"), ...music.mine.road1.tracks];
});

const run = (who: Person, extra: object = {}) => invoke("import", who, { mix_id: world.carMix, ...extra });
const both = { apple_link: APPLE_LINK, spotify_playlist_ids: ["road1"] };
const songs = () => admin.select("mix_songs", "order=title.asc");
const playlist = () => Object.values(music.made).flat().sort();
const searches = () => fake.to("GET /spotify/search");

test("both sources land in Car Mix, each song with its owner's heart", async () => {
  const reply = await run(world.tomi, both);
  assert.equal(reply.status, 200, reply.text);
  assert.equal(reply.body.added, 5);
  assert.equal(reply.body.remaining, 0);
  const hearts = Object.fromEntries((await songs()).map((s) => [s.title, s.owner_id]));
  assert.equal(hearts["Halo"], world.her.id);
  assert.equal(hearts["Essence"], world.tomi.id);
  assert.equal(Object.keys(music.made).length, 1);
  assert.deepEqual(playlist(), music.catalog.map((t) => t.uri).sort());
  assert.doesNotMatch(reply.text, /SECRET-/);
});

test("songs with no match are listed", async () => {
  const reply = await run(world.tomi, both);
  assert.deepEqual(reply.body.unmatched, [{ title: "Lost Song", artist: "Nobody" }]);
});

test("running it twice changes nothing", async () => {
  await run(world.tomi, both);
  const first = await songs();
  const again = await run(world.tomi, both);
  assert.equal(again.status, 200, again.text);
  assert.equal(again.body.added, 0);
  assert.deepEqual((await songs()).map((s) => s.id), first.map((s) => s.id));
  assert.equal(Object.keys(music.made).length, 1, "no second Car Mix in Spotify");
  assert.equal(playlist().length, 4, "no song twice in the playlist");
});

test("resync reads her saved link and adds only what is new", async () => {
  await run(world.tomi, { apple_link: APPLE_LINK });
  music.apple.push(appleSong("Love On Top", "Beyoncé"));
  music.catalog.push(track("Love On Top", "Beyoncé"));
  fake.calls.length = 0;
  const reply = await run(world.her);
  assert.equal(reply.status, 200, reply.text);
  assert.equal(reply.body.added, 1);
  assert.equal(searches().length, 1, "old songs are not searched again");
});

const nothing = async () => {
  assert.equal((await songs()).length, 0);
  assert.equal(Object.keys(music.made).length, 0);
};

const failed = (body: any) => body.sources.filter((s: any) => !s.ok).map((s: any) => [s.source, s.error.code]);
const titles = async () => (await songs()).map((s) => s.title);

test("one playlist of three failing does not stop the other two", async () => {
  music.mine.road2 = { name: "Trip", tracks: [track("Soweto", "Victony")] };
  const reply = await run(world.tomi, { apple_link: APPLE_LINK, spotify_playlist_ids: ["road1", "gone", "road2"] });
  assert.equal(reply.status, 200, reply.text);
  assert.deepEqual(failed(reply.body), [["gone", "playlist_closed"]]);
  assert.deepEqual(reply.body.sources.map((s: any) => [s.source, s.ok, s.songs ?? 0]),
    [["apple", true, 3], ["road1", true, 2], ["gone", false, 0], ["road2", true, 1]]);
  assert.ok((await titles()).includes("Soweto"));
});

for (const [name, breakIt] of [
  ["0 songs on her page", () => (music.apple = [])],
  ["a page Apple has changed", () => fake.on("GET /apple/ca/playlist/hers/pl.u-abc123", { text: "<html>new</html>" })],
] as const) {
  test(`${name}: her row fails loudly, his playlist still comes in`, async () => {
    breakIt();
    const reply = await run(world.tomi, both);
    assert.equal(reply.status, 200, reply.text);
    assert.deepEqual(failed(reply.body), [["apple", "no_songs"]]);
    assert.deepEqual(await titles(), ["Essence", "Peru"]);
  });
}

test("an empty Spotify playlist fails its own row", async () => {
  music.mine.road1.tracks = [];
  const reply = await run(world.tomi, both);
  assert.deepEqual(failed(reply.body), [["road1", "no_songs"]], reply.text);
  assert.equal((await titles()).length, 3);
});

test("when everything chosen fails it is an error and nothing is written", async () => {
  music.apple = [];
  music.mine.road1.tracks = [];
  const reply = await run(world.tomi, both);
  assert.equal(reply.status, 422, reply.text);
  assert.equal(reply.body.error.code, "no_songs");
  await nothing();
});

test("a link that failed does not replace the saved one", async () => {
  await run(world.tomi, { apple_link: APPLE_LINK });
  fake.on("GET /apple/ca/playlist/other/pl.u-zzz", { status: 404 });
  await run(world.tomi, { apple_link: "https://music.apple.com/ca/playlist/other/pl.u-zzz", spotify_playlist_ids: ["road1"] });
  const [mix] = await admin.select("mixes", `id=eq.${world.carMix}`);
  assert.equal(mix.apple_link, APPLE_LINK);
});

test("only real Apple Music playlist links are fetched", async () => {
  fake.calls.length = 0;
  for (const link of ["https://evil.example/ca/playlist/x", "http://music.apple.com/ca/playlist/x",
    "https://music.apple.com.evil.example/playlist/x", "https://music.apple.com/ca/album/x", "not a link", 7]) {
    const reply = await run(world.tomi, { apple_link: link });
    assert.equal(reply.status, 400, `${link}: ${reply.text}`);
  }
  assert.equal(fake.calls.length, 0);
});

test("a song in both playlists is one row, and stays fine on a second run", async () => {
  music.mine.road1.tracks.push(track("Halo", "Beyoncé"));
  await run(world.tomi, both);
  await run(world.tomi, both);
  const halos = (await songs()).filter((s) => s.title === "Halo");
  assert.equal(halos.filter((s) => s.match_status === "matched").length, 1);
  assert.equal(playlist().filter((uri) => uri === track("Halo", "Beyoncé").uri).length, 1);
});

test("long playlists are read and written in pages of 100", async () => {
  music.mine.road1.tracks = Array.from({ length: 230 }, (_, i) => track(`Tune${i}`, "Band"));
  const reply = await run(world.tomi, { spotify_playlist_ids: ["road1"] });
  assert.equal(reply.status, 200, reply.text);
  assert.equal(reply.body.added, 230);
  assert.equal(new Set(playlist()).size, 230);
});

test("a big import is done in pieces and picks up where it stopped", async () => {
  const first = await run(world.tomi, { apple_link: APPLE_LINK, limit: 2 });
  assert.equal(first.body.remaining, 1, first.text);
  assert.equal(searches().length, 2);
  const second = await run(world.tomi, { limit: 2 });
  assert.equal(second.body.remaining, 0, second.text);
  assert.equal(searches().length, 3);
});

test("Spotify failing halfway keeps what was already matched", async () => {
  let answered = 0;
  fake.on("GET /spotify/search", () => (++answered > 1 ? { status: 503 } : undefined));
  const reply = await run(world.tomi, { apple_link: APPLE_LINK });
  assert.equal(reply.status, 503, reply.text);
  assert.equal((await songs()).filter((s) => s.match_status !== "pending").length, 1);
  fake.reset();
  assert.equal((await run(world.tomi)).body.remaining, 0);
  assert.equal(playlist().length, 2);
});

test("songs whose 'added' reply got lost are not added twice", async () => {
  let lose = true;
  fake.on("POST /spotify/playlists/made1/items", (call) => {
    if (!lose) return undefined;
    lose = false;
    music.made.made1.push(...call.body.uris); // Spotify did it, then the reply vanished
    return { status: 503 };
  });
  assert.equal((await run(world.tomi, both)).status, 503);
  assert.equal((await run(world.tomi, both)).status, 200);
  assert.equal(playlist().length, new Set(playlist()).size);
  assert.equal(playlist().length, 4);
  assert.ok((await songs()).filter((s) => s.match_status === "matched").every((s) => s.sync_status === "sent"));
});

test("two imports at once: one is told to wait, and there is one playlist", async () => {
  const [a, b] = await Promise.all([run(world.tomi, both), run(world.tomi, both)]);
  assert.deepEqual([a.status, b.status].sort(), [200, 409], a.text + b.text);
  assert.equal((a.status === 409 ? a : b).body.error.code, "import_running"); // the app waits on this word
  assert.equal(Object.keys(music.made).length, 1);
});

test("who may import: not a stranger, and only Tomi reads Tomi's playlists", async () => {
  assert.equal((await run(world.stranger, both)).status, 403);
  assert.equal((await invoke("import", null, { mix_id: world.carMix, ...both })).status, 401);
  assert.equal((await run(world.her, { spotify_playlist_ids: ["road1"] })).status, 403);
  assert.equal((await invoke("import", world.her, { action: "playlists" })).status, 403);
  const mine = await invoke("import", world.tomi, { action: "playlists" });
  assert.deepEqual(mine.body.playlists, [{ id: "road1", name: "Road", songs: 2 }]);
  const other = await admin.insert("mixes", { name: "Not hers" });
  assert.equal((await run(world.her, { mix_id: other.id, apple_link: APPLE_LINK })).status, 404);
  assert.equal((await songs()).length, 0);
});

test("a song Spotify cannot even search for does not jam the import", async () => {
  music.apple = [appleSong("x".repeat(400), "Beyoncé"), appleSong("Halo", "Beyoncé")];
  fake.on("GET /spotify/search", (call) => (call.query.get("q")!.startsWith("xxx") ? { status: 400 } : undefined));
  const reply = await run(world.tomi, { apple_link: APPLE_LINK });
  assert.equal(reply.status, 200, reply.text);
  assert.ok(searches()[0].query.get("q")!.length <= 200);
  assert.equal(reply.body.remaining, 0);
  assert.equal(playlist().length, 1);
});

test("more than a thousand songs are all sent and all counted", async () => {
  music.mine.road1.tracks = Array.from({ length: 1100 }, (_, i) => track(`Tune${i}`, "Band"));
  const reply = await run(world.tomi, { spotify_playlist_ids: ["road1"] });
  assert.equal(reply.status, 200, reply.text);
  assert.equal(reply.body.matched, 1100);
  assert.equal(new Set(playlist()).size, 1100);
});

test("smaller pages from Spotify than asked for skip nothing", async () => {
  const all = Array.from({ length: 120 }, (_, i) => track(`Tune${i}`, "Band"));
  fake.on("GET /spotify/playlists/road1/items", (call) => {
    const offset = Number(call.query.get("offset"));
    return { body: { items: all.slice(offset, offset + 50).map((item) => ({ item })), next: offset + 50 < all.length ? "more" : null } };
  });
  const reply = await run(world.tomi, { spotify_playlist_ids: ["road1"] });
  assert.equal(reply.body.added, 120, reply.text);
});

test("the heart on a shared song goes to whoever's copy went in first", async () => {
  music.mine.road1.tracks.push(track("Halo", "Beyoncé"));
  const heart = async () => (await songs()).find((s) => s.title === "Halo" && s.match_status === "matched").owner_id;
  await run(world.tomi, both); // one import: hers is written first
  assert.equal(await heart(), world.her.id);

  await admin.remove("mix_songs", `mix_id=eq.${world.carMix}`);
  await run(world.tomi, { spotify_playlist_ids: ["road1"] });
  await run(world.tomi, { apple_link: APPLE_LINK });
  assert.equal(await heart(), world.tomi.id);
});

test("songs keep the order of the playlist, in the Mix and in Spotify", async () => {
  const titles = ["Zebra", "Apple", "Mango", "Kite", "Bell", "Yarn"];
  music.mine = { road1: { name: "Road", tracks: titles.map((title) => track(title, "Someone")) } };
  await run(world.tomi, { spotify_playlist_ids: ["road1"] });
  assert.deepEqual((await admin.select("mix_songs", "order=position.asc")).map((s) => s.title), titles);
  assert.deepEqual(Object.values(music.made).flat(), music.mine.road1.tracks.map((t) => t.uri));
});

test("album covers are kept, from his playlist and from her matches", async () => {
  const covered = <T extends { name: string }>(t: T) => ({ ...t, album: { images: [{ url: `https://art/${t.name}` }] } });
  music.mine = { road1: { name: "Road", tracks: [covered(track("Essence", "Wizkid"))] } };
  music.apple = [appleSong("Halo", "Beyoncé")];
  music.catalog = [covered(track("Halo", "Beyoncé"))];
  await run(world.tomi, both);
  const art = Object.fromEntries((await songs()).map((s) => [s.title, s.image_url]));
  assert.deepEqual(art, { Essence: "https://art/Essence", Halo: "https://art/Halo" });
});

test("a Spotify that is signed out or never connected stops the whole import", async () => {
  for (const [code, breakIt] of [
    ["reconnect_spotify", () => admin.update("spotify_login", "id=is.true", { needs_reconnect: true })],
    ["connect_spotify", () => admin.remove("spotify_login", "id=not.is.null")],
  ] as const) {
    await breakIt();
    const reply = await run(world.tomi, both);
    assert.equal(reply.body.error?.code, code, reply.text);
    assert.equal((await songs()).length, 0, "nothing is half saved");
  }
});

const RUN = "11111111-1111-4111-8111-111111111111";
const RUN_2 = "22222222-2222-4222-8222-222222222222";
const imports = () => admin.select("imports", "order=created_at.asc");
const added = async (id: string, status = "matched") =>
  (await admin.select("mix_songs", `import_id=eq.${id}&match_status=eq.${status}&order=title.asc`)).map((s) => s.title);

test("an import is written down with who did it and what came in", async () => {
  await run(world.tomi, { spotify_playlist_ids: ["road1"], run_id: RUN, name: "Road" });
  const [row, ...rest] = await imports();
  assert.equal(rest.length, 0);
  assert.deepEqual([row.mix_id, row.person_id, row.kind, row.source, row.name], [world.carMix, world.tomi.id, "spotify", "road1", "Road"]);
  assert.deepEqual(await added(row.id), ["Essence", "Peru"]);
});

test("her link keeps what was added apart from what could not be matched", async () => {
  await run(world.her, { apple_link: APPLE_LINK, run_id: RUN, name: "Apple Music playlist" });
  const [row] = await imports();
  assert.deepEqual([row.person_id, row.kind, row.source], [world.her.id, "link", APPLE_LINK]);
  assert.deepEqual(await added(row.id), ["Crazy In Love (feat. JAY-Z)", "Halo"]);
  assert.deepEqual(await added(row.id, "unmatched"), ["Lost Song"]);
});

test("the batches of one import are one line, and importing again is another", async () => {
  await run(world.tomi, { apple_link: APPLE_LINK, run_id: RUN, limit: 1 });
  await run(world.tomi, { apple_link: APPLE_LINK, run_id: RUN, limit: 50 });
  assert.equal((await imports()).length, 1);
  await run(world.tomi, { apple_link: APPLE_LINK, run_id: RUN_2 });
  const [first, second] = await imports();
  assert.equal((await added(first.id)).length, 2);
  assert.deepEqual(await added(second.id), [], "nothing new the second time");
});

test("a phone that sends no run id is imported as before and not written down", async () => {
  const reply = await run(world.tomi, both);
  assert.equal(reply.body.added, 5, reply.text);
  assert.equal((await imports()).length, 0);
});

test("a source that could not be read is not written down", async () => {
  await run(world.tomi, { apple_link: APPLE_LINK, spotify_playlist_ids: ["gone"], run_id: RUN });
  assert.deepEqual((await imports()).map((i) => i.kind), ["link"]);
});

test("a run id that is not one is refused", async () => {
  const reply = await run(world.tomi, { spotify_playlist_ids: ["road1"], run_id: "today" });
  assert.equal(reply.body.error?.code, "bad_request", reply.text);
  assert.equal((await songs()).length, 0);
});

test("a very long playlist name is cut short", async () => {
  await run(world.tomi, { spotify_playlist_ids: ["road1"], run_id: RUN, name: "a".repeat(500) });
  assert.equal((await imports())[0].name.length, 100);
});

test("only the two of us can read the history", async () => {
  await run(world.tomi, { spotify_playlist_ids: ["road1"], run_id: RUN, name: "Road" });
  const read = (who: Person) => api("GET", "/rest/v1/imports?select=name,songs:mix_songs(title)", { token: who.token });
  assert.deepEqual((await read(world.her)).body.map((r: any) => [r.name, r.songs.length]), [["Road", 2]]);
  assert.deepEqual((await read(world.stranger)).body, []);
  const write = await api("POST", "/rest/v1/imports", { token: world.her.token, body: { mix_id: world.carMix, run_id: RUN_2, kind: "link", source: "x", name: "x" } });
  assert.ok(write.status >= 400, write.text);
});

test("a song of hers the Mix already had is not counted as added by her import", async () => {
  await run(world.tomi, { spotify_playlist_ids: ["road1"], run_id: RUN, name: "Road" });
  music.apple = [appleSong("Essence", "Wizkid"), appleSong("Halo", "Beyoncé")];
  await run(world.her, { apple_link: APPLE_LINK, run_id: RUN_2 });
  const [, hers] = await imports();
  assert.deepEqual(await added(hers.id), ["Halo"]);
});

// Songs she picked from a playlist read on her iPhone.
const pick = (title: string, artist = "Beyoncé") => ({ title, artist, duration_ms: 200_000 });
const picked = (list: unknown = [pick("Halo"), pick("Lost Song", "Nobody")], id: unknown = "p.Road-1") =>
  ({ apple_playlist: { id, songs: list }, run_id: RUN, name: "Gym" });
const savedLink = async () => (await admin.select("mixes", `id=eq.${world.carMix}`))[0].apple_link;

test("songs she picked come in as hers and are written down", async () => {
  const reply = await run(world.her, picked());
  assert.equal(reply.status, 200, reply.text);
  assert.deepEqual(reply.body.sources, [{ source: "apple", ok: true, songs: 2 }]);
  assert.deepEqual([reply.body.added, reply.body.matched, reply.body.remaining], [2, 1, 0]);
  assert.deepEqual((await songs()).map((s) => [s.title, s.source, s.owner_id, s.isrc === null || s.match_status === "matched"]),
    [["Halo", "apple_playlist", world.her.id, true], ["Lost Song", "apple_playlist", world.her.id, true]]);
  const [row] = await imports();
  assert.deepEqual([row.person_id, row.kind, row.source, row.name], [world.her.id, "library", "library:p.Road-1", "Gym"]);
  assert.deepEqual(await added(row.id), ["Halo"]);
});

test("her picked songs with no name are written down under a default one", async () => {
  await run(world.her, { ...picked(), name: undefined });
  assert.equal((await imports())[0].name, "Apple Music playlist");
});

test("picking songs leaves an empty saved link empty", async () => {
  const reply = await run(world.her, picked());
  assert.equal(reply.status, 200, reply.text);
  assert.equal(await savedLink(), null);
});

test("picking songs neither reads nor replaces the saved link", async () => {
  await run(world.tomi, { apple_link: APPLE_LINK });
  music.apple.push(appleSong("Love On Top", "Beyoncé"));
  fake.calls.length = 0;
  const reply = await run(world.her, picked([pick("Peru", "Fireboy DML")]));
  assert.equal(reply.status, 200, reply.text);
  assert.equal(reply.body.added, 1);
  assert.equal(fake.calls.filter((c) => c.path.startsWith("/apple")).length, 0);
  assert.equal(await savedLink(), APPLE_LINK);
});

test("a song is not added twice by the link and the picker", async () => {
  await run(world.her, { apple_link: APPLE_LINK });
  const reply = await run(world.her, picked([pick("halo"), pick("Halo"), pick("Peru", "Fireboy DML"), pick("peru", "fireboy dml")]));
  assert.equal(reply.body.added, 1, reply.text);
  assert.equal((await songs()).length, 4);
});

test("the batches of her picked songs are one line of history", async () => {
  const body = { ...picked(), limit: 1 };
  assert.equal((await run(world.her, body)).body.remaining, 1);
  const second = await run(world.her, body);
  assert.deepEqual([second.body.added, second.body.remaining], [0, 0], second.text);
  assert.equal((await imports()).length, 1);
  assert.equal((await songs()).length, 2);
});

test("only she can send songs picked on an iPhone", async () => {
  const reply = await run(world.tomi, picked());
  assert.equal(reply.status, 403, reply.text);
  assert.equal(reply.body.error.code, "not_allowed");
  await nothing();
  assert.equal((await imports()).length, 0);
});

test("picked songs cannot be sent together with a link or Spotify playlists", async () => {
  for (const extra of [{ apple_link: APPLE_LINK }, { spotify_playlist_ids: ["road1"] }, { spotify_playlist_ids: [] }]) {
    const reply = await run(world.her, { ...picked(), ...extra });
    assert.equal(reply.status, 400, reply.text);
    assert.equal(reply.body.error.code, "bad_request");
  }
  await nothing();
});

test("bad picked songs are refused and nothing is written", async () => {
  const good = pick("Halo");
  const bad: [string, object][] = [
    ["no songs", picked([])],
    ["too many", picked(Array.from({ length: 2001 }, (_, i) => pick(`Tune${i}`)))],
    ["not a list", picked("Halo")],
    ["not a song", picked([good, null])],
    ...["", "   ", 7, "a".repeat(301), "a\u0000b", "a\nb", "a\u0085b", "a\ud800"].flatMap((text): [string, object][] => [
      [`title ${JSON.stringify(text)}`, picked([good, { ...good, title: text }])],
      [`artist ${JSON.stringify(text)}`, picked([good, { ...good, artist: text }])],
    ]),
    ...[0, -1, 1.5, "200000", null, 2_147_483_648].map((ms): [string, object] =>
      [`duration ${ms}`, picked([good, { ...good, duration_ms: ms }])]),
    ...["", "a b", "a/b", "x".repeat(101), 7, null].map((id): [string, object] => [`id ${id}`, picked([good], id)]),
    ["no playlist", { apple_playlist: null }],
  ];
  // with a link saved, an ignored pick would fall back to reading it
  await admin.update("mixes", `id=eq.${world.carMix}`, { apple_link: APPLE_LINK });
  for (const [what, body] of bad) {
    const reply = await run(world.her, body);
    assert.equal(reply.status, 400, `${what}: ${reply.text}`);
    assert.equal(reply.body.error.code, "bad_request", what);
  }
  await nothing();
  assert.equal((await imports()).length, 0);
  assert.equal(await savedLink(), APPLE_LINK);
});

test("only the name, artist and length of a picked song are kept", async () => {
  music.catalog = [];
  const reply = await run(world.her, picked([{ ...pick("Halo"), isrc: "X", spotify_track_id: "forced", image_url: "https://evil" }]));
  assert.equal(reply.status, 200, reply.text);
  const [song] = await songs();
  assert.deepEqual([song.isrc, song.spotify_track_id, song.image_url, song.match_status], [null, null, null, "unmatched"]);
});

test("the biggest pick allowed, with the longest names, comes in", async () => {
  const list = Array.from({ length: 2000 }, (_, i) => ({ title: `${i} `.padEnd(300, "é"), artist: "a".repeat(300), duration_ms: 2_147_483_647 }));
  const reply = await run(world.her, { ...picked(list), limit: 1 });
  assert.equal(reply.status, 200, reply.text);
  assert.deepEqual([reply.body.added, reply.body.remaining], [2000, 1999]);
});
