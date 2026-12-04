# Spike 3: matching her songs on Spotify

Date: 2026-12-03. Input: the 169 songs scraped from her Apple Music playlist (title, artist, length; no ISRC).

## How to run

1. `spikes/apple-scrape`: `node scrape.ts "<playlist link>"` writes `../spotify-login/public/songs.json`
   (git-ignored, it is her playlist).
2. `spikes/spotify-login`: `npm run dev`, open 127.0.0.1:8080, log in, "load her songs", "match ALL her songs".

## The rule (`match.ts`)

Search Spotify for cleaned title + artist (limit 10). A candidate matches if all three hold:

- **Title** equal after normalizing: drop guest-artist brackets, lowercase, drop accents, treat brackets and
  dashes as spaces.
- **Artist:** Apple's artist text contains Spotify's first artist (Apple puts every artist in one string).
- **Length** within 2500 ms.

Among the matches, take the closest length.

## Results

| Rule                                    | Matched    |
| --------------------------------------- | ---------- |
| exact title and artist, 500 ms          | 133 of 169 |
| artist "contains"                       | 148 of 169 |
| + punctuation, accents, 2500 ms cutoff  | 163 of 169 |

8 matches are more than 500 ms apart (514 to 2212 ms). Their titles agree after normalizing.

"Matched" means passed the rule. The matches have not been checked by ear.

## The 6 misses

| Hers                            | Spotify's top answer                | Likely reason                |
| ------------------------------- | ----------------------------------- | ---------------------------- |
| Dangerously in Love 2           | Dangerously In Love (88 ms apart)   | title worded differently     |
| Listen (From "Dreamgirls")      | Listen (From the Motion Picture …)  | title worded differently     |
| Bootylicious (Rockwilder Remix) | longer title, same remix            | title worded differently     |
| Flawless                        | Flawless Remix                      | different version            |
| Say My Name                     | same title, about 31 s longer       | probably a different edit    |
| Young Forever [Live]            | Young Forever, about 96 s shorter   | studio version, not the live |

Only the top answer is shown for a miss; the rule checks all 10.

## What this means for sosu

- The design holds: title + artist + length is enough for most of her playlist without ISRC.
- A "Couldn't match" list is still needed.
- The title-wording misses are candidates for the later AI matching step.
- Spike 2b (official Apple Music API) would give ISRCs and make this much more exact.

## Not tested

- Other playlists or artists (this one is mostly one artist, so the rule may be tuned to it).
- Whether 169 is her full playlist.
- Spotify rate limits beyond this run (300 ms pause between searches).
