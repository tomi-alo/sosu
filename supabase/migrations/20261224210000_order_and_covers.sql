-- Songs keep the order they were read in, and bring their album cover.

-- One import is one transaction, so created_at is the same for all of its songs and cannot order them.
alter table public.mix_songs add column position bigint generated always as identity;
alter table public.mix_songs add column image_url text;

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

-- Her songs get their cover from the Spotify track they matched. The default keeps the old call working.
drop function public.set_match(uuid, text, text);
create function public.set_match(p_song uuid, p_track text, p_isrc text, p_image text default null)
returns void language plpgsql set search_path = ''
as $$
declare
  song public.mix_songs;
  twin public.mix_songs;
begin
  select * into song from public.mix_songs where id = p_song;
  if p_track is null then
    update public.mix_songs set match_status = 'unmatched' where id = p_song;
    return;
  end if;
  select * into twin from public.mix_songs where mix_id = song.mix_id and id <> p_song
    and (spotify_track_id = p_track or isrc = p_isrc) limit 1;
  if twin.id is null then
    update public.mix_songs set match_status = 'matched', spotify_track_id = p_track, isrc = p_isrc, image_url = p_image
    where id = p_song;
    return;
  end if;
  update public.mix_songs set match_status = 'duplicate' where id = p_song;
  if song.created_at < twin.created_at then
    update public.mix_songs set owner_id = song.owner_id where id = twin.id;
  end if;
end;
$$;
revoke execute on function public.set_match(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.set_match(uuid, text, text, text) to service_role;
