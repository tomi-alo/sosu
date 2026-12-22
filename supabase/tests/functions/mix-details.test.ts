// What a Mix looks like on both phones: its description and its photo. Last write wins.
import assert from "node:assert/strict";
import { before, test } from "node:test";
import { admin, api, makeWorld, rpc, type Person, type World } from "./helpers.ts";

let world: World;
let otherMix: string;
before(async () => {
  world = await makeWorld();
  otherMix = (await admin.insert("mixes", { name: "Tomi only" })).id;
  await admin.insert("mix_members", { mix_id: otherMix, user_id: world.tomi.id });
});

const mix = async (who: Person) =>
  (await api("GET", `/rest/v1/mixes?select=description,photo_path&id=eq.${world.carMix}`, { token: who.token })).body[0];
const describe = (who: Person | null, text: unknown, id = world.carMix) =>
  rpc("set_mix_description", who, { p_mix: id, p_text: text });
const setPhoto = (who: Person | null, path: string | null, id = world.carMix) => rpc("set_mix_photo", who, { p_mix: id, p_path: path });
const upload = (who: Person | null, path: string, bytes: string, type = "image/jpeg", upsert = false) =>
  api("POST", `/storage/v1/object/mix-photos/${path}`, {
    token: who?.token, raw: bytes, headers: { "Content-Type": type, ...(upsert ? { "x-upsert": "true" } : {}) },
  });
const download = (who: Person | null, path: string) => api("GET", `/storage/v1/object/authenticated/mix-photos/${path}`, { token: who?.token });
const file = () => `${world.carMix}/${crypto.randomUUID()}.jpg`;

test("either of us writes the description, both read it, last write wins", async () => {
  assert.equal((await describe(world.tomi, "Windows down")).status, 204);
  assert.equal((await describe(world.her, "Windows down, volume up")).status, 204);
  assert.equal((await mix(world.tomi)).description, "Windows down, volume up");
});

test("outsiders, strangers to a Mix and essays are refused", async () => {
  await describe(world.tomi, "keep me");
  for (const reply of [
    await describe(world.stranger, "mine now"),
    await describe(null, "mine now"),
    await describe(world.her, "x".repeat(501)),
    await describe(world.her, "not my Mix", otherMix),
  ]) assert.ok(reply.status >= 400, reply.text);
  assert.equal((await mix(world.her)).description, "keep me");
});

test("one of us sets the photo and the other can open it", async () => {
  const path = file();
  const sent = await upload(world.tomi, path, "tomi's picture");
  assert.equal(sent.status, 200, sent.text);
  assert.equal((await setPhoto(world.tomi, path)).status, 204);
  assert.equal((await mix(world.her)).photo_path, path);
  assert.equal((await download(world.her, path)).text, "tomi's picture");

  const newer = file();
  await upload(world.her, newer, "her picture");
  await setPhoto(world.her, newer);
  assert.equal((await mix(world.tomi)).photo_path, newer);
});

test("nobody else can see or add a photo", async () => {
  const path = file();
  await upload(world.tomi, path, "private");
  for (const who of [world.stranger, null]) {
    assert.ok((await download(who, path)).status >= 400);
    assert.ok((await upload(who, file(), "x")).status >= 400);
    assert.ok((await setPhoto(who, path)).status >= 400);
  }
});

test("a photo cannot go into someone else's folder", async () => {
  for (const path of [`${otherMix}/a.jpg`, "abc/a.jpg", "a.jpg"]) {
    const reply = await upload(world.her, path, "x");
    assert.ok(reply.status >= 400, `${path}: ${reply.text}`);
  }
});

test("a phone cannot overwrite or delete a photo, so a lost reply can never break the live one", async () => {
  const path = file();
  await upload(world.tomi, path, "original");
  await upload(world.her, path, "scribble", "image/jpeg", true);
  await api("DELETE", `/storage/v1/object/mix-photos/${path}`, { token: world.her.token });
  await api("DELETE", "/storage/v1/object/mix-photos", { token: world.her.token, body: { prefixes: [path] } });
  assert.equal((await download(world.tomi, path)).text, "original");
});

test("only JPEGs of a sensible size are kept", async () => {
  assert.ok((await upload(world.tomi, file(), "x", "image/heic")).status >= 400);
  assert.ok((await upload(world.tomi, file(), "x", "text/html")).status >= 400);
  assert.ok((await upload(world.tomi, file(), "x".repeat(5 * 1024 * 1024 + 1))).status >= 400);
});

test("the Mix only points at a photo that exists in its own folder; empty removes it", async () => {
  const theirs = `${otherMix}/${crypto.randomUUID()}.jpg`;
  await upload(world.tomi, theirs, "x");
  for (const path of [file(), theirs, `${world.carMix}/../${theirs}`]) {
    assert.ok((await setPhoto(world.tomi, path)).status >= 400, path);
  }
  assert.equal((await setPhoto(world.her, null)).status, 204);
  assert.equal((await mix(world.tomi)).photo_path, null);
});
