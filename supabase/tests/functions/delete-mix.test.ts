import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { admin, makeWorld, rpc, type Person, type World } from "./helpers.ts";

let world: World;
let road: string;
beforeEach(async () => {
  world = await makeWorld();
  road = (await rpc("create_mix", world.tomi, { p_name: "Road" })).body;
});

const remove = (who: Person | null, mix: string) => rpc("delete_mix", who, { p_mix: mix });
const there = async (mix: string) => (await admin.select("mixes", `id=eq.${mix}`)).length === 1;

test("either of us can delete a Mix we made", async () => {
  const reply = await remove(world.her, road);
  assert.ok(reply.status < 300, reply.text);
  assert.equal(await there(road), false);
});

test("a stranger, or someone signed out, cannot delete it", async () => {
  assert.ok((await remove(world.stranger, road)).status >= 400);
  assert.ok((await remove(null, road)).status >= 400);
  assert.equal(await there(road), true);
});

test("every Mix can be deleted, Car Mix and the last one too", async () => {
  for (const mix of [world.carMix, road]) {
    const reply = await remove(world.tomi, mix);
    assert.ok(reply.status < 300, reply.text);
    assert.equal(await there(mix), false);
  }
  const next = (await rpc("create_mix", world.her, { p_name: "Car Mix" })).body;
  assert.equal((await admin.select("mix_members", `mix_id=eq.${next}`)).length, 2);
});

test("a stranger cannot delete Car Mix either", async () => {
  assert.ok((await remove(world.stranger, world.carMix)).status >= 400);
  assert.equal(await there(world.carMix), true);
});

test("a Mix that is playing cannot be deleted", async () => {
  await admin.insert("sessions", { mix_id: road, started_by: world.tomi.id });
  const reply = await remove(world.tomi, road);
  assert.match(reply.body.message, /End the session/);
  assert.equal(await there(road), true);
});

test("a Mix with songs, a finished session and a queue goes completely, and Car Mix stays as it was", async () => {
  const song = { owner_id: world.tomi.id, source: "search", title: "A", artist: "B", duration_ms: 1000, spotify_track_id: "x".repeat(22), match_status: "matched" };
  await admin.insert("mix_songs", { ...song, mix_id: road });
  await admin.insert("mix_songs", { ...song, mix_id: world.carMix });
  const drive = await admin.insert("sessions", { mix_id: road, started_by: world.tomi.id });
  const item = await admin.insert("queue_items", { session_id: drive.id, mix_id: road, spotify_track_id: song.spotify_track_id, title: "A", artist: "B", duration_ms: 1000, owner_id: world.tomi.id, queued_by: world.tomi.id, position: 1 });
  await admin.insert("session_plays", { session_id: drive.id, spotify_track_id: song.spotify_track_id, queue_item_id: item.id });
  await admin.update("sessions", `id=eq.${drive.id}`, { ended_at: new Date().toISOString() });

  const reply = await remove(world.tomi, road);
  assert.ok(reply.status < 300, reply.text);
  for (const [table, query] of [["mix_songs", `mix_id=eq.${road}`], ["sessions", `id=eq.${drive.id}`], ["queue_items", `id=eq.${item.id}`], ["session_plays", `session_id=eq.${drive.id}`]]) {
    assert.equal((await admin.select(table, query)).length, 0, table);
  }
  assert.equal((await admin.select("mix_songs", `mix_id=eq.${world.carMix}`)).length, 1);
});
