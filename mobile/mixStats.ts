// "128 songs · 7h 41m". A song of unknown length adds nothing, so the time is left off when none is known.
export function mixStats(songs: { seconds: number }[]) {
  const count = `${songs.length} ${songs.length === 1 ? 'song' : 'songs'}`;
  const seconds = songs.reduce((sum, song) => sum + song.seconds, 0);
  if (!seconds) return count;
  const minutes = Math.max(1, Math.round(seconds / 60));
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  const time = !hours ? `${rest} min` : rest ? `${hours}h ${rest}m` : `${hours}h`;
  return `${count} · ${time}`;
}
