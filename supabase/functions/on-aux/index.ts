// "I'm on aux": pick Tomi's device, start a drive, play the Mix.
import { db, ok, requireMember, requirePerson, serve, SosuError } from "../_shared/http.ts";
import { ensurePlaylist, syncPlaylistInTurn } from "../_shared/playlist.ts";
import { forPerson, spotify, spotifyOk } from "../_shared/spotify.ts";

const noDevice = () => new SosuError("no_device", "No device to play on. Open Spotify on Tomi's phone, then tap again.", 409);

serve(async (request, body) => {
  const person = await requirePerson(request);
  const mixId = await requireMember(person, body.mix_id);
  if (person.service !== "spotify") {
    throw new SosuError("not_allowed", "Only Tomi can be on aux for now: the music plays through his Spotify.", 403);
  }
  const answer = (drive: any, already: boolean) => ({ session_id: drive.id, device_name: drive.device_name, already });

  ok(await db.rpc("end_idle_sessions"));
  const running = ok(await db.from("sessions").select("id, device_name").eq("mix_id", mixId).is("ended_at", null).maybeSingle());
  if (running) return answer(running, true);

  const playable = ok(await db.from("mix_songs").select("id").eq("mix_id", mixId).eq("match_status", "matched").limit(1))!;
  if (!playable.length) throw new SosuError("empty_mix", "This Mix has no songs to play yet. Import some first.", 409);

  try {
    if (!(await syncPlaylistInTurn(mixId))) {
      throw new SosuError("import_running", "An import is still running. Wait a moment.", 409);
    }
    const playlist = await ensurePlaylist(mixId);
    const devices = ((await spotifyOk("GET", "/me/player/devices"))?.devices ?? []).filter((d: any) => d.id && !d.is_restricted);
    // A computer left open at home must not win over the phone in the car.
    const device = devices.find((d: any) => d.is_active) ?? devices.find((d: any) => d.type === "Smartphone");
    if (!device) throw noDevice();

    // The drive is claimed before playing, so two taps at once start the music only once.
    const drive: any = ok(await db.rpc("start_session", {
      p_mix: mixId, p_who: person.id, p_device_id: device.id, p_device_name: device.name,
    }));
    if (!drive.created) return answer(drive, true);
    try {
      const played = await spotify("PUT", `/me/player/play?device_id=${encodeURIComponent(device.id)}`, {
        context_uri: `spotify:playlist:${playlist}`,
      });
      if (played.status === 404) throw noDevice();
      if (played.status >= 300) throw new SosuError("spotify_refused", "Spotify would not start the music.", 502);
    } catch (error) {
      ok(await db.from("sessions").update({ ended_at: new Date().toISOString() }).eq("id", drive.id));
      throw error;
    }
    return answer(drive, false);
  } catch (error) {
    throw forPerson(error, person);
  }
});
