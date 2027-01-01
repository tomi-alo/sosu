// Apple Music playback on this phone. Null where the native part is not built in (tests, Expo Go, old builds).
import { requireOptionalNativeModule } from 'expo';

export type Wanted = { trackId: string; isrc: string | null; title: string; artist: string };

// Where the player is in its own list, null if it cannot tell. count shows if it dropped or added songs by itself
export type Lined = { place: number | null; count: number; missing: string[] };

export type ApplePlayer = {
  authorize(): Promise<boolean>; // false = no permission or no Apple Music subscription
  start(songs: Wanted[], positionMs: number): Promise<string[]>; // returns the trackIds Apple Music lacks
  // where the player was when its list changed, and the trackIds Apple Music lacks. Nothing from older builds
  setUpcoming(songs: Wanted[]): Promise<Lined | void>;
  play(): Promise<void>;
  pause(): Promise<void>;
  next(): Promise<void>;
  previous(): Promise<void>;
  // no place from older builds
  state(): Promise<{ trackId: string | null; playing: boolean; progressMs: number; place?: number | null; count?: number }>;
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
