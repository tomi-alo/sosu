// Pause, resume, next, previous, shuffle, "play this now" and ending the drive, for either of us.
// These act wherever the music already is, so a tap never moves it to another device.
import { forgottenBySpotify, chooseDevice, noDevice, play, setShuffle, withoutLooks } from "../_shared/device.ts";
import { db, ok, type Person, requireMember, requirePerson, serve, SosuError } from "../_shared/http.ts";
import { knownId } from "../_shared/known.ts";
import { ensurePlaylist, syncPlaylistInTurn, songsFrom } from "../_shared/playlist.ts";
import { forPerson, spotify } from "../_shared/spotify.ts";
import { startSaved, startShuffle } from "../_shared/start.ts";
import { tick } from "../_shared/tick.ts";
import { readTrack } from "../_shared/track.ts";
import { CODE, HER_PHONE_AWAKE_MS, MATCH, QUEUE, SERVICE, SETTLE_MS, SYNC, UUID } from "../_shared/words.ts";

const RESTART_AFTER_MS = 3000; // further in than this, "previous" starts the song again

type Drive = { id: string; mixId: string; currentTrack: string | null; progress: number | null; shuffle: boolean };

serve(async (request, body) => {
  const person = await requirePerson(request);
  const mixId = await requireMember(person, body.mix_id);
  if (!["pause", "resume", "next", "previous", "shuffle", "play", "seek", "end"].includes(body.action)) throw new SosuError("bad_request", "Do what?");

  // "End" looks before stale drives are closed: one the timer never closed may still be playing.
  if (body.action !== "end") ok(await db.rpc("end_idle_sessions"));
  // there is one speaker, so a tap reaches the live session even if it has moved to another Mix since the phone looked
  const row = ok(await db.from("sessions").select("id, mix_id, current_track_id, progress_ms, shuffle, service, epoch, looked_at, started_at, host_id")
    .is("ended_at", null).order("started_at", { ascending: false }).limit(1))![0];
  if (row) await requireMember(person, row.mix_id);
  if (body.action === "end") {
    // the one you were asked about is already over: the newer one is not yours to end
    if (row && body.session_id && body.session_id !== row.id) return { done: true, paused: true };
    if (row?.service === SERVICE.apple) {
      await close(row.id); // her phone sees it and stops
      return { done: true, paused: listening(row.looked_at) };
    }
    if (row) return { done: true, paused: await end(row.id) };
    // Tapped again right after a drive closed: the first pause may have failed, so try it, don't assume.
    const justEnded = ok(await db.from("sessions").select("id")
      .gt("ended_at", new Date(Date.now() - 60_000).toISOString()).limit(1))!.length;
    return { done: true, paused: justEnded ? await tryPause() : true };
  }
  if (!row) throw new SosuError("no_drive", "Nobody is on aux yet.", 409);
  const drive: Drive = { id: row.id, mixId: row.mix_id, currentTrack: row.current_track_id, progress: row.progress_ms, shuffle: row.shuffle };
  ok(await db.from("sessions").update({ last_activity_at: new Date().toISOString() }).eq("id", drive.id)); // a tap

  if (body.action === "seek" && !(Number.isInteger(body.position_ms) && body.position_ms >= 0 && typeof body.track_id === "string")) {
    throw new SosuError("bad_request", "Jump to where?");
  }

  // He started music himself while he was away. The phone cannot tell: its last look can be 10 seconds old.
  if (body.action === "play" && body.woken === true && row.service === SERVICE.spotify) {
    const now = await nowPlaying().catch((error) => { throw forPerson(error, person); });
    if (now?.is_playing) return { done: true, left_alone: true };
  }

  // a song from another Mix takes the drive there
  if (body.action === "play" && body.song_id) drive.mixId = await mixOf(person, drive, body.song_id);
  if (row.service === SERVICE.apple) {
    const reply = await forHerPhone(drive, body);
    // Shuffle is saved on the session, so it is not lost. A tap waits 30 seconds at most. A session just
    // started has had no report yet, so it counts from its start.
    const asleep = body.action !== "shuffle" && person.id !== row.host_id && !listening(row.looked_at ?? row.started_at);
    return asleep ? { ...reply, warning: "Her phone is asleep. Open sosu on it." } : reply;
  }

  try {
    if (body.action === "pause") await pause();
    else if (body.action === "resume") await resume(drive, body.woken === true);
    else if (body.action === "next") await next(drive);
    else if (body.action === "previous") await previous(drive);
    else if (body.action === "shuffle") await shuffle(drive, body.on);
    else if (body.action === "seek") await seek(drive, body.track_id, body.position_ms);
    else await playNow(drive, body);
    // "End" or "Take over" may have been tapped while this was on its way to Spotify.
    if (!["pause", "shuffle"].includes(body.action)) {
      const after = ok(await db.from("sessions").select("ended_at, epoch").eq("id", drive.id).single())!;
      if (after.ended_at || after.epoch !== row.epoch) {
        await pause();
        throw new SosuError("drive_ended", after.ended_at ? "The session was ended." : "The other phone took over.", 409);
      }
    }
    return { done: true };
  } catch (error) {
    throw forPerson(error, person);
  }
});

// Her phone reports every second while it can hear us. Longer than this and it is asleep or out of signal.
const listening = (lookedAt: string | null) => !!lookedAt && Date.now() - Date.parse(lookedAt) < HER_PHONE_AWAKE_MS;

async function nowPlaying() {
  const reply = await spotify("GET", "/me/player");
  return reply.status === 200 ? reply.body : null;
}

// What is on, under the ID sosu knows it by.
async function onNow(drive: Drive) {
  const now = await nowPlaying();
  if (now?.item?.id) now.item.id = await knownId(drive.id, drive.mixId, now.item) ?? now.item.id;
  return now;
}

const refused = () => new SosuError("spotify_refused", "Spotify would not do that.", 502);

async function pause() {
  const reply = await spotify("PUT", "/me/player/pause");
  if (reply.status === 404) throw noDevice();
  // Spotify answers 403 to "pause" when already paused. That is what was wanted.
  if (reply.status === 403 && (await nowPlaying())?.is_playing === false) return;
  if (reply.status >= 300) throw refused();
}

// The drive ends even if Spotify will not answer: a drive left open would let songs into Tomi's music.
async function end(session: string) {
  // Closed first: pausing can take a while, and the timer must not hand over a song meanwhile.
  await close(session);
  return tryPause();
}

async function close(session: string) {
  ok(await db.from("sessions").update({ ended_at: new Date().toISOString(), is_playing: false }).eq("id", session));
}

async function mixOf(person: Person, drive: Drive, songId: unknown) {
  if (typeof songId !== "string" || !UUID.test(songId)) return drive.mixId; // playNow says why
  const song = ok(await db.from("mix_songs").select("mix_id").eq("id", songId).maybeSingle());
  if (!song || song.mix_id === drive.mixId) return drive.mixId;
  // a Mix that is not yours is left for the check below to refuse
  const mixId = await requireMember(person, song.mix_id).catch(() => null);
  if (!mixId) return drive.mixId;
  ok(await db.rpc("move_drive", { p_session: drive.id, p_mix: mixId }));
  return mixId;
}

// Apple has no remote control, so a tap is left for her phone to pick up.
async function forHerPhone(drive: Drive, body: any) {
  if (body.action === "shuffle") {
    if (typeof body.on !== "boolean") throw new SosuError("bad_request", "Shuffle on or off?");
    ok(await db.from("sessions").update({ shuffle: body.on }).eq("id", drive.id));
    return { done: true };
  }
  let trackId: string | null = null;
  let itemId: string | null = null;
  const positionMs: number | null = body.action === "seek" ? body.position_ms : null;
  if (body.action === "seek") trackId = body.track_id;
  if (body.action === "play") {
    if (body.item_id) {
      const item = ok(await db.from("queue_items").select("id, spotify_track_id").eq("id", body.item_id).eq("session_id", drive.id).maybeSingle());
      if (!item) throw new SosuError("bad_request", "That song is not in the queue.");
      [trackId, itemId] = [item.spotify_track_id, item.id];
    } else if (body.song_id) {
      const song = ok(await db.from("mix_songs").select("spotify_track_id").eq("id", body.song_id).eq("mix_id", drive.mixId).is("removed_at", null).maybeSingle());
      if (!song) throw new SosuError("bad_request", "That song cannot be played from this Mix.");
      trackId = song.spotify_track_id;
    } else trackId = readTrack(body.track).spotify_track_id;
  }
  ok(await db.from("host_commands").insert({ session_id: drive.id, action: body.action, track_id: trackId, item_id: itemId, position_ms: positionMs }));
  return { done: true };
}

async function tryPause() {
  try {
    await pause();
    return true;
  } catch {
    return false;
  }
}

// For a Spotify that was only just opened: it has a shuffle setting of its own.
const withShuffle = (drive: Drive, start: () => Promise<void>) =>
  withoutLooks(drive.id, async () => {
    await start();
    await startShuffle(drive.id);
  });

// woken: the app's own try after Spotify had to be opened, which can come up with some other song loaded.
// Never for an ordinary play: the saved song can be 10 seconds behind, and a tap must not jump back to it.
async function resume(drive: Drive, woken: boolean) {
  const now = woken ? await onNow(drive) : await nowPlaying();
  if (now?.is_playing) return;
  const device = now?.device?.id ? now.device : await chooseDevice();
  const another = woken && drive.currentTrack && now?.item?.id !== drive.currentTrack;
  const carryOn = () => play(device.id);
  if (now?.item && !another) return await (woken ? withShuffle(drive, carryOn) : carryOn());
  await startSaved(drive.mixId, { id: drive.id, current_track_id: drive.currentTrack, progress_ms: drive.progress, shuffle: drive.shuffle }, device);
}

async function next(drive: Drive) {
  if (!ok(await db.rpc("claim_skip", { p_session: drive.id }))) return; // the other tap is doing it
  await tick(); // a song queued a second ago must be in Spotify's queue first
  await new Promise((done) => setTimeout(done, 300)); // Spotify may not take two requests in order
  const reply = await spotify("POST", "/me/player/next");
  if (reply.status < 300) {
    // from paused it plays too: 403 is Spotify saying it already is, and a skip that worked is not undone by this
    await spotify("PUT", "/me/player/play").catch(() => {});
    return;
  }
  // Certainly not skipped, so the next tap must not be taken for a double tap.
  ok(await db.from("sessions").update({ skipped_at: null }).eq("id", drive.id));
  throw reply.status === 404 ? noDevice() : refused();
}

async function shuffle(drive: Drive, on: unknown) {
  if (typeof on !== "boolean") throw new SosuError("bad_request", "Shuffle on or off?");
  const reply = await setShuffle(on);
  // Spotify has nothing on yet, but a start is on its way and sends what is saved here
  const starting = async () => Date.parse(ok(await db.from("sessions").select("looked_at").eq("id", drive.id).single())!.looked_at) > Date.now();
  if (reply.status >= 300 && !(reply.status === 404 && await starting())) throw reply.status === 404 ? noDevice() : refused();
  ok(await db.from("sessions").update({ shuffle: on }).eq("id", drive.id));
}

// The song may have changed while your finger was down, and the next one must not be jumped into.
async function seek(drive: Drive, trackId: string, ms: number) {
  const now = await onNow(drive);
  if (!now?.item) throw noDevice();
  if (now.item.id !== trackId) return;
  const reply = await spotify("PUT", `/me/player/seek?position_ms=${ms}`);
  if (reply.status >= 300) throw reply.status === 404 ? noDevice() : refused();
  // looks already on their way report the old place, so they are ignored
  ok(await db.from("sessions").update({ progress_ms: ms, looked_at: new Date(Date.now() + SETTLE_MS).toISOString() }).eq("id", drive.id));
}

// sosu's own history, not Spotify's "previous", which knows nothing about the queue.
async function previous(drive: Drive) {
  const now = await onNow(drive);
  if (!now?.item) throw noDevice();
  const plays = ok(await db.from("session_plays").select("id, spotify_track_id, queue_item_id").eq("session_id", drive.id)
    .order("id", { ascending: false }).limit(50))!;
  const before = plays.find((p) => p.spotify_track_id !== now.item.id);
  if (!before || now.progress_ms > RESTART_AFTER_MS) {
    const reply = await spotify("PUT", "/me/player/seek?position_ms=0");
    if (reply.status >= 300) throw reply.status === 404 ? noDevice() : refused();
    ok(await db.from("sessions").update({ progress_ms: 0 }).eq("id", drive.id));
    return;
  }
  await play(now.device.id, await playRequest(drive, before.spotify_track_id));
  await forgottenBySpotify(drive.id); // before the places are worked out below

  // The song we are leaving goes back to the front of the queue if it came from there, so it is not lost.
  const left = plays.find((p) => p.id > before.id && p.spotify_track_id === now.item.id)?.queue_item_id;
  if (left) {
    const first = ok(await db.from("queue_items").select("position").eq("session_id", drive.id).eq("status", QUEUE.waiting)
      .order("position").limit(1))![0]?.position;
    ok(await db.from("queue_items").update({ status: QUEUE.waiting, ...(first === undefined ? {} : { position: first - 1 }) })
      .eq("id", left).eq("status", QUEUE.played));
  }
  ok(await db.from("session_plays").delete().eq("session_id", drive.id).gt("id", before.id));
  await jumpedTo(drive, before.spotify_track_id);
}

// Written down as already seen, so the timer does not count our own jump as "another song started".
async function jumpedTo(drive: Drive, trackId: string) {
  await forgottenBySpotify(drive.id);
  ok(await db.from("sessions").update({
    current_track_id: trackId,
    progress_ms: 0,
    is_playing: true,
    looked_at: new Date(Date.now() + SETTLE_MS).toISOString(),
  }).eq("id", drive.id));
}

async function playNow(drive: Drive, body: any) {
  if ([body.item_id, body.song_id, body.track].filter(Boolean).length !== 1) {
    throw new SosuError("bad_request", "Play which song?");
  }
  const isId = (v: unknown) => typeof v === "string" && UUID.test(v);
  const held = ok(await db.from("queue_items").select("id, spotify_track_id").eq("session_id", drive.id)
    .eq("status", QUEUE.sent).maybeSingle());
  let trackId: string;
  let item: { id: string; status: string } | null = null;

  if (body.item_id) {
    const found = isId(body.item_id) && ok(await db.from("queue_items").select("id, status, spotify_track_id")
      .eq("id", body.item_id).eq("session_id", drive.id).in("status", [QUEUE.waiting, QUEUE.sent]).maybeSingle());
    if (!found) throw new SosuError("bad_request", "That song is not in the queue.");
    item = found;
    trackId = found.spotify_track_id;
  } else if (body.song_id) {
    const song = isId(body.song_id) && ok(await db.from("mix_songs").select("spotify_track_id").eq("id", body.song_id)
      .eq("mix_id", drive.mixId).eq("match_status", MATCH.matched).is("removed_at", null).maybeSingle());
    if (!song) throw new SosuError("bad_request", "That song cannot be played from this Mix.");
    trackId = song.spotify_track_id;
    await syncPlaylistInTurn(drive.mixId, 1); // not waited for: a song not in the copy yet still plays
  } else {
    trackId = readTrack(body.track).spotify_track_id;
  }

  // The song Spotify is holding is played like any other: the new start empties Spotify's queue, so it
  // cannot play twice, and skipping to it would land on the wrong song if Spotify no longer had it.
  if (held?.spotify_track_id === trackId) {
    // It may have started since the timer last looked. Then it is already what was asked for.
    const now = await onNow(drive);
    if (now?.item?.id === trackId) {
      const carryOn = () => play(now.device.id);
      if (!now.is_playing) await (body.woken === true ? withShuffle(drive, carryOn) : carryOn());
      return;
    }
    item ??= { id: held!.id, status: QUEUE.sent };
  }

  // Taken out of the queue before playing, so the timer cannot hand it over at the same moment.
  if (item && !ok(await db.from("queue_items").update({ status: QUEUE.played }).eq("id", item.id).eq("status", item.status).select("id"))!.length) {
    // the timer moved it on a moment ago: the same song is still what was asked for
    ok(await db.from("queue_items").update({ status: QUEUE.played }).eq("id", item.id));
  }

  let asked = false;
  try {
    const what = await playRequest(drive, trackId);
    const now = await nowPlaying();
    const device = now?.device?.id ?? (await chooseDevice()).id;
    asked = true;
    const start = () => play(device, what);
    await (body.woken === true || !now?.item ? withShuffle(drive, start) : start());
  } catch (error) {
    // No answer to "play" may still mean it played. Such a song is never sent again, only shown as unconfirmed.
    const lost = asked && error instanceof SosuError && error.code === CODE.spotifyUnreachable;
    // It may have played and emptied Spotify's queue, so the held song is in doubt too.
    if (lost) ok(await db.from("queue_items").update({ status: QUEUE.unconfirmed }).eq("session_id", drive.id).eq("status", QUEUE.sent));
    if (item) {
      const back = await db.from("queue_items").update({ status: lost ? QUEUE.unconfirmed : item.status }).eq("id", item.id);
      // only one song can be held: if the timer has handed over another since, this one waits
      if (back.error) ok(await db.from("queue_items").update({ status: QUEUE.waiting }).eq("id", item.id));
    }
    throw error;
  }
  await jumpedTo(drive, trackId);
}

// A song of the Mix starts the Mix from there. Any other song is followed by the rest of the Mix.
async function playRequest(drive: Drive, trackId: string) {
  const mix = ok(await db.from("mix_songs").select("spotify_track_id").eq("mix_id", drive.mixId)
    .eq("match_status", MATCH.matched).eq("sync_status", SYNC.sent).is("removed_at", null).order("position"))!.map((s) => s.spotify_track_id as string);
  const uri = (id: string) => `spotify:track:${id}`;
  if (mix.includes(trackId)) {
    return { context_uri: `spotify:playlist:${await ensurePlaylist(drive.mixId)}`, offset: { uri: uri(trackId) } };
  }
  const rest = (await songsFrom(drive.mixId, drive.currentTrack)).slice(0, 49);
  return { uris: [trackId, ...rest].map(uri) };
}
