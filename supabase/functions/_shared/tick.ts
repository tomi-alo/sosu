// One look at what Tomi's Spotify is doing. The database timer calls it while a drive is on.
import { db, ok, SosuError } from "./http.ts";
import { spotify } from "./spotify.ts";

export async function tick() {
  const drives = ok(await db.from("sessions").select("*").is("ended_at", null))!;
  if (!drives.length) return { active: false };
  try {
    const reply = await spotify("GET", "/me/player"); // 204, an empty reply, means nothing is on
    const playback = reply.status === 200 ? reply.body : null;
    for (const drive of drives) {
      ok(await db.from("sessions").update({
        is_playing: !!playback?.is_playing,
        ...(playback?.is_playing
          ? { last_activity_at: new Date().toISOString(), device_id: playback.device?.id, device_name: playback.device?.name }
          : {}),
      }).eq("id", drive.id));
    }
  } catch (error) {
    // Spotify down or signed out: nothing to see this time. The hour still counts.
    if (!(error instanceof SosuError)) throw error;
  } finally {
    ok(await db.rpc("end_idle_sessions"));
  }
  return { active: true };
}
