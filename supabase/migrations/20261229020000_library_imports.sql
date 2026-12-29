-- "library": songs she picked from a playlist read on her iPhone, so there is no link to keep.
alter table public.imports drop constraint imports_kind_check;
alter table public.imports add constraint imports_kind_check check (kind in ('link', 'spotify', 'library'));

-- A name twice in one list is caught by mix_songs_unique_unmatched, through "on conflict".
create or replace function public.import_songs(p_mix uuid, p_owner uuid, p_source text, p_songs jsonb, p_import uuid default null)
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
      with ordinality as s
    -- Her songs arrive without an ID, so title + artist is what makes one "already here". Looked up once for the
    -- whole list: once per song, a pick of 2000 took longer than a statement is allowed.
    where p_source <> 'apple_playlist' or (lower(s.title), lower(s.artist)) not in (
      select lower(m.title), lower(m.artist) from public.mix_songs m where m.mix_id = p_mix and m.source = p_source)
    order by s.ordinality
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
