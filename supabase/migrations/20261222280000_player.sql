-- Pause, resume, next and "play this now", and Tomi's answer on the heart.

alter table public.sessions add column skipped_at timestamptz; -- the last "next", so two taps skip once

create function public.claim_skip(p_session uuid)
returns boolean language plpgsql set search_path = ''
as $$
begin
  update public.sessions set skipped_at = now()
  where id = p_session and (skipped_at is null or skipped_at < now() - interval '2 seconds');
  return found;
end;
$$;
revoke execute on function public.claim_skip(uuid) from public, anon, authenticated;
grant execute on function public.claim_skip(uuid) to service_role;

-- A shared song keeps the heart of whoever's copy went in first. Her songs are written before they are
-- matched, so when one turns out to be a track added after it, the heart moves to that row.
create or replace function public.set_match(p_song uuid, p_track text, p_isrc text)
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
    update public.mix_songs set match_status = 'matched', spotify_track_id = p_track, isrc = p_isrc where id = p_song;
    return;
  end if;
  update public.mix_songs set match_status = 'duplicate' where id = p_song;
  if song.created_at < twin.created_at then
    update public.mix_songs set owner_id = song.owner_id where id = twin.id;
  end if;
end;
$$;
