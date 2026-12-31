// Apple Music playback on this phone. Null where the native part is not built in (tests, Expo Go, old builds).
import { requireOptionalNativeModule } from 'expo';

export type Wanted = { trackId: string; isrc: string | null; title: string; artist: string };

export type ApplePlayer = {
  authorize(): Promise<boolean>; // false = no permission or no Apple Music subscription
  start(songs: Wanted[], positionMs: number): Promise<string[]>; // returns the trackIds Apple Music lacks
  setUpcoming(songs: Wanted[]): Promise<void>;
  play(): Promise<void>;
  pause(): Promise<void>;
  next(): Promise<void>;
  previous(): Promise<void>;
  state(): Promise<{ trackId: string | null; playing: boolean; progressMs: number }>;
};

export const applePlayer = requireOptionalNativeModule<ApplePlayer>('ApplePlayer');

export type LibraryPlaylist = { id: string; name: string; songs: number };
export type LibrarySong = { id?: string; title: string; artist: string; durationMs: number }; // id: newer builds
// artId: what ApplePlaylistArt draws, when it is surely the same playlist and has a cover. cover: its first song's
export type PlaylistCover = { id: string; artId: string | null; cover: string | null };
export type AppleLibrary = {
  authorize(): Promise<boolean>; // permission only, no subscription needed to read
  playlists(): Promise<LibraryPlaylist[]>;
  songs(playlistId: string): Promise<LibrarySong[]>; // rejects if the playlist is gone
  // only a build with covers has these two
  songCovers?(songIds: string[]): Promise<Record<string, string>>; // song id -> picture file, when it has one
  playlistCovers?(): Promise<PlaylistCover[]>;
};

export const appleLibrary = requireOptionalNativeModule<AppleLibrary>('AppleLibrary');
