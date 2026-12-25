// Dragging the time bar: the music jumps there, wherever it is playing.
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { startFake, type Fake } from "./fake.ts";
import { musicWorld, track } from "./music.ts";
import { admin, invoke, makeWorld, rpc, type Person, type World } from "./helpers.ts";

let world: World;
let fake: Fake;
let music: ReturnType<typeof musicWorld>;
const one = track("One", "Band");
const SEEK = "PUT /spotify/me/player/seek";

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
  music.mine = { road1: { name: "Road", tracks: [one, track("Two", "Band")] } };
  await invoke("import", world.tomi, { mix_id: world.carMix, spotify_playlist_ids: ["road1"] });
});

const seek = (who: Person, ms: unknown, id: string = one.id) => invoke("player", who, { mix_id: world.carMix, action: "seek", position_ms: ms, track_id: id });
const session = async () => (await admin.select("sessions", "ended_at=is.null"))[0];

test("either of us can jump within the song on Tomi's Spotify", async () => {
  await invoke("on-aux", world.tomi, { mix_id: world.carMix });
  const reply = await seek(world.her, 90_000);
  assert.equal(reply.status, 200, reply.text);
  assert.equal(fake.to(SEEK)[0].query.get("position_ms"), "90000");
  assert.equal((await session()).progress_ms, 90_000);
});

test("a jump meant for a song that has since changed does nothing", async () => {
  await invoke("on-aux", world.tomi, { mix_id: world.carMix });
  assert.equal((await seek(world.tomi, 90_000, "someothersong")).status, 200);
  assert.equal(fake.to(SEEK).length, 0);
});

test("a nonsense position is refused", async () => {
  await invoke("on-aux", world.tomi, { mix_id: world.carMix });
  for (const bad of [-1, 1.5, "10", null]) assert.equal((await seek(world.tomi, bad)).status, 400);
});

test("on her phone the jump is left for it to pick up", async () => {
  const drive = (await invoke("on-aux", world.her, { mix_id: world.carMix })).body;
  await admin.update("sessions", "ended_at=is.null", { current_track_id: one.id });
  assert.equal((await seek(world.tomi, 45_000)).status, 200);
  const [s] = await admin.select("sessions", "ended_at=is.null");
  const report = await rpc("host_report", world.her, { p_session: drive.session_id, p_epoch: s.epoch, p_playing: true, p_track: one.id, p_progress: 0 });
  assert.deepEqual(report.body.commands, [{ action: "seek", trackId: one.id, itemId: null, positionMs: 45_000 }]);
});
