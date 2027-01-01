// Which of Tomi's devices plays, and starting it.
import { db, ok, SosuError } from "./http.ts";
import { spotify, spotifyOk } from "./spotify.ts";
import { CODE, HOLD_LOOKS_MS, QUEUE } from "./words.ts";

export const noDevice = () =>
  new SosuError(CODE.noDevice, "No device to play on. Open Spotify on Tomi's phone, then tap again.", 409);

// The phone before a computer: a laptop left open at home must not win over the phone in the car.
export async function chooseDevice(): Promise<{ id: string; name: string }> {
  const devices = ((await spotifyOk("GET", "/me/player/devices"))?.devices ?? []).filter((d: any) => d.id && !d.is_restricted);
  const device = devices.find((d: any) => d.type === "Smartphone" && d.is_active) ??
    devices.find((d: any) => d.type !== "Computer" && d.is_active) ??
    devices.find((d: any) => d.type === "Smartphone") ??
    devices.find((d: any) => d.is_active); // a computer only if it is the one in use and there is no phone
  if (!device) throw noDevice();
  return device;
}

// Starting something new empties Spotify's own queue, so after any new start the song handed to it has to
// go again.
export async function forgottenBySpotify(session: string) {
  ok(await db.from("queue_items").update({ status: QUEUE.waiting }).eq("session_id", session).eq("status", QUEUE.sent));
}

export const setShuffle = (on: boolean) => spotify("PUT", `/me/player/shuffle?state=${on}`);

// Between "play" and "shuffle" Spotify still has its old shuffle setting. A look then would put that on the
// button, so looks are ignored until the start is over. The hold runs out by itself if this dies half way.
// shuffle: only for a new session. An older one has it saved, and it may have been tapped since it was read.
export async function withoutLooks(session: string, start: () => Promise<void>, shuffle?: boolean) {
  const held = new Date(Date.now() + HOLD_LOOKS_MS).toISOString();
  ok(await db.from("sessions").update({ looked_at: held, ...(shuffle === undefined ? {} : { shuffle }) }).eq("id", session));
  try {
    await start();
  } finally {
    // only our own hold: a tap meanwhile may have set a newer one. Not worth failing a start that worked
    await db.from("sessions").update({ looked_at: new Date().toISOString() }).eq("id", session).eq("looked_at", held);
  }
}

// No body means "carry on from where you paused".
export async function play(deviceId: string, what?: object) {
  const start = () => spotify("PUT", `/me/player/play?device_id=${encodeURIComponent(deviceId)}`, what);
  let reply = await start();
  // An iPhone that is open but idle is listed yet will not start. Handing it the player first wakes it.
  if (reply.status === 404 && (await spotify("PUT", "/me/player", { device_ids: [deviceId], play: false })).status < 300) {
    await new Promise((done) => setTimeout(done, 700)); // Spotify takes a moment to move over
    reply = await start();
  }
  if (reply.status === 404) throw noDevice();
  if (reply.status >= 300) throw new SosuError("spotify_refused", "Spotify would not start the music.", 502);
  // The Mix must never just run out. Not worth failing a start that has already worked.
  await spotify("PUT", `/me/player/repeat?state=context&device_id=${encodeURIComponent(deviceId)}`).catch(() => {});
}
