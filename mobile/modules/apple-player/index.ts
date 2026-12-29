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
export type LibrarySong = { title: string; artist: string; durationMs: number };
export type AppleLibrary = {
  authorize(): Promise<boolean>; // permission only, no subscription needed to read
  playlists(): Promise<LibraryPlaylist[]>;
  songs(playlistId: string): Promise<LibrarySong[]>; // rejects if the playlist is gone
};

export const appleLibrary = requireOptionalNativeModule<AppleLibrary>('AppleLibrary');
