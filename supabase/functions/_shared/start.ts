// Starting the music: where in the Mix, and with shuffle as you had it. For "I'm on aux" and for "player".
import { forgottenBySpotify, play, setShuffle, withoutLooks } from "./device.ts";
import { db, ok } from "./http.ts";
import { ensurePlaylist, songsFrom } from "./playlist.ts";
import { SYNC } from "./words.ts";

type Saved = { id: string; current_track_id: string | null; progress_ms: number | null; shuffle: boolean };

// The session's own song from where it stopped. With none saved yet, the Mix starts.
export async function startSaved(mixId: string, drive: Saved, device: { id: string; name: string }) {
  const track = drive.current_track_id;
  const context_uri = `spotify:playlist:${await ensurePlaylist(mixId)}`;
  const what = track ? await startingAt(mixId, context_uri, track, drive.progress_ms ?? 0)
    : { context_uri, ...(drive.shuffle ? await anySong(mixId) : {}) };
  await withoutLooks(drive.id, async () => {
    await play(device.id, what);
    await forgottenBySpotify(drive.id);
    ok(await db.from("sessions").update({ device_id: device.id, device_name: device.name }).eq("id", drive.id));
    await startShuffle(drive.id);
  });
}

// The Mix from that song on. One that is not in the Spotify copy yet is followed by the rest of the Mix.
export async function startingAt(mixId: string, context_uri: string, track: string, position_ms?: number) {
  const sent = ok(await db.from("mix_songs").select("spotify_track_id").eq("mix_id", mixId).eq("sync_status", SYNC.sent).is("removed_at", null).order("position"))!
    .map((s) => s.spotify_track_id as string);
  const uri = (id: string) => `spotify:track:${id}`;
  const from = position_ms === undefined ? {} : { position_ms };
  if (sent.includes(track)) return { context_uri, offset: { uri: uri(track) }, ...from };
  return { uris: [track, ...(await songsFrom(mixId, track)).slice(0, 49)].map(uri), ...from };
}

const random = () => Number(Deno.env.get("SHUFFLE_PICK") ?? Math.random()); // set only by the tests

// A shuffled drive starts anywhere in the Mix, not always at its first song.
export async function anySong(mixId: string) {
  const sent = ok(await db.from("mix_songs").select("spotify_track_id").eq("mix_id", mixId).eq("sync_status", SYNC.sent).is("removed_at", null).order("position"))!;
  if (!sent.length) return {};
  return { offset: { uri: `spotify:track:${sent[Math.floor(random() * sent.length)].spotify_track_id}` } };
}

// Always sent, on or off, so Spotify's own leftover setting never decides the order. Never worth stopping the music.
export async function startShuffle(session: string) {
  const saved = async () => ok(await db.from("sessions").select("shuffle").eq("id", session).single())!.shuffle as boolean;
  try {
    let on = await saved();
    for (let tries = 0; tries < 3; tries++) {
      await setShuffle(on);
      const now = await saved();
      if (now === on) return;
      on = now; // tapped while ours was on its way, which may have landed last
    }
  } catch {
    // the next look at Spotify reports what it really is
  }
}
