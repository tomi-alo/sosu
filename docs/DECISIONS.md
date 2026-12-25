# sosu decisions

Each decision: what we chose, what we rejected, and why. Newest changes are noted with a date.

## Product

**One speaker, shared queue** (2026-11-26)

- Rejected: every phone plays the same song in sync.
- Why: in a room or car, even small timing offsets sound like an echo, and Spotify / Apple Music start
  delay can't be controlled.

**Mix = a saved playlist** (2026-11-26, refined 2026-11-28)

- Rejected: temporary "rooms" with join codes.
- Why: it's always the same two people. A Mix is persistent, like a shared notebook.

**Mix / Session / Queue split, "I'm on aux" picks the host** (2026-11-28)

- Rejected: Tomi is always the host; queue goes straight into Spotify.
- Why: either phone can be the speaker. The host's service plays, so every add is matched to it.
  Storing the ISRC (not a Spotify or Apple ID) lets the host switch mid-session.

**Add through sosu only**

- Why: sosu can't see songs added directly in Spotify or Music. sosu is the remote.

## Playback

**Spotify plays, sosu plans; use a playlist, not Spotify's queue, for the Mix**

- Rejected: the app streams audio itself; the Mix lives in Spotify's queue.
- Why: the Web API can't reorder or remove queue items. A playlist can be edited, and music keeps going
  when the app is closed. Spotify add-to-queue is still used for "play next" when Tomi hosts.

**Open the host's music app first on "I'm on aux"** (Spike 1b, 2026-11-28)

- Why: a closed, locked iPhone Spotify disappears from Spotify's device list, so the Web API returns
  `404 NO_ACTIVE_DEVICE`. Opening Spotify makes the phone show up again. Untested.

**Apple Music host: her sosu app plays the music (MusicKit)** (2026-11-28)

- Rejected: control Apple Music from the server.
- Why: Apple has no internet remote. Only an app on her phone can control her music. Playing audio keeps
  the app awake in the background. Not proven: Spike 2b.

**Player behind an adapter**

- Why: Spotify works now; Apple Music comes after paying Apple. Only a new adapter changes.

## Client

**Real iPhone app: Expo + TypeScript, EAS Build, TestFlight** (2026-11-28)

- Rejected: web app saved to the home screen (the earlier choice).
- Why: the web app was only chosen because a native app needed the paid Apple Developer Program.
  Tomi is paying around Dec 17. Paying also unlocks MusicKit (Apple Music playback on her phone).
- Consequence: no website hosting needed now (Vercel only if a web version is ever wanted). The Spotify
  redirect becomes an app link like `sosu://callback`.

## Backend and security

**Supabase** (database, email-link login, server functions)

- Why: not recorded.

**Backend for frontend: server functions do Spotify actions, never return a token** (arch review, 2026-11-26)

- Rejected: the phone holds the Spotify token and calls Spotify directly.
- Why: a token on the phone can leak. Spikes keep it in localStorage only as a shortcut.

**Tomi's Spotify refresh token stored in Supabase, one server function can read it** (2026-11-26)

- Chosen by Tomi as "option 2" (the alternative wasn't written down).
- Why: her adds should reach Spotify right away. OK because it's his own server and his own login.
  Save the new refresh token Spotify may return on refresh.

**Spotify development mode, not public**

- Why: dev mode allows a small hand-picked user list. Only Tomi logs into Spotify; she never does.

## Her songs

**Scrape her public Apple Music playlist link now; official Apple Music API later** (2026-11-26, 2026-11-28)

- Rejected: wait for the paid account before importing anything.
- Why: build the Spotify side first. Scraping (Spike 2) is the backup if payment or work is late.
  The official API (Spike 2b) gives real ISRCs and replaces scraping once proven.
- Guards: test on her biggest playlist from the cloud; "paste song list" fallback; 0 songs found = loud error.

**Match by ISRC when possible, else title + artist (length as tiebreaker)**

- Why: title + artist can pick the wrong version (live, remaster, other country). ISRC identifies the exact recording.

## Process

**Spikes first, walking skeleton, car test before AI** (arch review, 2026-11-26)

- Why: prove the risky parts (Spotify dev-mode limits, scraping, Apple background play) before building
  on them. A v1 car test right after the core features, before AI.

**Spike 1b: call every Spotify endpoint the plan needs** (2026-11-28)

- Why: Spotify changed dev-mode rules for new apps. Results: `spikes/spotify-login/FINDINGS.md`.
  Artist top tracks is blocked (403).

**Each user searches their own service** (2026-11-28)

- Her search uses Spotify's catalog until Apple Music is paid for. Pick saves the ISRC, then it is matched to the host.

**AI after the core app: smarter matching, then a tool-use chatbox**

- Why: the app must work without AI first. In tool use, the LLM only asks; our code decides, acts and holds the token.

**CI: GitHub Actions type-check, lint and test on every push**

## Decided by Claude, for Tomi to review (2026-12-22, backend session)

Made without asking, because this run was a test of working alone. Each was the simplest option that held up.
Change any of them.

### Who and what

| Chose | Why |
| --- | --- |
| Exactly two people: `people` allows one `spotify` row and one `apple` row | The rule holds even if signups get switched on by mistake; a third account sees nothing |
| Phones only read tables; every change goes through a function that checks membership | One place to check, per action |
| Sign-in by a 6-digit emailed code, not a tapped link | A link needs the app's own address set up first; a code works in Expo Go |
| Accounts and Car Mix are made once by hand (`setup_sosu`) | No signup screen exists or is wanted |
| Only Tomi can tap "I'm on aux" | The music plays through his Spotify; her phone hosting needs MusicKit |
| Only queue songs from the Mix or from search; one drive per Mix, and a new drive ends other Mixes' drives | There is one Spotify account, so one speaker |
| Function called `on-aux`, not `aux` | Windows reserves the name `aux`; git could not store the folder |

### Spotify login

| Chose | Why |
| --- | --- |
| Tokens in a normal table only the server can read (not Supabase Vault) | Simplest; no phone role can reach it |
| "A few retries" = 4 tries, 8 second time limit each | Never forever, and a phone gets an answer |
| One `token_events` row per outage, not one per try | The timer runs every 10 seconds and would flood the log |
| 429 ("slow down") counts as temporary; other refusals do not mark the login dead | Only `invalid_grant` means reconnect (your line 5) |
| Line 1 vs line 3: a new key is logged always, saved only if the stored key is unchanged | A login made in the meantime must win |
| A successful renewal revives a login another renewal just declared dead | A working key should never be thrown away |

### Import

| Chose | Why |
| --- | --- |
| Her song that turns out to be a track already in the Mix is kept as `duplicate` | So resync does not search for it again |
| Her songs are "the same" by title + artist | Matches the slice 1 rule; Apple gives no ID we rely on |
| 50 songs matched per call; the app repeats while `remaining > 0` | A function has a time limit |
| Unmatched songs are not searched again | The same search would give the same answer |

### Queue

| Chose | Why |
| --- | --- |
| Give Spotify the next song as soon as it holds none of ours | Option A, plus: a song added mid-song still plays next |
| A database timer (pg_cron, every 10 s) watches Spotify, only while a drive is on | sosu may be closed, and Spotify cannot call us |
| A queued song is "played" when it starts, or after 2 other songs start | It may be skipped between two looks |
| Spotify refuses a song 3 times: mark it `refused` and move on | It must not block the songs behind it |
| Once Spotify has a song it cannot be moved or removed | Spotify's queue cannot be edited |
| "Tap again" during a drive resumes or restarts only if nothing is playing | It must not restart a song people are listening to |

### Added during the run

| Chose | Why |
| --- | --- |
| Search uses Spotify for both of you | Apple's search needs the developer account |
| A search result added to the queue does not join the Mix | "Add to Mix" is its own choice |
| Heart on a hand-added song = whoever added it | Already decided for the mock; applied here |
| Photos (Mix and profile): private, JPEG only, up to 5 MB; phones can add and read, never change or delete | A lost reply cannot break the live photo; old files stay behind |
| Phones learn of changes by re-reading (no realtime) | Simplest; add realtime if it feels slow |
| Description: up to 500 characters, last write wins | Same rule as the photo |

## Decided by Tomi (2026-12-22, reviewing the backend)

- **A song you both have shows the heart of whoever's copy went in first.** In one import of both, hers goes in first.
  (First answer was "hers wins"; changed to first in.)
- **Queue:** only the song Spotify already holds is locked. Every other queued song stays editable.
- **No reply to "add to queue":** never send it again; the screen says it may not have queued and you queue it
  yourself. Playing something else does not touch the queue.
- **Import with a broken source:** bring in the ones that work and say which failed, shown like a list of CI checks
  (importing, then a check or "failed to import"). Replaces "all or nothing".
- **Added:** pause, resume, next and "play this song now" for either of us during a drive; phone before computer.

### Choices Claude made building those

| Chose | Why |
| --- | --- |
| Pause, next and play act on the device that already has the music; "phone first" applies only when choosing one | A tap must not move the music |
| A Mix song starts the Mix from there; any other song is followed by the rest of the Mix | No silence afterwards |
| Playing the song Spotify already holds is a "next" | Otherwise it would play twice |
| Two "next" taps within 2 seconds skip once | Both of you may tap |
| Spotify looks are ignored for 3 seconds after a play | A late, old look must not look like a skip |
| Two lost replies in a row stop the handoff until a new song starts | An outage must not empty the queue |
| Starting another song hands Spotify the queued song again | A new start empties Spotify's queue (seen on a phone, 2026-12-24) |
