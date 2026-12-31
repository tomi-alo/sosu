-- Which songs a playlist was seen to hold, and whether someone picked them one by one. Resync will need both.
alter table public.imports add column picked boolean not null default false;
alter table public.imports add column songs jsonb;

-- dropped first: a second version with one more argument would make the old five-argument call ambiguous
drop function public.import_songs(uuid, uuid, text, jsonb, uuid);

create function public.import_songs(p_mix uuid, p_owner uuid, p_source text, p_songs jsonb, p_import uuid default null,
  p_revive boolean default false)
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
      select lower(m.title), lower(m.artist) from public.mix_songs m where m.mix_id = p_mix and m.source = p_source
        and (not p_revive or m.removed_at is null))
    order by s.ordinality
  loop
    -- A removed song comes back only when someone chooses it: in search, or by ticking it. A tick is not "by hand".
    if p_source = 'search' or p_revive then
      update public.mix_songs set removed_at = null, taken_off_at = null, sync_status = 'pending', owner_id = p_owner, position = default,
        by_hand = by_hand or p_source = 'search'
      where mix_id = p_mix and removed_at is not null and match_status <> 'duplicate'
        and (spotify_track_id = song.spotify_track_id or isrc = song.isrc
          or (p_source = 'apple_playlist' and lower(title) = lower(song.title) and lower(artist) = lower(song.artist)));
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

revoke execute on function public.import_songs(uuid, uuid, text, jsonb, uuid, boolean) from public, anon, authenticated;
grant execute on function public.import_songs(uuid, uuid, text, jsonb, uuid, boolean) to service_role;
