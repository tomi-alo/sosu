// One look at what Tomi's Spotify is doing. The database timer calls it while a drive is on.
import { db, ok, SosuError } from "./http.ts";
import { knownId } from "./known.ts";
import { glance, spotify } from "./spotify.ts";
import { CODE, QUEUE, SERVICE } from "./words.ts";

// "off" = only write down what a resend would have fixed, until real Spotify has been seen to answer right.
const RESEND = Deno.env.get("QUEUE_RESEND") === "on";

// Only the timer checks on the held song: its looks are 10 seconds apart, an app's can be 1 apart.
export async function tick(fromTimer = false) {
  const drives = ok(await db.from("sessions").select("*").is("ended_at", null).eq("service", SERVICE.spotify))!;
  if (!drives.length) return { active: false };
  try {
    const lookedAt = new Date().toISOString();
    const reply = await spotify("GET", "/me/player"); // 204, an empty reply, means nothing is on
    const playback = reply.status === 200 ? reply.body : null;
    for (const drive of drives) {
      const item = playback?.item;
      const known = item?.id ? await knownId(drive.id, drive.mix_id, item) : null;
      ok(await db.rpc("observe_playback", {
        p_session: drive.id,
        p_playing: !!playback?.is_playing && !!playback.item,
        p_track: known ?? item?.id ?? null,
        p_progress: playback?.progress_ms ?? 0,
        p_device_id: playback?.device?.id ?? null,
        p_device_name: playback?.device?.name ?? null,
        p_looked_at: lookedAt,
      }));
      if (item?.id) {
        const outside = known ? null
          : { trackId: item.id, title: item.name ?? null, artist: item.artists?.[0]?.name ?? null, image: item.album?.images?.[0]?.url ?? null };
        ok(await db.from("sessions").update({ outside }).eq("id", drive.id));
      }
      // Someone may have flipped it inside Spotify. Only while it plays: just opened, it has a setting of its own
      // that says nothing about the session. A look that was too old for the song above is too old for this.
      if (item && playback.is_playing && typeof playback.shuffle_state === "boolean") {
        ok(await db.from("sessions").update({ shuffle: playback.shuffle_state }).eq("id", drive.id).lte("looked_at", lookedAt));
      }
      if (!playback) continue;
      // paused or on repeat, its list has not been seen to be right, and a wrong one means a double play
      if (fromTimer && playback.is_playing && playback.repeat_state !== "track") await check(drive.id, playback);
      await handOff(drive.id, playback);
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
async function handOff(sessionId: string, playback: any) {
  const item: any = ok(await db.rpc("claim_next", { p_session: sessionId }));
  if (item) await give(item, sessionId, playback);
}

// A note for later. Losing one must never stop the music.
async function note(sessionId: string, itemId: string, event: string, detail: object) {
  await db.from("queue_events").insert({ session_id: sessionId, item_id: itemId, event, detail });
}

async function give(item: any, sessionId: string, playback: any) {
  const release = async () =>
    ok(await db.from("queue_items").update({ status: QUEUE.waiting }).eq("id", item.id).eq("status", QUEUE.sent));
  let accepted = false;
  try {
    // until Spotify answers there is nothing to check for
    ok(await db.from("queue_items").update({ handed_at: null, seen_at: null, missing_at: null }).eq("id", item.id));
    const query = new URLSearchParams({ uri: `spotify:track:${item.spotify_track_id}` });
    if (playback.device?.id) query.set("device_id", playback.device.id);
    const reply = await spotify("POST", `/me/player/queue?${query}`);
    await note(sessionId, item.id, "handed", {
      status: reply.status, during: playback.item?.id ?? null, progress_ms: playback.progress_ms ?? 0, playing: !!playback.is_playing,
    });
    if (reply.status === 400 || reply.status === 403) ok(await db.rpc("refuse_queue_item", { p_item: item.id }));
    else if (reply.status >= 300) await release(); // no device, or slow down: certainly not added
    else {
      accepted = true;
      ok(await db.from("queue_items").update({ handed_at: new Date().toISOString() }).eq("id", item.id));
      ok(await db.from("sessions").update({ lost_in_a_row: 0 }).eq("id", sessionId));
    }
  } catch (error) {
    if (accepted) throw error; // Spotify has it: releasing it would send it twice
    // With no answer it may be in Spotify's queue already, so it is never sent again.
    if (error instanceof SosuError && error.code === CODE.spotifyNoAnswer) {
      ok(await db.rpc("lose_queue_item", { p_item: item.id }));
    } else await release();
    throw error;
  }
}

// "Spotify said OK" is not "Spotify has it": look for the held song, and hand it over once more if it is gone.
async function check(sessionId: string, playback: any) {
  const item: any = ok(await db.from("queue_items").select("*").eq("session_id", sessionId).eq("status", QUEUE.sent)
    .not("handed_at", "is", null).maybeSingle());
  if (!item) return;
  const drive: any = ok(await db.from("sessions").select("current_track_id, changes_since_sent").eq("id", sessionId).single());
  const reply = await glance("/me/player/queue");
  const current = reply?.body?.currently_playing;
  const list: any[] = reply?.body?.queue ?? [];
  // no answer, or an empty one, means "don't know", never "missing"
  if (reply?.status !== 200 || !current?.id || !list.length) {
    return await note(sessionId, item.id, "check_failed", { status: reply?.status ?? null });
  }
  // Spotify can swap a song for another copy of itself, under another ID
  const isIt = (t: any) =>
    t?.id === item.spotify_track_id || t?.linked_from?.id === item.spotify_track_id ||
    (t?.name?.toLowerCase() === item.title.toLowerCase() && t?.artists?.[0]?.name?.toLowerCase() === item.artist.split(",")[0].toLowerCase());
  const at = [current, ...list].findIndex(isIt);
  if (at >= 0) {
    if (!item.seen_at || item.missing_at) {
      await note(sessionId, item.id, "seen", { place: at });
      ok(await db.from("queue_items").update({ seen_at: new Date().toISOString(), missing_at: null }).eq("id", item.id));
    }
    return;
  }
  // after a song change it may have been played or skipped: that is the two-song rule's job
  if (drive.changes_since_sent !== 0 || current.id !== drive.current_track_id) return;
  const verdict = ok(await db.rpc("note_missing", { p_item: item.id, p_handed_at: item.handed_at, p_resend: RESEND })) as unknown as string;
  if (verdict === "wait" || verdict === "stale") return;
  await note(sessionId, item.id, verdict, { during: current.id });
  if (verdict === "resend") await give(item, sessionId, playback);
}
