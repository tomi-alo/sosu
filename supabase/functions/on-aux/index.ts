// "I'm on aux": pick Tomi's device, start a drive, play the Mix.
import { knownId } from "../_shared/known.ts";
import { chooseDevice, forgottenBySpotify, play, setShuffle, withoutLooks } from "../_shared/device.ts";
import { db, ok, type Person, requireMember, requirePerson, serve, SosuError } from "../_shared/http.ts";
import { ensurePlaylist, songsFrom, syncPlaylistInTurn } from "../_shared/playlist.ts";
import { forPerson, spotify } from "../_shared/spotify.ts";
import { CODE, HER_PHONE_AWAKE_MS, MATCH, SERVICE, SETTLE_MS, SYNC, UUID } from "../_shared/words.ts";

serve(async (request, body) => {
  const person = await requirePerson(request);
  const mixId = await requireMember(person, body.mix_id);
  const answer = (drive: any, already: boolean) => ({ session_id: drive.id, device_name: drive.device_name, already });

  ok(await db.rpc("end_idle_sessions"));
  const taken = () => new SosuError("taken", "The other phone just started a session.", 409);
  const liveNow = async () => ok(await db.from("sessions")
    .select("id, mix_id, device_name, device_id, started_at, host_id, service, epoch, current_track_id, progress_ms, looked_at, shuffle")
    .is("ended_at", null).order("started_at", { ascending: false }).limit(1))![0];
  // looked at again right before claiming: getting Spotify ready is slow, and they may have started meanwhile
  const claim = async (args: object) => {
    const now = await liveNow();
    if (now && now.host_id !== person.id) throw taken();
    const drive: any = ok(await db.rpc("start_session", { p_mix: mixId, p_who: person.id, ...args }));
    if (!drive.created && drive.host_id !== person.id) throw taken();
    return drive;
  };
  // there is one speaker, so look for the live session on any Mix: the phone's Mix may be out of date
  const live = await liveNow();
  const theirs = !!live && live.host_id !== person.id;
  if (body.take_over === true && !live) throw new SosuError("drive_ended", "That session has ended.", 409);
  if (body.take_over !== true && theirs) throw taken();
  const running = live && (body.take_over === true || live.mix_id === mixId) ? live : null;
  if (running && body.take_over === true && theirs) {
    try {
      await requireMember(person, running.mix_id);
      const stillPlaying = await takeOver(person, running.mix_id, running);
      return {
        session_id: running.id, device_name: running.device_name, already: true,
        ...(stillPlaying ? { warning: "The other phone may still be playing. Pause it there." } : {}),
      };
    } catch (error) {
      throw forPerson(error, person);
    }
  }
  if (running) {
    if (running.host_id !== person.id || running.service !== SERVICE.spotify) return answer(running, true);
    try {
      // A drive only just claimed is still being started by the other tap.
      // no device yet means a take over that Spotify never started
      if (!running.device_id) await playSaved(running.mix_id, running, await chooseDevice());
      else if (Date.now() - Date.parse(running.started_at) > 15_000) await startAgainIfSilent(running.mix_id, running);
    } catch (error) {
      throw forPerson(error, person);
    }
    return answer(running, true);
  }

  const playable = ok(await db.from("mix_songs").select("id").eq("mix_id", mixId).eq("match_status", MATCH.matched).is("removed_at", null).limit(1))!;
  if (!playable.length) throw new SosuError("empty_mix", "This Mix has no songs to play yet. Import some first.", 409);

  // the song that was tapped to start the session, if one was
  let first: string | undefined;
  if (body.song_id !== undefined) {
    const song = typeof body.song_id === "string" && UUID.test(body.song_id) && ok(await db.from("mix_songs").select("spotify_track_id")
      .eq("id", body.song_id).eq("mix_id", mixId).eq("match_status", MATCH.matched).is("removed_at", null).maybeSingle());
    if (!song) throw new SosuError("bad_request", "That song cannot be played from this Mix.");
    first = song.spotify_track_id as string;
  }
  // said back, so the app knows not to ask for the song a second time
  const started = (drive: any) => ({ ...answer(drive, false), ...(first ? { started_song: true } : {}) });

  // her phone plays the music itself, so there is nothing to start from here
  if (person.service === SERVICE.apple) {
    const drive = await claim({ p_device_name: "her iPhone" });
    if (!drive.created) return answer(drive, true);
    ok(await db.from("sessions").update({ shuffle: body.shuffle === true, ...(first ? { current_track_id: first } : {}) })
      .eq("id", drive.id));
    return started(drive);
  }

  try {
    // With songs already in the Spotify copy there is something to play, so an import is not waited for.
    const sent = ok(await db.from("mix_songs").select("id").eq("mix_id", mixId).eq("sync_status", SYNC.sent).is("removed_at", null).limit(1))!;
    try {
      if (!(await syncPlaylistInTurn(mixId, sent.length ? 1 : 20)) && !sent.length) {
        throw new SosuError(CODE.importRunning, "An import is still running. Wait a moment.", 409);
      }
    } catch (error) {
      if (!sent.length || !(error instanceof SosuError)) throw error; // the new songs wait for the next sync
    }
    const playlist = await ensurePlaylist(mixId);
    const device = await chooseDevice();

    const shuffle = body.shuffle === true;
    const context_uri = `spotify:playlist:${playlist}`;
    const what = first ? await startingAt(mixId, context_uri, first) : { context_uri, ...(shuffle ? await anySong(mixId) : {}) };

    // The drive is claimed before playing, so two taps at once start the music only once.
    const drive = await claim({ p_device_id: device.id, p_device_name: device.name });
    if (!drive.created) return answer(drive, true);
    try {
      await withoutLooks(drive.id, shuffle, async () => {
        await play(device.id, what);
        await forgottenBySpotify(drive.id); // something queued while it was starting
        await startShuffle(drive.id, shuffle);
      });
    } catch (error) {
      ok(await db.from("sessions").update({ ended_at: new Date().toISOString() }).eq("id", drive.id));
      throw error;
    }
    // "End" may have been tapped while Spotify was still starting.
    if (ok(await db.from("sessions").select("ended_at").eq("id", drive.id).single())!.ended_at) {
      await spotify("PUT", "/me/player/pause");
      throw new SosuError("drive_ended", "The session was ended.", 409);
    }
    // written down as already seen, as a jump in "player" is
    if (first) {
      ok(await db.from("sessions").update({
        current_track_id: first, progress_ms: 0, is_playing: true, looked_at: new Date(Date.now() + SETTLE_MS).toISOString(),
      }).eq("id", drive.id));
    }
    return started(drive);
  } catch (error) {
    throw forPerson(error, person);
  }
});

// The same song, from the same place, on the other phone. True = the old phone may not have stopped.
async function takeOver(person: Person, mixId: string, drive: any): Promise<boolean> {
  const claim = async (device: string) => {
    if (!ok(await db.rpc("take_over", { p_session: drive.id, p_who: person.id, p_epoch: drive.epoch, p_device_name: device }))) {
      throw new SosuError("taken", "The session changed just now. Try again.", 409);
    }
  };
  if (person.service === SERVICE.apple) {
    // where his Spotify has got to, then stop it. Spotify being unreachable must not keep her from taking over
    const now = await spotify("GET", "/me/player").catch(() => null);
    if (now?.status === 200 && now.body?.item) {
      const current_track_id = await knownId(drive.id, drive.mix_id, now.body.item) ?? now.body.item.id;
      ok(await db.from("sessions").update({ current_track_id, progress_ms: now.body.progress_ms }).eq("id", drive.id));
    }
    await claim("her iPhone");
    // 403 is Spotify's answer to "pause" when already paused, 404 that nothing is on
    return await spotify("PUT", "/me/player/pause").then((r) => r.status >= 300 && r.status !== 403 && r.status !== 404, () => true);
  }
  const device = await chooseDevice();
  await claim(device.name); // claimed first, so her phone hears "stop" no later than his starts
  try {
    await playSaved(mixId, drive, device);
  } catch (error) {
    // the session is his already and her phone has stopped, so say how to get the music back
    if (!(error instanceof SosuError) || error.code === CODE.noDevice || error.code === CODE.reconnectSpotify) throw error;
    throw new SosuError(error.code, "Spotify did not start. Tap a song to start it here.", error.status);
  }
  return !drive.looked_at || Date.now() - Date.parse(drive.looked_at) > HER_PHONE_AWAKE_MS; // her phone was not listening
}

async function playSaved(mixId: string, drive: any, device: { id: string; name: string }) {
  // With songs already in the Spotify copy there is something to play, so an import is not waited for.
  const copied = ok(await db.from("mix_songs").select("id").eq("mix_id", mixId).eq("sync_status", SYNC.sent).is("removed_at", null).limit(1))!;
  await syncPlaylistInTurn(mixId, copied.length ? 1 : 20);
  const track = drive.current_track_id as string | null;
  const context_uri = `spotify:playlist:${await ensurePlaylist(mixId)}`;
  const what = track ? await startingAt(mixId, context_uri, track, drive.progress_ms ?? 0)
    : { context_uri, ...(drive.shuffle ? await anySong(mixId) : {}) };
  await withoutLooks(drive.id, drive.shuffle, async () => {
    await play(device.id, what);
    await forgottenBySpotify(drive.id);
    ok(await db.from("sessions").update({ device_id: device.id, device_name: device.name }).eq("id", drive.id));
    await startShuffle(drive.id, drive.shuffle);
  });
}

// The Mix from that song on. One that is not in the Spotify copy yet is followed by the rest of the Mix.
async function startingAt(mixId: string, context_uri: string, track: string, position_ms?: number) {
  const sent = ok(await db.from("mix_songs").select("spotify_track_id").eq("mix_id", mixId).eq("sync_status", SYNC.sent).is("removed_at", null).order("position"))!
    .map((s) => s.spotify_track_id as string);
  const uri = (id: string) => `spotify:track:${id}`;
  const from = position_ms === undefined ? {} : { position_ms };
  if (sent.includes(track)) return { context_uri, offset: { uri: uri(track) }, ...from };
  return { uris: [track, ...(await songsFrom(mixId, track)).slice(0, 49)].map(uri), ...from };
}

const random = () => Number(Deno.env.get("SHUFFLE_PICK") ?? Math.random()); // set only by the tests

// A shuffled drive starts anywhere in the Mix, not always at its first song.
async function anySong(mixId: string) {
  const sent = ok(await db.from("mix_songs").select("spotify_track_id").eq("mix_id", mixId).eq("sync_status", SYNC.sent).is("removed_at", null).order("position"))!;
  if (!sent.length) return {};
  return { offset: { uri: `spotify:track:${sent[Math.floor(random() * sent.length)].spotify_track_id}` } };
}

// Always sent, on or off, so Spotify's own leftover setting never decides the order. Never worth stopping the music.
async function startShuffle(session: string, on: boolean) {
  try {
    if ((await setShuffle(on)).status < 300) ok(await db.from("sessions").update({ shuffle: on }).eq("id", session));
  } catch {
    // the next look at Spotify reports what it really is
  }
}

// Tapping "I'm on aux" during a drive: if the music stopped, bring it back.
async function startAgainIfSilent(mixId: string, drive: any) {
  const now = await spotify("GET", "/me/player");
  if (now.status === 200 && now.body?.is_playing) return;
  const device = await chooseDevice();
  const paused = now.status === 200 && now.body?.item;
  if (paused) return await play(device.id);
  const context_uri = `spotify:playlist:${await ensurePlaylist(mixId)}`;
  const what = { context_uri, ...(drive.shuffle ? await anySong(mixId) : {}) };
  await withoutLooks(drive.id, drive.shuffle, async () => {
    await play(device.id, what);
    await forgottenBySpotify(drive.id);
    await startShuffle(drive.id, drive.shuffle);
  });
}
