// Words and limits that code makes decisions with. A misspelt name fails the type check; a misspelt word
// in quotes would not. The database has its own copy of the status words (see migrations), and the app
// has its own file (mobile/words.ts), so renaming a value for real takes more than changing it here.

export const SERVICE = { spotify: "spotify", apple: "apple" } as const;

// the app waits on some of these, so they match mobile/words.ts
export const CODE = {
  noDevice: "no_device",
  importRunning: "import_running",
  reconnectSpotify: "reconnect_spotify",
  connectSpotify: "connect_spotify",
  spotifyUnreachable: "spotify_unreachable",
  spotifyNoAnswer: "spotify_no_answer",
} as const;

// Three separate lists on purpose: "sent" and "pending" mean different things in each.
export const QUEUE = { waiting: "waiting", sent: "sent", played: "played", unconfirmed: "unconfirmed" } as const;
export const MATCH = { pending: "pending", matched: "matched", unmatched: "unmatched", duplicate: "duplicate" } as const;
export const SYNC = { pending: "pending", sent: "sent", failed: "failed" } as const;

// her phone reports every second while it can hear us
export const HER_PHONE_AWAKE_MS = 10_000;

// Spotify can take a moment to report a change. Looks started before this has passed are ignored.
export const SETTLE_MS = 3000;

// how long a start may keep looks from being believed, if it never gets to say it is done
export const HOLD_LOOKS_MS = 5000;

// no "g" flag: a shared pattern with one remembers where it stopped
export const UUID = /^[0-9a-f-]{36}$/i;
