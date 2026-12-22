// The Spotify login upkeep. LINE 1-7 are Tomi's spec of 2026-12-22 (line 6 is in on-aux.test.ts).
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { startFake, type Fake } from "./fake.ts";
import { admin, invoke, makeWorld, type Person, type World } from "./helpers.ts";

const TOKEN = "POST /accounts/api/token";
let world: World;
let fake: Fake;

before(async () => {
  fake = await startFake();
  world = await makeWorld();
});
after(() => fake.close());

const connect = (who: Person) =>
  invoke("spotify-login", who, { action: "connect", code: "the-code", code_verifier: "v".repeat(60), redirect_uri: "sosu://callback" });
const check = (who: Person) => invoke("spotify-login", who, { action: "check" });
const stored = async () => (await admin.select("spotify_login"))[0];
const events = async () => admin.select("token_events", "order=happened_at.asc");
// Makes the next call renew: the key card on file has run out.
const expire = () => admin.update("spotify_login", "id=is.true", { access_expires_at: "2020-01-01T00:00:00Z" });

let eventsBefore = 0;
const newReasons = async () => (await events()).slice(eventsBefore).map((e) => e.reason);

beforeEach(async () => {
  fake.reset();
  await admin.remove("spotify_login", "id=not.is.null");
  const reply = await connect(world.tomi);
  assert.equal(reply.status, 200, reply.text);
  await expire();
  fake.reset();
  eventsBefore = (await events()).length;
});

const noSecrets = (text: string) => assert.doesNotMatch(text, /SECRET-|invalid_grant|refresh_token|access_token/);

test("connecting stores the login and sends no token back to the phone", async () => {
  const reply = await connect(world.tomi);
  assert.equal(reply.status, 200, reply.text);
  noSecrets(reply.text);
  assert.equal((await stored()).refresh_token, "SECRET-refresh-first");
  assert.equal(fake.to(TOKEN)[0].body.grant_type, "authorization_code");
});

test("only Tomi can connect Spotify", async () => {
  await admin.remove("spotify_login", "id=not.is.null");
  for (const who of [world.her, world.stranger]) assert.equal((await connect(who)).status, 403);
  assert.equal((await invoke("spotify-login", null, { action: "connect" })).status, 401);
  assert.equal(await stored(), undefined);
  assert.equal(fake.calls.length, 0);
});

test("a stranger learns nothing about the login", async () => {
  assert.equal((await check(world.stranger)).status, 403);
  assert.equal((await invoke("spotify-login", null, { action: "status" })).status, 401);
});

test("a login code Spotify refuses leaves the old login alone", async () => {
  fake.on(TOKEN, { status: 400, body: { error: "invalid_grant" } });
  const reply = await connect(world.tomi);
  assert.equal(reply.status, 502, reply.text);
  noSecrets(reply.text);
  const row = await stored();
  assert.equal(row.refresh_token, "SECRET-refresh-first");
  assert.equal(row.needs_reconnect, false);
});

test("LINE 1: a new master key is saved and logged", async () => {
  fake.on(TOKEN, { body: { access_token: "SECRET-access", expires_in: 3600, refresh_token: "SECRET-refresh-second" } });
  const reply = await check(world.her);
  assert.equal(reply.status, 200, reply.text);
  noSecrets(reply.text);
  assert.equal((await stored()).refresh_token, "SECRET-refresh-second");
  assert.deepEqual(await newReasons(), ["Spotify sent a new master key."]);
});

test("LINE 1 control: an ordinary renewal keeps the key and logs nothing", async () => {
  assert.equal((await check(world.tomi)).status, 200);
  assert.equal((await stored()).refresh_token, "SECRET-refresh-first");
  assert.deepEqual(await newReasons(), []);
});

test("LINE 2: a failed renewal never overwrites the saved token", async () => {
  const bad = [
    { expected: 503, status: 500, body: { refresh_token: "SECRET-garbage", access_token: "SECRET-garbage" } },
    { expected: 502, status: 400, body: { error: "invalid_client", refresh_token: "SECRET-garbage" } },
    { expected: 502, status: 200, body: { nothing: "useful" } },
  ];
  for (const { expected, ...answer } of bad) {
    fake.reset();
    fake.on(TOKEN, answer);
    const reply = await check(world.tomi);
    assert.equal(reply.status, expected, reply.text);
    noSecrets(reply.text);
    const row = await stored();
    assert.equal(row.refresh_token, "SECRET-refresh-first");
    assert.equal(row.needs_reconnect, false);
  }
});

test("LINE 3: a renewal that finishes late does not replace a login made in the meantime", async () => {
  fake.on(TOKEN, async () => {
    await admin.update("spotify_login", "id=is.true", { refresh_token: "SECRET-refresh-reconnected", access_token: null });
    return { body: { access_token: "SECRET-late", expires_in: 3600, refresh_token: "SECRET-refresh-late" } };
  });
  await check(world.tomi);
  const row = await stored();
  assert.equal(row.refresh_token, "SECRET-refresh-reconnected");
  assert.notEqual(row.access_token, "SECRET-late");
});

test("LINE 3: a late 'login is dead' does not kill a login made in the meantime", async () => {
  fake.on(TOKEN, async (call) => {
    if (call.body.refresh_token !== "SECRET-refresh-first") return undefined; // the new key renews normally
    await admin.update("spotify_login", "id=is.true", { refresh_token: "SECRET-refresh-reconnected" });
    return { status: 400, body: { error: "invalid_grant" } };
  });
  const reply = await check(world.tomi);
  assert.equal(reply.status, 200, reply.text);
  assert.equal((await stored()).needs_reconnect, false);
  assert.deepEqual(await newReasons(), []);
});

test("LINE 4: a short outage is retried quietly", async () => {
  let failures = 2;
  fake.on(TOKEN, () => (failures-- > 0 ? { status: 503 } : undefined));
  const reply = await check(world.tomi);
  assert.equal(reply.status, 200, reply.text);
  assert.equal(fake.to(TOKEN).length, 3);
  assert.deepEqual(await newReasons(), []);
});

for (const [name, answer] of [["5xx", { status: 503 }], ["no answer", "hang"]] as const) {
  test(`LINE 4 + 7: Spotify down (${name}): four tries, a clear message, one log row`, async () => {
    fake.on(TOKEN, answer);
    const reply = await check(world.tomi);
    assert.equal(reply.status, 503, reply.text);
    assert.equal(reply.body.error.code, "spotify_unreachable");
    noSecrets(reply.text);
    assert.equal(fake.to(TOKEN).length, 4, "not once, and not forever");
    await check(world.tomi);
    assert.deepEqual(await newReasons(), ["Spotify did not answer after several tries."], "one row per outage, not one per try");
  });
}

test("LINE 5 + 7: a dead login is tried once, flagged, logged, and explained plainly", async () => {
  fake.on(TOKEN, { status: 400, body: { error: "invalid_grant", error_description: "Refresh token revoked SECRET-refresh-first" } });
  const mine = await check(world.tomi);
  assert.equal(mine.status, 409, mine.text);
  assert.equal(mine.body.error.code, "reconnect_spotify");
  noSecrets(mine.text);
  assert.equal(fake.to(TOKEN).length, 1, "never retried");
  assert.equal((await stored()).needs_reconnect, true);

  const hers = await check(world.her);
  assert.equal(hers.body.error.message, "Ask Tomi to reconnect Spotify.");
  assert.equal(fake.to(TOKEN).length, 1, "a dead login is not tried again");
  assert.deepEqual(await newReasons(), ["The Spotify login stopped working. Tomi has to reconnect."]);

  const status = await invoke("spotify-login", world.her, { action: "status" });
  assert.deepEqual(status.body, { connected: true, needs_reconnect: true });
});

test("LINE 5: only invalid_grant means reconnect", async () => {
  fake.on(TOKEN, { status: 400, body: { error: "invalid_request" } });
  assert.equal((await check(world.tomi)).status, 502);
  assert.equal((await stored()).needs_reconnect, false);
});

test("reconnecting clears the dead-login flag", async () => {
  await admin.update("spotify_login", "id=is.true", { needs_reconnect: true });
  assert.equal((await connect(world.tomi)).status, 200);
  assert.equal((await stored()).needs_reconnect, false);
  assert.equal((await check(world.her)).status, 200);
});

test("LINE 7: a second outage after Spotify recovered is logged too", async () => {
  await connect(world.tomi); // a fresh key card, so the calls below go straight to the API
  eventsBefore = (await events()).length;
  const playlists = () => invoke("import", world.tomi, { action: "playlists" });
  const fine = { body: { items: [], next: null } };
  for (const answer of [{ status: 503 }, fine, { status: 503 }]) {
    fake.reset();
    fake.on("GET /spotify/me/playlists", answer);
    await playlists();
  }
  assert.equal((await newReasons()).length, 2);
});
