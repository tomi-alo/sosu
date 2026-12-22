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
      ok(await db.rpc("observe_playback", {
        p_session: drive.id,
        p_playing: !!playback?.is_playing && !!playback.item,
        p_track: playback?.item?.id ?? null,
        p_progress: playback?.progress_ms ?? 0,
        p_device_id: playback?.device?.id ?? null,
        p_device_name: playback?.device?.name ?? null,
      }));
      if (playback) await handOff(drive.id, playback.device?.id);
    }
  } catch (error) {
    // Spotify down or signed out: nothing to see this time. The hour still counts.
    if (!(error instanceof SosuError)) throw error;
  } finally {
    ok(await db.rpc("end_idle_sessions"));
  }
  return { active: true };
}

// Gives Spotify the next queued song, if it is not already holding one of ours.
async function handOff(sessionId: string, deviceId?: string) {
  const item: any = ok(await db.rpc("claim_next", { p_session: sessionId }));
  if (!item) return;
  const release = async () => ok(await db.from("queue_items").update({ status: "waiting" }).eq("id", item.id));
  try {
    const query = new URLSearchParams({ uri: `spotify:track:${item.spotify_track_id}` });
    if (deviceId) query.set("device_id", deviceId);
    const reply = await spotify("POST", `/me/player/queue?${query}`);
    if (reply.status >= 300) await release();
  } catch (error) {
    await release();
    throw error;
  }
}
