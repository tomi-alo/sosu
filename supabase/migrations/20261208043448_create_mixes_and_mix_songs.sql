-- Slice 1: the first two tables, locked.

-- Keeps updated_at fresh whenever a row changes.
create function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''                              -- can't be tricked by objects in other schemas
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create table public.mixes (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  spotify_playlist_id text,                       -- empty until the Spotify copy exists
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- One row per song, from the moment we scrape it.
create table public.mix_songs (
  id uuid primary key default gen_random_uuid(),
  mix_id uuid not null
    references public.mixes (id)
    on delete cascade,                            -- deleting a Mix deletes its songs

  title text not null,
  artist text not null,
  duration_ms integer,                            -- helps matching
  source text not null,                           -- e.g. 'apple_playlist'

  -- empty until matched on Spotify
  isrc text,
  spotify_track_id text,

  match_status text not null default 'pending'
    check (match_status in ('pending', 'matched', 'unmatched')),
  sync_status text not null default 'pending'
    check (sync_status in ('pending', 'sent', 'failed')),

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Once matched, the same ISRC in the same Mix is the same song.
create unique index mix_songs_unique_isrc
  on public.mix_songs (mix_id, isrc)
  where isrc is not null;

-- Before matching, same title + artist + source is the same song.
-- Length is left out on purpose: Apple and Spotify can differ by a few hundred ms.
create unique index mix_songs_unique_unmatched
  on public.mix_songs (mix_id, lower(title), lower(artist), source)
  where isrc is null;

-- For "which songs in this Mix still need sending?" after a half-finished import.
create index mix_songs_sync_idx
  on public.mix_songs (mix_id, sync_status);

create trigger mixes_set_updated_at
  before update on public.mixes
  for each row execute function public.set_updated_at();

create trigger mix_songs_set_updated_at
  before update on public.mix_songs
  for each row execute function public.set_updated_at();

-- The lock: RLS on with no policies, so the phones can read and write nothing.
-- Phone rules come in a later slice. The project setting already enables RLS on new tables;
-- repeating it here keeps a rebuilt database locked even if that setting differs.
alter table public.mixes enable row level security;
alter table public.mix_songs enable row level security;

-- "Grant API access to new tables" is off on this project, so only service_role (the server key) is opened.
-- It skips RLS but still needs permission to use the table. anon and authenticated (the phones) get nothing.
grant select, insert, update, delete on public.mixes to service_role;
grant select, insert, update, delete on public.mix_songs to service_role;
