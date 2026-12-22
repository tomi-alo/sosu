// Shared by the function tests. Everything goes over HTTP to the local Supabase, the way the app would.
import assert from "node:assert/strict";

const URL_BASE = process.env.SOSU_API_URL!;
const ANON = process.env.SOSU_ANON_KEY!;
const SERVICE = process.env.SOSU_SERVICE_KEY!;
export const MAIL_URL = process.env.SOSU_MAIL_URL!;
export const PASSWORD = "local-test-password";

export type Reply = { status: number; body: any; text: string };
export type Person = { id: string; email: string; token: string };
export type World = { tomi: Person; her: Person; stranger: Person; carMix: string };

export async function api(
  method: string,
  path: string,
  options: { token?: string; body?: unknown; headers?: Record<string, string>; raw?: BodyInit } = {},
): Promise<Reply> {
  const key = options.token === SERVICE ? SERVICE : ANON;
  const response = await fetch(URL_BASE + path, {
    method,
    headers: {
      apikey: key,
      Authorization: `Bearer ${options.token ?? ANON}`,
      "Content-Type": "application/json",
      ...options.headers,
    },
    body: options.raw ?? (options.body === undefined ? undefined : JSON.stringify(options.body)),
  });
  const text = await response.text();
  let body: any = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { status: response.status, body, text };
}

export const invoke = (fn: string, who: Person | null, body: unknown = {}, headers?: Record<string, string>) =>
  api("POST", `/functions/v1/${fn}`, { token: who?.token, body, headers });

export const rpc = (name: string, who: Person | null, args: object = {}) =>
  api("POST", `/rest/v1/rpc/${name}`, { token: who?.token, body: args });

// The server key: used only to set the scene and to look at what really happened.
export const admin = {
  async select(table: string, query = ""): Promise<any[]> {
    const reply = await api("GET", `/rest/v1/${table}?select=*&${query}`, { token: SERVICE });
    assert.equal(reply.status, 200, reply.text);
    return reply.body;
  },
  async insert(table: string, row: object) {
    const reply = await api("POST", `/rest/v1/${table}`, {
      token: SERVICE,
      body: row,
      headers: { Prefer: "return=representation" },
    });
    assert.equal(reply.status, 201, reply.text);
    return reply.body[0];
  },
  async update(table: string, query: string, row: object) {
    const reply = await api("PATCH", `/rest/v1/${table}?${query}`, { token: SERVICE, body: row });
    assert.equal(reply.status, 204, reply.text);
  },
  async remove(table: string, query: string) {
    const reply = await api("DELETE", `/rest/v1/${table}?${query}`, { token: SERVICE });
    if (reply.status !== 404) assert.equal(reply.status, 204, reply.text); // 404: the table is not there yet
  },
  rpc: (name: string, args: object) => api("POST", `/rest/v1/rpc/${name}`, { token: SERVICE, body: args }),
  async users(): Promise<{ id: string; email: string }[]> {
    return (await api("GET", "/auth/v1/admin/users?per_page=200", { token: SERVICE })).body.users;
  },
};

async function createPerson(name: string): Promise<Person> {
  const email = `${name}@test.local`;
  const made = await api("POST", "/auth/v1/admin/users", {
    token: SERVICE,
    body: { email, password: PASSWORD, email_confirm: true },
  });
  assert.equal(made.status, 200, made.text);
  const login = await api("POST", "/auth/v1/token?grant_type=password", { body: { email, password: PASSWORD } });
  assert.equal(login.status, 200, login.text);
  return { id: made.body.id, email, token: login.body.access_token };
}

// A clean slate: two people with Car Mix, plus a stranger who has an account but is nobody.
export async function makeWorld(): Promise<World> {
  await admin.remove("spotify_login", "id=not.is.null");
  await admin.remove("mixes", "id=not.is.null");
  await admin.remove("people", "user_id=not.is.null");
  for (const user of await admin.users()) await api("DELETE", `/auth/v1/admin/users/${user.id}`, { token: SERVICE });

  const tomi = await createPerson("tomi");
  const her = await createPerson("her");
  const stranger = await createPerson("stranger");
  const setup = await admin.rpc("setup_sosu", { tomi_email: tomi.email, her_email: her.email });
  assert.equal(setup.status, 200, setup.text);
  return { tomi, her, stranger, carMix: setup.body };
}
