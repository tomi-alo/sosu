import { cleanTitle } from "./clean.ts";

const MAX_GAP_MS = 2500; // how far apart two lengths may be and still count as the same recording

// Make two titles comparable. Only used for comparing; the saved titles are never changed.
function normalize(title: string) {
  return cleanTitle(title) // 1. strip guest-artist brackets
    .toLowerCase() // 2. ignore capitals
    .normalize("NFD") // 3. split "é" into "e" + a separate accent mark...
    .replace(/\p{Diacritic}/gu, "") //    ...then delete the marks
    .replace(/[()\[\]-]/g, " ") // 4. brackets and dashes become spaces: "(Live)" = "- Live"
    .replace(/\s+/g, " ") // 5. squash double spaces into one
    .trim(); // 6. no spaces at the ends
}

// hers = one song from songs.json, theirs = one candidate from Spotify's search
export function isMatch(
  hers: { title: string; artist: string; ms: number },
  theirs: { name: string; artists: { name: string }[]; duration_ms: number },
) {
  const sameTitle = normalize(hers.title) === normalize(theirs.name);
  // Apple puts all artists in one text ("Beyoncé & Willie Jones"), so ask if it CONTAINS Spotify's main one
  const sameArtist = hers.artist
    .toLowerCase()
    .includes(theirs.artists[0].name.toLowerCase()); // [0] = the main artist
  const closeLength = Math.abs(hers.ms - theirs.duration_ms) <= MAX_GAP_MS; // abs = ignore the minus sign
  return sameTitle && sameArtist && closeLength; // all three must be true
}
