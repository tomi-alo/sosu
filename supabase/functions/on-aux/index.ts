// "I'm on aux": pick Tomi's device, start a drive, play the Mix.
import { chooseDevice, play } from "../_shared/device.ts";
import { db, ok, requireMember, requirePerson, serve, SosuError } from "../_shared/http.ts";
import { ensurePlaylist, syncPlaylistInTurn } from "../_shared/playlist.ts";
import { forPerson, spotify } from "../_shared/spotify.ts";

serve(async (request, body) => {
  const person = await requirePerson(request);
  const mixId = await requireMember(person, body.mix_id);
  if (person.service !== "spotify") {
    throw new SosuError("not_allowed", "Only Tomi can start the music for now.", 403);
  }
  const answer = (drive: any, already: boolean) => ({ session_id: drive.id, device_name: drive.device_name, already });

  ok(await db.rpc("end_idle_sessions"));
  const running = ok(await db.from("sessions").select("id, device_name, started_at").eq("mix_id", mixId)
    .is("ended_at", null).maybeSingle());
  if (running) {
    try {
      // A drive only just claimed is still being started by the other tap.
      if (Date.now() - Date.parse(running.started_at) > 15_000) await startAgainIfSilent(mixId);
    } catch (error) {
      throw forPerson(error, person);
    }
    return answer(running, true);
  }

  const playable = ok(await db.from("mix_songs").select("id").eq("mix_id", mixId).eq("match_status", "matched").limit(1))!;
  if (!playable.length) throw new SosuError("empty_mix", "This Mix has no songs to play yet. Import some first.", 409);

  try {
    // With songs already in the Spotify copy there is something to play, so an import is not waited for.
    const sent = ok(await db.from("mix_songs").select("id").eq("mix_id", mixId).eq("sync_status", "sent").limit(1))!;
    try {
      if (!(await syncPlaylistInTurn(mixId, sent.length ? 1 : 20)) && !sent.length) {
        throw new SosuError("import_running", "An import is still running. Wait a moment.", 409);
      }
    } catch (error) {
      if (!sent.length || !(error instanceof SosuError)) throw error; // the new songs wait for the next sync
    }
    const playlist = await ensurePlaylist(mixId);
    const device = await chooseDevice();

    // The drive is claimed before playing, so two taps at once start the music only once.
    const drive: any = ok(await db.rpc("start_session", {
      p_mix: mixId, p_who: person.id, p_device_id: device.id, p_device_name: device.name,
    }));
    if (!drive.created) return answer(drive, true);
    try {
      await play(device.id, { context_uri: `spotify:playlist:${playlist}` });
    } catch (error) {
      ok(await db.from("sessions").update({ ended_at: new Date().toISOString() }).eq("id", drive.id));
      throw error;
    }
    // "End" may have been tapped while Spotify was still starting.
    if (ok(await db.from("sessions").select("ended_at").eq("id", drive.id).single())!.ended_at) {
      await spotify("PUT", "/me/player/pause");
      throw new SosuError("drive_ended", "The session was ended.", 409);
    }
    return answer(drive, false);
  } catch (error) {
    throw forPerson(error, person);
  }
});

// Tapping "I'm on aux" during a drive: if the music stopped, bring it back.
async function startAgainIfSilent(mixId: string) {
  const now = await spotify("GET", "/me/player");
  if (now.status === 200 && now.body?.is_playing) return;
  const device = await chooseDevice();
  const paused = now.status === 200 && now.body?.item;
  await play(device.id, paused ? undefined : { context_uri: `spotify:playlist:${await ensurePlaylist(mixId)}` });
}
