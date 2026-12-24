// Is this Spotify track her song? Copied from spikes/spotify-match, which matched 163 of her 169.
const MAX_GAP_MS = 2500;

export const cleanTitle = (title: string) => title.replace(/\s*[(\[](feat\.|featuring)[^)\]]*[)\]]/gi, "");

const normalize = (title: string) =>
  cleanTitle(title).toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "")
    .replace(/[()\[\]-]/g, " ").replace(/\s+/g, " ").trim();

export type Hers = { title: string; artist: string; duration_ms: number };
export type Candidate = {
  id: string;
  name: string;
  duration_ms: number;
  artists: { name: string }[];
  external_ids?: { isrc?: string };
  album?: { images?: { url: string }[] };
};

export function bestMatch(hers: Hers, candidates: Candidate[]): Candidate | undefined {
  const gap = (c: Candidate) => Math.abs(hers.duration_ms - c.duration_ms);
  return candidates
    .filter((c) =>
      normalize(hers.title) === normalize(c.name) &&
      hers.artist.toLowerCase().includes(c.artists[0].name.toLowerCase()) &&
      gap(c) <= MAX_GAP_MS)
    .sort((a, b) => gap(a) - gap(b))[0];
}
