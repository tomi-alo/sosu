// Everything that talks to Spotify. No token ever leaves this file except inside a request to Spotify.
// The seven rules for keeping the login alive are in docs/DECISIONS.md (2026-12-22).
import { db, ok, type Person, SosuError } from "./http.ts";
import { CODE, SERVICE } from "./words.ts";

const ACCOUNTS = Deno.env.get("SPOTIFY_ACCOUNTS_URL") ?? "https://accounts.spotify.com";
const API = Deno.env.get("SPOTIFY_API_URL") ?? "https://api.spotify.com/v1";
const CLIENT_ID = Deno.env.get("SPOTIFY_CLIENT_ID") ?? "";
const RETRY_MS = Number(Deno.env.get("SPOTIFY_RETRY_MS") ?? 500);
const TIMEOUT_MS = Number(Deno.env.get("SPOTIFY_TIMEOUT_MS") ?? 8000);
const TRIES = 4;

type Reply = { status: number; body: any };

// null = temporary trouble (no answer or 5xx, and "slow down" while there are tries left), even after every try.
async function send(url: string, init: RequestInit, tries: number): Promise<Reply | null> {
  for (let attempt = 1; attempt <= tries; attempt++) {
    try {
      const response = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
      const text = await response.text(); // player calls answer with nothing at all
      if (response.status < 500 && (response.status !== 429 || tries === 1)) {
        let body = null;
        try {
          body = text ? JSON.parse(text) : null;
        } catch {
          // not JSON: leave it empty, the status still says what happened
        }
        return { status: response.status, body };
      }
    } catch {
      // no answer
    }
    if (attempt < tries) await new Promise((done) => setTimeout(done, RETRY_MS * attempt));
  }
  return null;
}

const tokenRequest = (fields: Record<string, string>, tries: number) =>
  send(`${ACCOUNTS}/api/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ ...fields, client_id: CLIENT_ID }),
  }, tries);

export const reconnectError = () => new SosuError(CODE.reconnectSpotify, "Spotify needs Tomi to sign in again.", 409);
const unreachable = () => new SosuError(CODE.spotifyUnreachable, "Spotify is not answering. Try again in a minute.", 503);
const refused = () => new SosuError("spotify_refused", "Spotify said no. Try again later.", 502);

export async function login() {
  return ok(await db.from("spotify_login").select("refresh_token, access_token, access_expires_at, needs_reconnect").maybeSingle());
}

export async function connect(code: string, verifier: string, redirectUri: string) {
  // One try: a login code works only once.
  const reply = await tokenRequest(
    { grant_type: "authorization_code", code, code_verifier: verifier, redirect_uri: redirectUri },
    1,
  );
  if (reply?.status !== 200 || !reply.body?.refresh_token || !reply.body?.access_token) {
    throw new SosuError("login_failed", "The Spotify login did not work. Try logging in again.", 502);
  }
  ok(await db.from("spotify_login").upsert({
    id: true,
    refresh_token: reply.body.refresh_token,
    access_token: reply.body.access_token,
    access_expires_at: new Date(Date.now() + reply.body.expires_in * 1000).toISOString(),
    needs_reconnect: false,
    unreachable: false,
  }));
}

export async function accessToken(renewEvenIfFresh = false): Promise<string> {
  const row = await login();
  if (!row) throw new SosuError(CODE.connectSpotify, "Tomi has not connected Spotify yet.", 409);
  if (row.needs_reconnect) throw reconnectError();
  const fresh = row.access_token && Date.parse(row.access_expires_at) > Date.now() + 60_000;
  if (fresh && !renewEvenIfFresh) return row.access_token;

  const reply = await tokenRequest({ grant_type: "refresh_token", refresh_token: row.refresh_token }, TRIES);
  if (!reply) {
    ok(await db.rpc("mark_spotify_unreachable"));
    throw unreachable();
  }
  if (reply.status === 400 && reply.body?.error === "invalid_grant") {
    const died = ok(await db.rpc("mark_spotify_dead", { p_started_with: row.refresh_token }));
    if (died) throw reconnectError();
    return accessToken(); // the key was replaced while we waited: use the new one
  }
  if (reply.status !== 200 || !reply.body?.access_token) throw refused();

  ok(await db.rpc("save_spotify_renewal", {
    p_started_with: row.refresh_token,
    p_access_token: reply.body.access_token,
    p_expires_in: reply.body.expires_in,
    p_new_refresh_token: reply.body.refresh_token ?? null,
  }));
  return reply.body.access_token;
}

// One call to the Web API. Adding to the queue is never repeated: a lost reply could put a song in twice.
export async function spotify(method: "GET" | "POST" | "PUT" | "DELETE", path: string, body?: unknown): Promise<Reply> {
  const tries = method === "POST" ? 1 : TRIES;
  const call = async (token: string) =>
    send(API + path, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }, tries);

  let reply = await call(await accessToken());
  if (reply?.status === 401) reply = await call(await accessToken(true));
  if (!reply) {
    // A POST that got no answer may still have been done. The caller must not repeat it.
    if (method === "POST") throw new SosuError(CODE.spotifyNoAnswer, "Spotify did not answer.", 503);
    ok(await db.rpc("mark_spotify_unreachable"));
    throw unreachable();
  }
  if (reply.status === 401) throw refused();
  // The outage is over. Not checked: Spotify has already done what was asked, and throwing here would
  // make the caller think it had not. The next call clears it anyway.
  await db.from("spotify_login").update({ unreachable: false }).eq("unreachable", true);
  return reply;
}

// A look that may fail without consequences: one try, and no answer is not an outage.
export async function glance(path: string): Promise<Reply | null> {
  return await send(API + path, { method: "GET", headers: { Authorization: `Bearer ${await accessToken()}` } }, 1);
}

// For calls where anything but success is a failure.
export async function spotifyOk(method: "GET" | "POST" | "PUT" | "DELETE", path: string, body?: unknown): Promise<any> {
  const reply = await spotify(method, path, body);
  if (reply.status >= 300) throw refused();
  return reply.body;
}

// The same problem, worded for whoever is looking.
export function forPerson(error: unknown, person: Person): unknown {
  if (error instanceof SosuError && error.code === CODE.reconnectSpotify && person.service !== SERVICE.spotify) {
    return new SosuError(error.code, "Ask Tomi to reconnect Spotify.", error.status);
  }
  if (error instanceof SosuError && error.code === CODE.reconnectSpotify) {
    return new SosuError(error.code, "Spotify signed you out. Connect it again.", error.status);
  }
  return error;
}
