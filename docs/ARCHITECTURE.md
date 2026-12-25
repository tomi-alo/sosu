# sosu architecture

sosu is an iPhone app for two people: Tomi (Spotify Premium) and his girlfriend (Apple Music).
It keeps shared playlists ("Mixes") and a shared "play next" queue, and the phone on aux plays them.

Visual map: https://claude.ai/artifact/X9pMx1Ecvy11JzBdG5qwhK

Status: the server side of v1 is live, and the app is connected to it. Not yet tried on a real drive. How to call it: `BACKEND.md`.

## The pieces

| Piece                | What it is                                                            | Job                                                                                        |
| -------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| **sosu app**         | Expo + TypeScript iPhone app, installed on both phones via TestFlight | Search, add songs, "I'm on aux", show the Mix and queue. A remote control.                 |
| **Supabase**         | Database + email-link login + server functions                        | The source of truth: Mixes, songs, sessions, queue, users.                                 |
| **Server functions** | Code that runs in Supabase, not on the phone                          | Talks to Spotify / Apple Music, matches songs, holds Tomi's Spotify token.                 |
| **Spotify**          | Tomi's account                                                        | Plays the music when Tomi is host. Controlled over the internet (Web API).                 |
| **Apple Music**      | Her account                                                           | Her playlists to import. Plays the music when she is host (MusicKit, inside her sosu app). |

## The three main ideas

- **Mix**: a saved playlist in Supabase (for example "Car Mix"). It has two copies: a real Spotify playlist
  in Tomi's account and an Apple Music playlist in hers. Both people add songs through sosu, and Supabase
  updates both copies.
- **Session**: one listening time, like a drive. It starts when someone taps **"I'm on aux"**. That person is the **host**.
- **Queue**: "play next" songs for that session only. Stored in Supabase. Both phones add to it.

## How one song flows (she adds a song while Tomi is on aux)

1. She searches in sosu (her own service's catalog) and taps "Play next".
2. The app saves the song's identity (its **ISRC**, a global ID for a recording) to the queue in Supabase.
3. A server function matches that ISRC to the **host's** service (Spotify, because Tomi is host).
4. The server function uses Tomi's stored Spotify token to add it to his Spotify queue.
5. Tomi's phone (Spotify, on the car's Bluetooth) plays it. sosu can be closed.

If the host changes mid-session, the rest of the queue is re-matched to the new host's service using the stored ISRCs.

## Who controls the player

- **Spotify host:** Supabase controls Tomi's Spotify over the internet (Web API). Spotify must be open and
  playing to be controllable, so "I'm on aux" opens Spotify first (`spotify:` link), then sosu picks the
  device, transfers playback and plays. (Untested.)
- **Apple Music host:** Apple has no internet remote. Her sosu app plays the music itself (MusicKit), and
  it keeps the next 50 songs loaded in the player. Whether playing music keeps the app awake to apply later
  adds is not proven yet, and Apple's docs do not promise it.
- The player sits behind an **adapter** (one interface, one implementation per service): Spotify first,
  Apple Music after the Apple Developer Program is paid (around Dec 17).

## Importing her playlists

- **Now (Spike 2):** she shares a public Apple Music playlist link. A server function reads (scrapes) the page,
  matches each song on Spotify (title + artist, song length as tiebreaker) and adds it.
  "Resync" adds only new songs. Unmatched songs go to a "Couldn't match" list. 0 songs found = loud error.
  Fallback: paste a song list.
- **After paying Apple (Spike 2b):** the official Apple Music API replaces scraping (real ISRCs, better matching).

## Security

- **Backend for frontend (BFF):** server functions _do_ the Spotify actions. A token is never sent to the phone.
- Tomi's Spotify refresh token is stored in Supabase, readable only by one server function. When Spotify
  returns a new refresh token, save it.
- She never logs into Spotify, so Spotify development mode (a small user list) is enough.

## Build and ship

- Expo + EAS Build makes the iPhone build; TestFlight installs it on both phones. Expo Go from the PC until then.
- GitHub Actions: type-check, lint and test on every push.
- Later (after the core app works): AI matching (an LLM picks between Spotify candidates) and a chatbox
  with tool use.
