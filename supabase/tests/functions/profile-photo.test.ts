// A profile photo each: change only your own, see both, and nobody else sees either.
import assert from "node:assert/strict";
import { before, test } from "node:test";
import { api, makeWorld, rpc, type Person, type World } from "./helpers.ts";

let world: World;
before(async () => (world = await makeWorld()));

const upload = (who: Person | null, path: string, bytes: string, type = "image/jpeg", upsert = false) =>
  api("POST", `/storage/v1/object/profile-photos/${path}`, {
    token: who?.token, raw: bytes, headers: { "Content-Type": type, ...(upsert ? { "x-upsert": "true" } : {}) },
  });
const download = (who: Person | null, path: string) =>
  api("GET", `/storage/v1/object/authenticated/profile-photos/${path}`, { token: who?.token });
const setMine = (who: Person | null, path: string | null) => rpc("set_my_photo", who, { p_path: path });
const file = (who: Person) => `${who.id}/${crypto.randomUUID()}.jpg`;
const photos = async (who: Person) =>
  Object.fromEntries((await api("GET", "/rest/v1/people?select=user_id,photo_path", { token: who.token })).body
    .map((p: any) => [p.user_id, p.photo_path]));

test("each of us sets our own and both of us see both", async () => {
  for (const [who, picture] of [[world.tomi, "tomi"], [world.her, "her"]] as const) {
    const path = file(who);
    const sent = await upload(who, path, picture);
    assert.equal(sent.status, 200, sent.text);
    assert.equal((await setMine(who, path)).status, 204);
  }
  for (const viewer of [world.tomi, world.her]) {
    const seen = await photos(viewer);
    assert.equal((await download(viewer, seen[world.tomi.id])).text, "tomi");
    assert.equal((await download(viewer, seen[world.her.id])).text, "her");
  }
});

test("neither of us can change the other's", async () => {
  const hers = file(world.her);
  await upload(world.her, hers, "really her");
  await setMine(world.her, hers);
  assert.ok((await upload(world.tomi, file(world.her), "prank")).status >= 400);
  await upload(world.tomi, hers, "prank", "image/jpeg", true);
  await api("DELETE", `/storage/v1/object/profile-photos/${hers}`, { token: world.tomi.token });
  assert.ok((await setMine(world.tomi, hers)).status >= 400, "cannot wear her photo either");
  await api("PATCH", `/rest/v1/people?user_id=eq.${world.her.id}`, { token: world.tomi.token, body: { photo_path: null } });
  assert.equal((await photos(world.her))[world.her.id], hers);
  assert.equal((await download(world.her, hers)).text, "really her");
});

test("nobody else can see, add or set one", async () => {
  const path = file(world.tomi);
  await upload(world.tomi, path, "tomi");
  for (const who of [world.stranger, null]) {
    assert.ok((await download(who, path)).status >= 400);
    assert.ok((await upload(who, `${who?.id ?? world.tomi.id}/x.jpg`, "x")).status >= 400);
    assert.ok((await setMine(who, path)).status >= 400);
  }
  assert.equal((await api("GET", `/storage/v1/object/public/profile-photos/${path}`)).status >= 400, true);
});

test("only JPEGs that exist are accepted; empty removes mine", async () => {
  assert.ok((await upload(world.tomi, file(world.tomi), "x", "image/png")).status >= 400);
  assert.ok((await setMine(world.tomi, file(world.tomi))).status >= 400, "never uploaded");
  assert.equal((await setMine(world.tomi, null)).status, 204);
  assert.equal((await photos(world.her))[world.tomi.id], null);
});
