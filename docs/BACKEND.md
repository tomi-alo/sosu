# sosu backend

The server side of v1: Supabase tables, rules and functions. Tests run on a **local** Supabase.
Why things are the way they are: `DECISIONS.md`.

## Calling it from the app

Use `@supabase/supabase-js` with the project URL and the **publishable** key. Never put the secret key in the app.

### Sign in

```ts
await supabase.auth.signInWithOtp({ email, options: { shouldCreateUser: false } }); // emails a 6-digit code
await supabase.auth.verifyOtp({ email, token: code, type: "email" });
```

### Server functions

```ts
const { data, error } = await supabase.functions.invoke("on-aux", { body: { mix_id } });
// on failure: const { error: { code, message } } = await error.context.json();  // message is safe to show
```

| Function | Send | Get back | Error codes |
| --- | --- | --- | --- |
| `spotify-login` | `{action:"connect", code, code_verifier, redirect_uri}` (Tomi) | `{connected}` | `login_failed` |
| `spotify-login` | `{action:"status"}` | `{connected, needs_reconnect}` | |
| `spotify-login` | `{action:"check"}` (renews if needed) | `{connected}` | `reconnect_spotify`, `spotify_unreachable` |
| `import` | `{action:"playlists"}` (Tomi) | `{playlists:[{id,name,songs}]}` | |
| `import` | `{mix_id, apple_link?, spotify_playlist_ids?, limit?}`; neither = resync her link | `{sources, added, run_added?, matched, remaining, unmatched:[{title,artist}]}` | `no_songs`, `bad_link`, `apple_unreachable`, `playlist_closed`, `import_running` |
| `import` | `{mix_id, run_id, name, apple_playlist:{id, songs:[{title,artist,duration_ms}]}, limit?}` (her) | the same; `source` is `"apple"` | `not_allowed`, `bad_request`, `import_running` |
| `import` | `{mix_id, run_id, resync:{source, mode:"picks"\|"all"}, limit?}`; her library also `apple_playlist:{id, songs, total?}` | `{sources, added, run_added, removed, matched, remaining, unmatched}` | `no_such_source`, `not_allowed`, `bad_request`, `no_songs`, `apple_unreachable`, `playlist_closed`, `import_running` |
| `on-aux` | `{mix_id, shuffle?, take_over?, song_id?}` | `{session_id, device_name, already, started_song?, warning?}` | `no_device`, `empty_mix`, `import_running`, `taken`, `drive_ended`, `bad_request`, `not_allowed` |
| `player` | `{mix_id, action:"pause"\|"resume"\|"next"}` (either of you, during a drive) | `{done, warning?}` | `no_drive`, `no_device` |
| `player` | `{mix_id, action:"end"}` (either of you): pauses the music and ends the drive | `{done, paused}` | |
| `player` | `{mix_id, action:"play", song_id \| item_id \| track}` (one of the three) | `{done}` | `no_drive`, `no_device`, `bad_request` |
| `search` | `{q}` | `{results:[{spotify_track_id,isrc,title,artist,duration_ms,image}]}` (10 at most) | |
| `add-song` | `{mix_id, to:"mix", track:<a search result>}` | `{already}` | |
| `add-song` | `{mix_id, to:"queue", track:<a search result>}` | `{item_id}` | `no_drive` |
| `add-song` | `{mix_id, to:"sync"}` (after `mix_add_song`) | `{synced}` | |
| `remove-song` | `{song_id}`, or `{song_ids}` (1 to 500 songs of one Mix) | `{removed}` | |
| `player` | `{mix_id, action:"seek", position_ms, track_id}`; ignored if the song has changed | `{done}` | `no_drive` |
| `tick` | `{}` | `{active}` | |

Any of them can also answer `signed_out`, `not_allowed`, `connect_spotify`, `reconnect_spotify`,
`spotify_unreachable`, `spotify_refused`, `spotify_no_answer`, `drive_ended`, `bad_request` or `server_error`.

On `no_device`, open the Spotify app (`spotify:` link) on Tomi's phone and try again. Her phone can only show the message.
That try sends `woken: true` with `resume`: if Spotify came up with a different song, paused, the session's own song plays.
A tapped song (`play`) sends it too: if music is already playing, it is left alone and the answer has `left_alone: true`.
Never send it with an ordinary play or tap.

- **Import:** call it again while `remaining > 0`.
- **How many were new:** `added` counts this call only. With a `run_id`, `run_added` counts every song that run has
  brought in (duplicates left out), so it stays right when a reply is lost. Show `run_added` when it is there.
- **Starting on a tapped song:** send `song_id` (a matched song of that Mix) to `on-aux`. `started_song: true` means it
  started there, so do not also send `player` `play`. It is absent when the session was already on (and from an older
  server): then send `play` as before. On her phone the song is saved as the session's `current_track_id`.
- **Warnings:** `player` answers `warning` when the tap is left for her phone and that phone has not reported for 10
  seconds. The tap is stored all the same. The app has to show it.
- **Copying a song to another Mix:** `mix_add_song` cannot reach Spotify, so call `add-song` `to:"sync"` after it. A
  build that does not (build 8) leaves the song for that Mix's next import, add or removal.
- **Import results:** `sources` has one row per source: `{source: "apple" | <playlist id>, ok, songs}` or
  `{source, ok:false, error:{code,message}}`. One failing does not stop the others; if all fail, the call is an error.
  For a live list (spinner, then check or cross), send **one source per call**, one after another.
- **Songs picked on her iPhone** (`apple_playlist`): cannot be sent with `apple_link` or `spotify_playlist_ids`, and never
  reads or changes the saved link. 1 to 2000 songs; `title` and `artist` not blank, 300 characters at most, no control
  characters; `duration_ms` a positive whole number; `id` up to 100 letters, digits, `.`, `_` or `-`. One bad song refuses
  the whole call. Every batch and retry sends the same full body. A song already brought in by her link or an earlier pick
  (same title and artist) is not added again. History: `imports.kind = "library"`, `source = "library:<id>"`.
- **Resync:** brings one imported playlist up to date. `source` is `imports.source` (his playlist's id,
  `library:<id>`, or her link). Only someone who imported it may. Call again with the same `run_id` and body while
  `remaining > 0`, or if the reply was lost: nothing is applied twice, and `added`, `removed` and `run_added` are
  totals for the run.
  - `picks`: only ticked songs are kept up to date. Refused (`bad_request`) if the playlist was ever imported whole.
  - `all`: everything in the playlist comes in, and the source counts as whole from then on.
  - Her library: `songs` is the **whole** playlist now (1 to 2000), and `total` the number of songs the phone saw
    before dropping unreadable ones. Without `total`, a song the phone could not read looks dropped.
  - Picked library imports must send `apple_playlist.picked: true` (and `total`, for the list below), or they are
    written down as whole.
  - A dropped song leaves the Mix and the Spotify copy unless another source holds it or a person added it.
    A song a person removed never comes back by resync. One a resync removed does when the source has it again.
  - **Adds but removes nothing** when: the source held more than could be read (short Spotify page or total, a hidden
    entry, her page claiming more songs than it shows, `total` above the songs sent), or any other source's songs are
    not all known (imported before song lists were kept, or only partly read). Resync that one with `all` to fix it.
  - Never removed: songs with no `import_id` (imports sent without a `run_id` are not written down).
- **What is imported:** `rpc("imported_sources", {p_mix})` gives one row per source, oldest first:
  `{source, kind, name, person_id, picked, songs, total}`. `songs` of `total` is how many the source holds in sosu's
  records out of how many the playlist had; `total` is `null` when not known.
- **Removing songs** (`remove-song`): either of you. `song_ids` is all or nothing: one id that is not in that Mix and
  nothing is removed. Songs already removed are passed over. `removed` is true even if Spotify is down: the next sync
  takes them out of the copy, 100 at a time.
- **`tick`:** call it right after `queue_add` so the song reaches Spotify without waiting for the timer.

### Database functions

`await supabase.rpc(name, args)`. On failure `error.message` is a plain sentence.

| Call | Does |
| --- | --- |
| `active_session({p_mix})` | The drive that is on, or `null`: `device_name`, `is_playing`, `started_by`, `current_track_id` |
| `end_session({p_mix})` | Done |
| `queue_add({p_mix, p_song})` | Queue a song of the Mix (`mix_songs.id`); returns the item id |
| `queue_move({p_item, p_place})` | 1 = play next |
| `queue_remove({p_item})` | |
| `set_mix_description({p_mix, p_text})` | 500 characters at most |
| `set_mix_photo({p_mix, p_path})` | After uploading; `null` removes |
| `set_my_photo({p_path})` | Your own profile photo; `null` removes |
| `imported_sources({p_mix})` | The imported playlists (see Resync) |

### Reading

Plain selects; the database only returns your own Mixes.

| Table | For |
| --- | --- |
| `mixes` | `name`, `description`, `photo_path`, `apple_link` |
| `mix_songs` | songs. Show `match_status = 'matched'` with no `removed_at`; "Couldn't match" is `'unmatched'`. Heart: `owner_id`. Added by hand: `by_hand` (searched or copied in by a person; an import never changes it) |
| `queue_items` | filter by `session_id`, `status in ('sent','waiting','unconfirmed')` (show `unconfirmed` as "may not have queued", with a remove button; `refused` = Spotify would not take it), order by `position` (`sent` = up next, locked) |
| `people` | `user_id`, `service`, `photo_path` |

Nothing is pushed to the phone. Re-read when the app comes to the front, and every few seconds during a drive.

### Photos

```ts
const path = `${mixId}/${uuid}.jpg`;           // profile photo: `${userId}/${uuid}.jpg`, bucket "profile-photos"
await supabase.storage.from("mix-photos").upload(path, jpegBytes, { contentType: "image/jpeg" });
await supabase.rpc("set_mix_photo", { p_mix: mixId, p_path: path });
const { data } = await supabase.storage.from("mix-photos").download(path);
```

Shrink and convert to JPEG on the phone first (iPhone photos are often HEIC). Always use a new file name.

## Tests

```
npx supabase start                  # Docker Desktop on
npx supabase db reset
npx supabase test db                # database rules
node supabase/tests/run-functions.ts   # functions, against a pretend Spotify and Apple
```

The function tests **wipe the local database** and refuse to run against anything that is not local.
They use port 8765. Restart Supabase (`stop`, `start`) after changing `config.jsonc` or adding a function.

## What is faked

- **Spotify and Apple Music** are a small server inside the tests (`tests/functions/fake.ts`, `music.ts`), written
  from Spotify's reference pages and the spikes. A passing test means sosu behaves right *if Spotify behaves that way*.
- Accounts, emails and photos are real local Supabase; emails are caught locally, never sent.

## Never run for real

- Any call to the real Spotify or Apple from these functions.
- `playlist-read-private` and reading playlist items (Spike 1b did not try them). In development mode Spotify may
  only open playlists Tomi owns.
- Starting play on an idle phone. In Spike 1b an idle or closed Spotify answered "no device".
- The `spotify:` link that wakes Spotify, the `sosu://callback` login, and every call from the app.
- The timer, the storage rules and the functions on a hosted project.
- Her real playlist through the new import. Unknown whether all of it is on the page Apple serves.
- Email delivery.

## Not built

- The Apple Music copy of a Mix, "paste a song list", stats.

## Her phone as host

- Apple has no remote control, so her app plays the music (MusicKit), reports what is playing with
  `host_report`, and picks up the other phone's taps from `host_commands`.
- **Unproven on a phone:** whether iOS keeps her app awake while music plays. If it does not, songs already
  loaded should carry on, and queued songs and the other phone's taps wait until she opens sosu.
- The build needs the **MusicKit App Service** ticked for `com.tomialo.sosu` in the Apple developer portal.

## Known limits

- If Spotify's reply to "queue this" vanishes, the song is marked `unconfirmed` and never sent again. It may still
  play; queueing it again can then make it play twice. After two such in a row, sosu waits for a new song.
- After playing a song that is not in the Mix, Spotify plays a fixed list (up to 49 Mix songs). Songs added to the
  Mix meanwhile do not appear until a Mix song is played.
- "Next" right after queueing relies on Spotify taking the two requests in order.
- Starting a new song empties Spotify's own queue (seen on a phone, 2026-12-24), so the song sosu had handed
  over goes back to `waiting` and is handed over again.
- Spotify's "wait this long" header is ignored.
- Deleted or replaced photos stay in storage.
- A Spotify login lasts 180 days, then Tomi has to connect again.

## Making it live (by hand)

Do these in order. Nothing here has been done.

The app signs in, connects Spotify and calls all of this. `sosu://callback` works only in a real build (TestFlight),
not in Expo Go.

1. Read the diff, then merge into `main`.
2. `npx supabase db push --remote` (from the folder that is linked; it applies every migration, `token_events` included).
3. Dashboard → Authentication:
   - turn **off** "Allow new users to sign up" and anonymous sign-ins;
   - Email Templates → Magic Link: paste `supabase/templates/sign_in_code.html`; code length 6.
4. Email: Supabase's built-in sender is limited and may only deliver to members of your Supabase organization
   (check). If her code never arrives, set up your own SMTP sender or add her as a member.
5. Authentication → Users → add both accounts, confirmed.
6. SQL Editor: `select public.setup_sosu('<your email>', '<her email>');`
7. Spotify dashboard: add the redirect URI `sosu://callback`. The app must ask for these scopes:
   `user-read-private playlist-read-private playlist-modify-private playlist-modify-public user-modify-playback-state user-read-playback-state`
8. Make a long random password for the timer, then
   `npx supabase secrets set SPOTIFY_CLIENT_ID=<client id> TICK_SECRET=<password>`
9. `npx supabase functions deploy`
10. SQL Editor, to switch the timer on:
    ```sql
    select vault.create_secret('https://<project-ref>.supabase.co/functions/v1/tick', 'sosu_tick_url');
    select vault.create_secret('<the same password>', 'sosu_tick_secret');
    ```
11. Check the locks on the real project. All must be `false`:
    ```sql
    select has_table_privilege('anon', 'public.spotify_login', 'select'),
           has_table_privilege('authenticated', 'public.spotify_login', 'select'),
           has_table_privilege('authenticated', 'public.token_events', 'select'),
           has_table_privilege('authenticated', 'public.mixes', 'update');
    ```
12. First real test, at home: connect Spotify, import, tap "I'm on aux" with Spotify open and again with it closed,
    queue two songs and watch both play. Then check `token_events` and the function logs.
