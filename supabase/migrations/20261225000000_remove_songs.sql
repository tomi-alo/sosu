-- Removing a song. The row stays as a memory that it is not wanted, so a resync cannot bring it back.
alter table public.mix_songs add column removed_at timestamptz;
-- set once the song is certainly out of the Spotify copy; sync_status cannot say that after a lost reply
alter table public.mix_songs add column taken_off_at timestamptz;

create or replace function public.import_songs(p_mix uuid, p_owner uuid, p_source text, p_songs jsonb)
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
    insert into public.mix_songs (mix_id, owner_id, source, title, artist, duration_ms, isrc, spotify_track_id, image_url, match_status)
    values (p_mix, p_owner, p_source, song.title, song.artist, song.duration_ms, song.isrc, song.spotify_track_id, song.image_url,
            case when song.spotify_track_id is null then 'pending' else 'matched' end)
    on conflict do nothing;
    get diagnostics n = row_count;
    added := added + n;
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
  update public.mix_songs set removed_at = null, taken_off_at = null, sync_status = 'pending', position = default
  where mix_id = p_mix and removed_at is not null
    and (spotify_track_id = song.spotify_track_id or isrc = song.isrc);
  get diagnostics n = row_count;
  if n > 0 then
    return true;
  end if;
  insert into public.mix_songs (mix_id, owner_id, source, title, artist, duration_ms, isrc, spotify_track_id, image_url, match_status)
  values (p_mix, song.owner_id, song.source, song.title, song.artist, song.duration_ms, song.isrc, song.spotify_track_id,
    song.image_url, 'matched')
  on conflict do nothing;
  get diagnostics n = row_count;
  return n > 0;
end;
$$;

create or replace function public.queue_add(p_mix uuid, p_song uuid)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  song public.mix_songs;
begin
  if not private.is_member(p_mix) then
    raise exception 'You are not in that Mix.';
  end if;
  select * into song from public.mix_songs where id = p_song and match_status = 'matched' and removed_at is null;
  if song.id is null or not private.is_member(song.mix_id) then
    raise exception 'That song cannot be played from this Mix.';
  end if;
  return private.append_to_queue(p_mix, auth.uid(), song.owner_id, song.spotify_track_id, song.isrc,
    song.title, song.artist, song.duration_ms);
end;
$$;
