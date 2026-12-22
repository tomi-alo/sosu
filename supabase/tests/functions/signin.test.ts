import assert from "node:assert/strict";
import { before, test } from "node:test";
import { admin, api, makeWorld, MAIL_URL, type World } from "./helpers.ts";

let world: World;
before(async () => (world = await makeWorld()));

const emails = async () => (await admin.users()).map((u) => u.email);

test("a stranger cannot sign up with a password", async () => {
  const reply = await api("POST", "/auth/v1/signup", { body: { email: "new@test.local", password: "long-enough-pw" } });
  assert.ok(reply.status >= 400, reply.text);
  assert.ok(!(await emails()).includes("new@test.local"));
});

test("a stranger cannot sign up by asking for an email code", async () => {
  const reply = await api("POST", "/auth/v1/otp", { body: { email: "new2@test.local", create_user: true } });
  assert.ok(reply.status >= 400, reply.text);
  assert.ok(!(await emails()).includes("new2@test.local"));
});

test("nobody can sign in anonymously", async () => {
  const reply = await api("POST", "/auth/v1/signup", { body: {} });
  assert.ok(reply.status >= 400, reply.text);
});

test("one of the two people signs in with a 6-digit code from the email", async () => {
  await fetch(`${MAIL_URL}/api/v1/messages`, { method: "DELETE" });
  const asked = await api("POST", "/auth/v1/otp", { body: { email: world.her.email, create_user: false } });
  assert.equal(asked.status, 200, asked.text);

  let code: string | undefined;
  for (let tries = 0; tries < 20 && !code; tries++) {
    const list: any = await (await fetch(`${MAIL_URL}/api/v1/messages`)).json();
    if (list.messages.length) {
      const mail: any = await (await fetch(`${MAIL_URL}/api/v1/message/${list.messages[0].ID}`)).json();
      code = mail.Text.match(/\b\d{6}\b/)?.[0];
      assert.ok(code, "the email has no 6-digit code in it");
    } else await new Promise((done) => setTimeout(done, 250));
  }

  const verified = await api("POST", "/auth/v1/verify", { body: { type: "email", email: world.her.email, token: code } });
  assert.equal(verified.status, 200, verified.text);
  const mixes = await api("GET", "/rest/v1/mixes?select=name", { token: verified.body.access_token });
  assert.deepEqual(mixes.body, [{ name: "Car Mix" }]);
});
