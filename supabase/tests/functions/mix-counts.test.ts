// The Mix list's song counts, asked the way the app asks: as one of us, straight from the database.
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { admin, api, makeWorld, type Person, type World } from "./helpers.ts";

let world: World;

beforeEach(async () => {
  world = await makeWorld();
});

const count = async (who: Person) => {
  const reply = await api("GET", "/rest/v1/mixes?select=id,name,mix_songs(count)&mix_songs.match_status=eq.matched&mix_songs.removed_at=is.null&order=created_at", { token: who.token });
  assert.equal(reply.status, 200, reply.text);
  return reply.body.map((mix: { id: string; mix_songs: { count: number }[] }) => [mix.id, mix.mix_songs[0].count]);
};

const song = (title: string, more: object = {}) =>
  admin.insert("mix_songs", { mix_id: world.carMix, title, artist: "Band", source: "search", spotify_track_id: title, match_status: "matched", ...more });

test("an empty Mix counts 0, and only the songs that show are counted", async () => {
  assert.deepEqual(await count(world.tomi), [[world.carMix, 0]]);
  await song("shown");
  await song("also");
  await song("removed", { removed_at: new Date().toISOString() });
  await song("unmatched", { match_status: "unmatched", spotify_track_id: null });
  assert.deepEqual(await count(world.tomi), [[world.carMix, 2]]);
  assert.deepEqual(await count(world.her), [[world.carMix, 2]]);
});

test("a stranger counts nothing", async () => {
  await song("shown");
  assert.deepEqual(await count(world.stranger), []);
});
