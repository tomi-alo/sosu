-- Either phone can host a drive, and there can be more than one Mix.
--
-- A Spotify drive is run by the server. An Apple Music drive is run by her phone, which plays the music
-- itself, reports what it is playing and picks up the other phone's taps.

alter table public.sessions add column host_id uuid references public.people (user_id) on delete set null;
alter table public.sessions add column service text not null default 'spotify' check (service in ('spotify', 'apple'));
alter table public.sessions add column epoch integer not null default 0; -- goes up when the host changes
update public.sessions set host_id = started_by;

-- The other phone's taps, waiting for her phone to pick them up.
create table public.host_commands (
  id bigint generated always as identity primary key,
  session_id uuid not null references public.sessions (id) on delete cascade,
  action text not null check (action in ('pause', 'resume', 'next', 'previous', 'play')),
  track_id text,
  item_id uuid,
  created_at timestamptz not null default now()
);
alter table public.host_commands enable row level security;
revoke all on public.host_commands from anon, authenticated, service_role;
grant select, insert, delete on public.host_commands to service_role;

create or replace function public.start_session(p_mix uuid, p_who uuid, p_device_id text default null, p_device_name text default null)
returns jsonb language plpgsql set search_path = ''
as $$
declare
  drive public.sessions;
begin
  perform public.end_idle_sessions();
  update public.sessions set ended_at = now(), is_playing = false where ended_at is null and mix_id <> p_mix;
  insert into public.sessions (mix_id, started_by, host_id, service, device_id, device_name)
    values (p_mix, p_who, p_who, coalesce((select service from public.people where user_id = p_who), 'spotify'),
      p_device_id, p_device_name)
    on conflict (mix_id) where ended_at is null do nothing
    returning * into drive;
  if found then
    return to_jsonb(drive) || '{"created": true}';
  end if;
  select * into drive from public.sessions where mix_id = p_mix and ended_at is null;
  return to_jsonb(drive) || '{"created": false}';
end;
$$;

-- A sleeping phone reports nothing while its music plays on, so an Apple drive gets longer.
create or replace function public.end_idle_sessions()
returns void language sql set search_path = ''
as $$
  update public.sessions set ended_at = now(), is_playing = false
  where ended_at is null
    and last_activity_at < now() - case service when 'apple' then interval '3 hours' else interval '1 hour' end
$$;

-- Hands the drive to the other phone. False if someone else got there first.
create function public.take_over(p_session uuid, p_who uuid, p_epoch integer, p_device_name text)
returns boolean language plpgsql set search_path = ''
as $$
begin
  update public.sessions set host_id = p_who,
    service = (select service from public.people where user_id = p_who),
    epoch = epoch + 1, device_id = null, device_name = p_device_name, is_playing = true,
    looked_at = now(), last_activity_at = now(), changes_since_sent = 0, lost_in_a_row = 0
  where id = p_session and epoch = p_epoch and ended_at is null;
  if not found then
    return false;
  end if;
  update public.queue_items set status = 'waiting' where session_id = p_session and status = 'sent';
  delete from public.host_commands where session_id = p_session;
  return true;
end;
$$;
revoke execute on function public.take_over(uuid, uuid, integer, text) from public, anon, authenticated;
grant execute on function public.take_over(uuid, uuid, integer, text) to service_role;

-- Her phone says what it is playing and gets the taps that arrived. "host": false means stop playing.
create function public.host_report(p_session uuid, p_epoch integer, p_playing boolean, p_track text,
  p_progress integer, p_played uuid[] default '{}')
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  taps jsonb;
begin
  update public.sessions set is_playing = p_playing, current_track_id = coalesce(p_track, current_track_id),
    progress_ms = p_progress, looked_at = now(), last_activity_at = now()
  where id = p_session and epoch = p_epoch and ended_at is null and host_id = auth.uid() and service = 'apple';
  if not found then
    return jsonb_build_object('host', false, 'commands', '[]'::jsonb);
  end if;
  update public.queue_items set status = 'played'
    where session_id = p_session and status = 'waiting' and id = any (p_played);
  -- a tap that waited half a minute is no longer what anyone wants
  with taken as (delete from public.host_commands where session_id = p_session returning *)
  select coalesce(jsonb_agg(jsonb_build_object('action', action, 'trackId', track_id, 'itemId', item_id) order by id), '[]'::jsonb)
    into taps from taken where created_at > now() - interval '30 seconds';
  return jsonb_build_object('host', true, 'commands', taps);
end;
$$;
revoke execute on function public.host_report(uuid, integer, boolean, text, integer, uuid[]) from public, anon;
grant execute on function public.host_report(uuid, integer, boolean, text, integer, uuid[]) to authenticated, service_role;

-- The drive that is on, whichever Mix it is playing.
create function public.current_drive()
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  perform public.end_idle_sessions();
  return (select to_jsonb(s) from public.sessions s
    where s.ended_at is null and private.is_member(s.mix_id) order by s.started_at desc limit 1);
end;
$$;

-- Playing a song from another Mix moves the drive, and its queue, to that Mix.
create function public.move_drive(p_session uuid, p_mix uuid)
returns void language plpgsql set search_path = ''
as $$
begin
  update public.sessions set ended_at = now(), is_playing = false where ended_at is null and mix_id = p_mix and id <> p_session;
  update public.sessions set mix_id = p_mix where id = p_session;
  update public.queue_items set mix_id = p_mix where session_id = p_session;
end;
$$;
revoke execute on function public.move_drive(uuid, uuid) from public, anon, authenticated;
grant execute on function public.move_drive(uuid, uuid) to service_role;

create function public.create_mix(p_name text)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  wanted text := trim(coalesce(p_name, ''));
  made uuid;
begin
  if not private.is_person() then
    raise exception 'This account is not part of sosu.';
  end if;
  if length(wanted) not between 1 and 40 then
    raise exception 'Give the Mix a name of up to 40 letters.';
  end if;
  if exists (select 1 from public.mixes where lower(name) = lower(wanted)) then
    raise exception 'There is already a Mix with that name.';
  end if;
  insert into public.mixes (name) values (wanted) returning id into made;
  insert into public.mix_members (mix_id, user_id) select made, user_id from public.people;
  return made;
end;
$$;

-- "Add to another Mix": a copy that keeps its heart. False if it was already there.
create function public.mix_add_song(p_song uuid, p_mix uuid)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  song public.mix_songs;
  n integer;
begin
  select * into song from public.mix_songs where id = p_song and match_status = 'matched';
  if song.id is null or not private.is_member(song.mix_id) or not private.is_member(p_mix) then
    raise exception 'That song cannot be copied.';
  end if;
  insert into public.mix_songs (mix_id, owner_id, source, title, artist, duration_ms, isrc, spotify_track_id, image_url, match_status)
  values (p_mix, song.owner_id, song.source, song.title, song.artist, song.duration_ms, song.isrc, song.spotify_track_id,
    song.image_url, 'matched')
  on conflict do nothing;
  get diagnostics n = row_count;
  return n > 0;
end;
$$;

revoke execute on function public.current_drive(), public.create_mix(text), public.mix_add_song(uuid, uuid) from public, anon;
grant execute on function public.current_drive(), public.create_mix(text), public.mix_add_song(uuid, uuid) to authenticated, service_role;

-- A song from any Mix can be queued, not only from the one that is playing.
create or replace function public.queue_add(p_mix uuid, p_song uuid)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  song public.mix_songs;
begin
  if not private.is_member(p_mix) then
    raise exception 'You are not in that Mix.';
  end if;
  select * into song from public.mix_songs where id = p_song and match_status = 'matched';
  if song.id is null or not private.is_member(song.mix_id) then
    raise exception 'That song cannot be played from this Mix.';
  end if;
  return private.append_to_queue(p_mix, auth.uid(), song.owner_id, song.spotify_track_id, song.isrc,
    song.title, song.artist, song.duration_ms);
end;
$$;

-- Only a Spotify drive hands songs to Spotify.
create or replace function public.claim_next(p_session uuid)
returns jsonb language plpgsql set search_path = ''
as $$
declare
  item public.queue_items;
begin
  perform 1 from public.sessions where id = p_session and ended_at is null and lost_in_a_row < 2 and service = 'spotify' for update;
  if not found or exists (select 1 from public.queue_items where session_id = p_session and status = 'sent') then
    return null;
  end if;
  update public.queue_items set status = 'sent'
  where id = (select id from public.queue_items where session_id = p_session and status = 'waiting'
              order by position limit 1)
  returning * into item;
  if item.id is null then
    return null;
  end if;
  update public.sessions set changes_since_sent = 0 where id = p_session;
  return to_jsonb(item);
end;
$$;
