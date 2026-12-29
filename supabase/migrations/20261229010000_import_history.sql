-- What each import brought in, so it can be looked back at.
create table public.imports (
  id uuid primary key default gen_random_uuid(),
  mix_id uuid not null references public.mixes (id) on delete cascade,
  run_id uuid not null,   -- made by the phone, so the many calls of one import are one line
  person_id uuid references public.people (user_id) on delete set null,
  kind text not null check (kind in ('link', 'spotify')),
  source text not null,   -- her link, or his playlist's id
  name text not null,
  created_at timestamptz not null default now(),
  unique (mix_id, run_id, source)
);
alter table public.imports enable row level security;
revoke all on public.imports from anon, authenticated, service_role;
grant select, insert, update, delete on public.imports to service_role;
grant select on public.imports to authenticated;
create policy imports_read on public.imports for select to authenticated using (private.is_member(mix_id));

-- the import that first brought a song in
alter table public.mix_songs add column import_id uuid references public.imports (id) on delete set null;
create index mix_songs_import on public.mix_songs (import_id);

-- dropped first: a second version with one more argument would make the old four-argument call ambiguous
drop function public.import_songs(uuid, uuid, text, jsonb);

create function public.import_songs(p_mix uuid, p_owner uuid, p_source text, p_songs jsonb, p_import uuid default null)
returns integer language plpgsql set search_path = ''
as $$
declare
  song record;
  added integer := 0;
  n integer;
begin
  for song in
    select s.* from rows from (jsonb_to_recordset(p_songs)
      as (title text, artist text, duration_ms integer, isrc text, spotify_track_id text, image_url text))
      with ordinality as s order by s.ordinality
  loop
    -- Adding by hand is the one way a removed song comes back. An import leaves it removed.
    if p_source = 'search' then
      update public.mix_songs set removed_at = null, taken_off_at = null, sync_status = 'pending', owner_id = p_owner, position = default
      where mix_id = p_mix and removed_at is not null
        and (spotify_track_id = song.spotify_track_id or isrc = song.isrc);
      get diagnostics n = row_count;
      if n > 0 then
        added := added + n;
        continue;
      end if;
    end if;
    -- Her songs arrive without an ID, so title + artist is what makes one "already here".
    continue when p_source = 'apple_playlist' and exists (
      select 1 from public.mix_songs m where m.mix_id = p_mix and m.source = p_source
        and lower(m.title) = lower(song.title) and lower(m.artist) = lower(song.artist));
    insert into public.mix_songs (mix_id, owner_id, source, title, artist, duration_ms, isrc, spotify_track_id, image_url, match_status, import_id)
    values (p_mix, p_owner, p_source, song.title, song.artist, song.duration_ms, song.isrc, song.spotify_track_id, song.image_url,
            case when song.spotify_track_id is null then 'pending' else 'matched' end, p_import)
    on conflict do nothing;
    get diagnostics n = row_count;
    added := added + n;
  end loop;
  return added;
end;
$$;

revoke execute on function public.import_songs(uuid, uuid, text, jsonb, uuid) from public, anon, authenticated;
grant execute on function public.import_songs(uuid, uuid, text, jsonb, uuid) to service_role;
