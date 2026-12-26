// Words the app makes decisions with, and names it shows in more than one place. The server has its own
// file (supabase/functions/_shared/words.ts), so these must be kept in step with it by hand.

export const SERVICE = { spotify: 'spotify', apple: 'apple' } as const;
export const SERVICE_NAME = { spotify: 'Spotify', apple: 'Apple Music' } as const;

export const CODE = { offline: 'offline', noDevice: 'no_device', importRunning: 'import_running' } as const;
