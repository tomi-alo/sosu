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
// one playlist as both of Apple's libraries see it. kitId: the one MusicKit playlist that is surely the same
export type CoverRow = { id: string; name: string; sameId: boolean; sameName: number; sameSongs: number; kitId: string | null; cover: string | null };
export type AppleLibrary = {
  authorize(): Promise<boolean>; // permission only, no subscription needed to read
  playlists(): Promise<LibraryPlaylist[]>;
  songs(playlistId: string): Promise<LibrarySong[]>; // rejects if the playlist is gone
  // only a build with covers has these two
  songCovers?(songIds: string[]): Promise<Record<string, string>>; // song id -> picture file, when it has one
  coverCheck?(): Promise<CoverRow[]>; // TEMPORARY, for the test build
};

export const appleLibrary = requireOptionalNativeModule<AppleLibrary>('AppleLibrary');
