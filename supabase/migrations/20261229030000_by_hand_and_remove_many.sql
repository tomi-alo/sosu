-- "Added by hand": a person chose this song, so it is not only there because a playlist has it. An import
-- never sets or clears it. The default keeps the functions already deployed working.
alter table public.mix_songs add column by_hand boolean not null default false;
update public.mix_songs set by_hand = true where source = 'search';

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
      update public.mix_songs set removed_at = null, taken_off_at = null, sync_status = 'pending', owner_id = p_owner, position = default,
        by_hand = true
      where mix_id = p_mix and removed_at is not null
        and (spotify_track_id = song.spotify_track_id or isrc = song.isrc);
      get diagnostics n = row_count;
      if n > 0 then
        added := added + n;
        continue;
      end if;
    end if;
    insert into public.mix_songs (mix_id, owner_id, source, title, artist, duration_ms, isrc, spotify_track_id, image_url, match_status, import_id, by_hand)
    values (p_mix, p_owner, p_source, song.title, song.artist, song.duration_ms, song.isrc, song.spotify_track_id, song.image_url,
            case when song.spotify_track_id is null then 'pending' else 'matched' end, p_import, p_source = 'search')
    on conflict do nothing;
    get diagnostics n = row_count;
    added := added + n;
    -- already here from a playlist: choosing it in search still says a person wanted it
    if p_source = 'search' and n = 0 then
      update public.mix_songs set by_hand = true
      where mix_id = p_mix and removed_at is null and (spotify_track_id = song.spotify_track_id or isrc = song.isrc);
    end if;
  end loop;
  return added;
end;
$$;

create or replace function public.mix_add_song(p_song uuid, p_mix uuid)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  song public.mix_songs;
  n integer;
begin
  select * into song from public.mix_songs where id = p_song and match_status = 'matched' and removed_at is null;
  if song.id is null or not private.is_member(song.mix_id) or not private.is_member(p_mix) then
    raise exception 'That song cannot be copied.';
  end if;
  update public.mix_songs set removed_at = null, taken_off_at = null, sync_status = 'pending', position = default, by_hand = true
  where mix_id = p_mix and removed_at is not null
    and (spotify_track_id = song.spotify_track_id or isrc = song.isrc);
  get diagnostics n = row_count;
  if n > 0 then
    return true;
  end if;
  insert into public.mix_songs (mix_id, owner_id, source, title, artist, duration_ms, isrc, spotify_track_id, image_url, match_status, by_hand)
  values (p_mix, song.owner_id, song.source, song.title, song.artist, song.duration_ms, song.isrc, song.spotify_track_id,
    song.image_url, 'matched', true)
  on conflict do nothing;
  get diagnostics n = row_count;
  return n > 0;
end;
$$;

-- Many songs out of one Mix, all or nothing. A function, so hundreds of ids never travel in a web address.
-- false = one of them is not in that Mix, and nothing was touched. Who may ask is checked by remove-song.
create function public.remove_songs(p_mix uuid, p_songs uuid[])
returns boolean language plpgsql set search_path = ''
as $$
begin
  -- locked, so none can go away between the count and the update
  if (select count(*) from (select 1 from public.mix_songs where mix_id = p_mix and id = any(p_songs) for update) there)
     <> (select count(distinct wanted) from unnest(p_songs) wanted) then
    return false;
  end if;
  update public.mix_songs set removed_at = now(), taken_off_at = null
  where mix_id = p_mix and id = any(p_songs) and removed_at is null;
  return true;
end;
$$;

revoke execute on function public.remove_songs(uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.remove_songs(uuid, uuid[]) to service_role;
