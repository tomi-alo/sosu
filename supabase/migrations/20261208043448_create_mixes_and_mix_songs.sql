-- Slice 1: the first two tables, locked.
-- A migration = a file that describes one change to the database. It is saved in git, so the
-- database can always be rebuilt from the files.

-- ---------------------------------------------------------------------------------------------
-- A small helper: stamps "now" into updated_at whenever a row changes.
-- A trigger = code the database runs by itself when a row is inserted or updated.
-- ---------------------------------------------------------------------------------------------
create function public.set_updated_at()
returns trigger                                   -- a trigger function must return "trigger"
language plpgsql                                  -- the language the function body is written in
set search_path = ''                              -- safety: the function can't be tricked by other schemas
as $$
begin
  new.updated_at = now();                         -- "new" = the row as it is about to be saved
  return new;                                     -- hand the row back so the save goes ahead
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- mixes: one row per Mix (e.g. "Car Mix").
-- ---------------------------------------------------------------------------------------------
create table public.mixes (
  id uuid primary key default gen_random_uuid(),  -- random unique id, made by the database
  name text not null,                             -- "Car Mix"
  spotify_playlist_id text,                       -- empty until the Spotify copy exists
  created_at timestamptz not null default now(),  -- when the row was added (with time zone)
  updated_at timestamptz not null default now()   -- when it last changed (kept fresh by the trigger)
);

-- ---------------------------------------------------------------------------------------------
-- mix_songs: the songs in a Mix. One row per song, from the moment we scrape it.
-- ---------------------------------------------------------------------------------------------
create table public.mix_songs (
  id uuid primary key default gen_random_uuid(),
  mix_id uuid not null
    references public.mixes (id)                  -- must point at a real Mix
    on delete cascade,                            -- delete a Mix and its songs go with it

  -- what she (or he) gave us: always there
  title text not null,
  artist text not null,
  duration_ms integer,                            -- song length in milliseconds, used to help matching
  source text not null,                           -- where it came from, e.g. 'apple_playlist'

  -- the result of matching it on Spotify: empty until matched
  isrc text,                                      -- the song's global id
  spotify_track_id text,                          -- Spotify's own id for it

  match_status text not null default 'pending'
    check (match_status in ('pending', 'matched', 'unmatched')),   -- only these 3 values allowed
  sync_status text not null default 'pending'
    check (sync_status in ('pending', 'sent', 'failed')),          -- has it reached Spotify yet?

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- "Same song twice" rules (a unique index = the database refuses a second row that looks the same).
-- Once matched: same ISRC in the same Mix is the same song. Rows with no ISRC are skipped here.
create unique index mix_songs_unique_isrc
  on public.mix_songs (mix_id, isrc)
  where isrc is not null;

-- Not matched yet: same title + artist + source in the same Mix is the same song.
-- (Length is NOT part of this rule: it can be a few hundred ms off between Apple and Spotify.)
create unique index mix_songs_unique_unmatched
  on public.mix_songs (mix_id, lower(title), lower(artist), source)
  where isrc is null;

-- Speeds up "which songs in this Mix still need sending?" (the re-run after a half-finished import).
create index mix_songs_sync_idx
  on public.mix_songs (mix_id, sync_status);

-- Attach the helper to both tables: every update refreshes updated_at.
create trigger mixes_set_updated_at
  before update on public.mixes
  for each row execute function public.set_updated_at();

create trigger mix_songs_set_updated_at
  before update on public.mix_songs
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------------------------
-- The lock. RLS (Row Level Security) ON, and NO policies = the phones can read and write nothing.
-- Phone rules come in a later slice, once we've decided who may see what.
-- (The project setting already turns RLS on for new tables; saying it here too means the lock is
--  in the file, so a rebuilt database is locked even if that setting is different.)
-- ---------------------------------------------------------------------------------------------
alter table public.mixes enable row level security;
alter table public.mix_songs enable row level security;

-- "Grant API access to new tables" is OFF on this project, so nothing is opened automatically.
-- Open exactly what the server function needs: service_role = the server-side key's role.
-- (It skips RLS, but it still needs permission to use the table at all.)
-- anon / authenticated (the phones) get nothing.
grant select, insert, update, delete on public.mixes to service_role;
grant select, insert, update, delete on public.mix_songs to service_role;
