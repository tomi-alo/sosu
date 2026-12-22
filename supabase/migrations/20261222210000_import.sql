-- Importing songs into a Mix.

-- owner_id is the heart: whose playlist the song came from, or who added it by hand. The first one in keeps it.
alter table public.mix_songs add column owner_id uuid references public.people (user_id) on delete set null;

-- "duplicate": her song turned out to be a track the Mix already has. The row stays, so a resync knows it.
alter table public.mix_songs drop constraint mix_songs_match_status_check;
alter table public.mix_songs add constraint mix_songs_match_status_check
  check (match_status in ('pending', 'matched', 'unmatched', 'duplicate'));

create unique index mix_songs_unique_track on public.mix_songs (mix_id, spotify_track_id)
  where spotify_track_id is not null;

alter table public.mixes add column apple_link text;             -- for "resync"
alter table public.mixes add column import_started_at timestamptz; -- set while an import runs

-- One import per Mix at a time. A crashed one stops blocking after 5 minutes.
create function public.claim_import(p_mix uuid)
returns boolean language plpgsql set search_path = ''
as $$
begin
  update public.mixes set import_started_at = now()
  where id = p_mix and (import_started_at is null or import_started_at < now() - interval '5 minutes');
  return found;
end;
$$;

-- Adds the songs that are new to the Mix and says how many that was.
create function public.import_songs(p_mix uuid, p_owner uuid, p_source text, p_songs jsonb)
returns integer language plpgsql set search_path = ''
as $$
declare
  song record;
  added integer := 0;
  n integer;
begin
  for song in
    select * from jsonb_to_recordset(p_songs)
      as s(title text, artist text, duration_ms integer, isrc text, spotify_track_id text)
  loop
    -- Her songs arrive without an ID, so title + artist is what makes one "already here".
    continue when p_source = 'apple_playlist' and exists (
      select 1 from public.mix_songs m where m.mix_id = p_mix and m.source = p_source
        and lower(m.title) = lower(song.title) and lower(m.artist) = lower(song.artist));
    insert into public.mix_songs (mix_id, owner_id, source, title, artist, duration_ms, isrc, spotify_track_id, match_status)
    values (p_mix, p_owner, p_source, song.title, song.artist, song.duration_ms, song.isrc, song.spotify_track_id,
            case when song.spotify_track_id is null then 'pending' else 'matched' end)
    on conflict do nothing;
    get diagnostics n = row_count;
    added := added + n;
  end loop;
  return added;
end;
$$;

-- Records what Spotify had for a waiting song. A null track means nothing matched.
create function public.set_match(p_song uuid, p_track text, p_isrc text)
returns void language plpgsql set search_path = ''
as $$
declare
  mix uuid := (select mix_id from public.mix_songs where id = p_song);
begin
  if p_track is null then
    update public.mix_songs set match_status = 'unmatched' where id = p_song;
  elsif exists (select 1 from public.mix_songs where mix_id = mix and id <> p_song
                and (spotify_track_id = p_track or isrc = p_isrc)) then
    update public.mix_songs set match_status = 'duplicate' where id = p_song;
  else
    update public.mix_songs set match_status = 'matched', spotify_track_id = p_track, isrc = p_isrc where id = p_song;
  end if;
end;
$$;

revoke execute on function
  public.claim_import(uuid), public.import_songs(uuid, uuid, text, jsonb), public.set_match(uuid, text, text)
  from public, anon, authenticated;
grant execute on function
  public.claim_import(uuid), public.import_songs(uuid, uuid, text, jsonb), public.set_match(uuid, text, text)
  to service_role;
