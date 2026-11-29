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
