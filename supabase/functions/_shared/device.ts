// Which of Tomi's devices plays, and starting it.
import { SosuError } from "./http.ts";
import { spotify, spotifyOk } from "./spotify.ts";

export const noDevice = () =>
  new SosuError("no_device", "No device to play on. Open Spotify on Tomi's phone, then tap again.", 409);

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

// No body means "carry on from where you paused".
export async function play(deviceId: string, what?: object) {
  const reply = await spotify("PUT", `/me/player/play?device_id=${encodeURIComponent(deviceId)}`, what);
  if (reply.status === 404) throw noDevice();
  if (reply.status >= 300) throw new SosuError("spotify_refused", "Spotify would not start the music.", 502);
}
