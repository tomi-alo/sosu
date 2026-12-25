// One look at what Tomi's Spotify is doing. The database timer calls it while a drive is on.
import { db, ok, SosuError } from "./http.ts";
import { spotify } from "./spotify.ts";

export async function tick() {
  const drives = ok(await db.from("sessions").select("*").is("ended_at", null).eq("service", "spotify"))!;
  if (!drives.length) return { active: false };
  try {
    const lookedAt = new Date().toISOString();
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
        p_looked_at: lookedAt,
      }));
      // someone may have flipped it inside Spotify
      if (typeof playback?.shuffle_state === "boolean") {
        ok(await db.from("sessions").update({ shuffle: playback.shuffle_state }).eq("id", drive.id));
      }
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
  const release = async () =>
    ok(await db.from("queue_items").update({ status: "waiting" }).eq("id", item.id).eq("status", "sent"));
  try {
    const query = new URLSearchParams({ uri: `spotify:track:${item.spotify_track_id}` });
    if (deviceId) query.set("device_id", deviceId);
    const reply = await spotify("POST", `/me/player/queue?${query}`);
    if (reply.status === 400 || reply.status === 403) ok(await db.rpc("refuse_queue_item", { p_item: item.id }));
    else if (reply.status >= 300) await release(); // no device, or slow down: certainly not added
    else ok(await db.from("sessions").update({ lost_in_a_row: 0 }).eq("id", sessionId));
  } catch (error) {
    // With no answer it may be in Spotify's queue already, so it is never sent again.
    if (error instanceof SosuError && error.code === "spotify_no_answer") {
      ok(await db.rpc("lose_queue_item", { p_item: item.id }));
    } else await release();
    throw error;
  }
}
