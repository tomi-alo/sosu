# Spike 1b findings: Spotify Web API in development mode

Tested 2026-11-28 from `spikes/spotify-login/` (Tomi's Premium account, app `sosu` in dev mode).
Docs = Spotify's February 2026 dev-mode migration guide + March 2026 changelog.

| Call                                        | Result                  | Notes                                                                                                                                                                                                                      |
| ------------------------------------------- | ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /me`                                   | 200                     | `country`, `explicit_content`, `followers`, `product` all came back, though the docs say they were removed. No `email` (needs scope `user-read-email`, not needed).                                                        |
| `GET /search?type=track&limit=10`           | 200                     | 10 results.                                                                                                                                                                                                                |
| `GET /search?...&limit=11`                  | **400 "Invalid limit"** | Cap of 10 is real and Spotify refuses, not trims. sosu must cap at 10 or page with `offset`.                                                                                                                               |
| `track.external_ids.isrc`                   | present                 | e.g. `USUG11600976`. ISRC comes straight from search, no extra call.                                                                                                                                                       |
| `POST /me/playlists`                        | 201                     | Creates a private playlist. Old `/users/{id}/playlists` not needed.                                                                                                                                                        |
| `POST /playlists/{id}/items`                | 201                     | Returns `snapshot_id`. Old `/tracks` address not used.                                                                                                                                                                     |
| `GET /artists/{id}/top-tracks`              | **403 Forbidden**       | Blocked in dev mode, as the docs say. Can't be used.                                                                                                                                                                       |
| `POST /me/player/queue?uri=...`             | 204 (404 if idle)       | Needs an **active device**: Spotify must be playing (or just played), not only open. Otherwise `404 NO_ACTIVE_DEVICE`.                                                                                                     |
| `PUT /me/player/play` `{context_uri}`       | 204 (404 if idle)       | Phone switched to the playlist and played. Same active-device rule.                                                                                                                                                        |
| `GET /me/player/devices`                    | 200                     | Needs scope `user-read-playback-state`. Playing iPhone listed (`is_active: true`, `supports_volume: false`). PC listed while its Spotify app is open. **iPhone with Spotify closed + locked (~5 min): not listed at all.** |
| `PUT /me/player` `{device_ids, play: true}` | works                   | Moved playback iPhone ↔ PC. Only works for devices in the list, so it can't wake a closed iPhone.                                                                                                                         |

## What this means for sosu

- Car Mix is buildable: search → ISRC → create playlist → add items all work.
- "I'm on aux" needs Spotify actively playing on Tomi's phone first. The app should show a clear
  "start Spotify on your phone" message on `NO_ACTIVE_DEVICE`, not a generic error.
- Cold start: nothing over the internet can wake a closed iPhone Spotify. Idea (untested): since sosu runs on the
  same iPhone, "I'm on aux" opens the Spotify app (`spotify:` link), then lists devices, transfers, and plays.
- Search UI shows at most 10 results per page.
- Artist top tracks is gone. Anything in the plan that relied on it needs another source.
- Empty replies (204) are normal for player calls: read `response.text()` before parsing JSON.
- Scopes used: `user-read-private playlist-modify-private playlist-modify-public user-modify-playback-state
user-read-playback-state`.

## Refresh token rotation (tested 2026-12-22)

The "rotation test" button renews twice with the same refresh token (master key #1).

| Step                                  | Result                                                               |
| ------------------------------------- | -------------------------------------------------------------------- |
| Renewal 1 with key #1                 | HTTP 200, **no new refresh token** in the reply                      |
| Renewal 2 with the same old key #1    | HTTP 200: the old key still works                                    |

- Under PKCE, Spotify did not rotate the refresh token for this app on this day. Two renewals at once are harmless, so sosu has no lock around renewal.
- Limits: one run, two renewals seconds apart. It does not rule out rotation later or near expiry. Spotify's docs say a new token _may_ be sent, so the server must save one if it arrives and log a row in `token_events` (the tripwire).
- Still unverified: the ~6-month refresh token expiry, and whether the owner's Premium must stay active.
