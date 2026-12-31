-- What Spotify is playing when sosu has no such song, so the card is not blank.
alter table public.sessions add column outside jsonb;
