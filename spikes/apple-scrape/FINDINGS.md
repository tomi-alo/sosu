# Spike 2 (tiny): scraping a public Apple Music playlist

Date: 2026-11-28. Kept small on purpose: the Apple Developer Program (official API, Spike 2b) is planned
for around Dec 17 and replaces scraping. This only checks that scraping works as a backup.

Run: `node scrape.ts "<playlist link>"` (Node 24 runs .ts directly).

## Results

Tested on Apple's public "Today's Hits" (50 songs) and her real playlist (169 songs found, ~917,000 characters).

- **Songs are in the downloaded HTML.** No JavaScript or login needed. A plain `fetch` returned 200, ~444,000 characters.
- The data sits in one `<script type="application/json" id="serialized-server-data">` tag.
  Path: `data[0].data.sections[]` → the section whose `items` have `artistName`.
- Each song item has `title`, `artistName`, `duration` (milliseconds), plus album and artwork links.
- **No ISRC.** Matching on Spotify must use title + artist, with length as the tiebreaker (as planned).
- Today's Hits: all 50 of 50. Her playlist: 169 found. Compare with the count in her Music app
  to confirm nothing was cut off (not checked yet).
- **Titles carry extras that matching must clean up:** "Crazy in Love (feat. JAŸ-Z)" (feat. in the title,
  and Apple's spelling "JAŸ-Z" with special characters). Spotify may write these differently.

## Not tested yet

- Whether 169 is her full playlist (does the page only include the first chunk?).
- A private or bad link (expect a non-200 reply or no song section → the script throws).
- Running from the cloud (Supabase) instead of this PC. Apple might block server traffic.

## Fragile

Apple can rename any of these fields or move the data at any time. The script throws a loud error
if the data block or the song section is missing.
