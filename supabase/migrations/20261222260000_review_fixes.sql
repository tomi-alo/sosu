-- Fixes from the adversarial review of 2026-12-22.

-- A successful renewal is always worth keeping, even if another one was just told the key is dead.
create or replace function public.save_spotify_renewal(
  p_started_with text, p_access_token text, p_expires_in integer, p_new_refresh_token text
) returns boolean language plpgsql set search_path = ''
as $$
begin
  if p_new_refresh_token <> p_started_with then
    insert into public.token_events (reason) values ('Spotify sent a new master key.');
  end if;
  update public.spotify_login set
    access_token = p_access_token,
    access_expires_at = now() + make_interval(secs => p_expires_in),
    refresh_token = coalesce(p_new_refresh_token, refresh_token),
    needs_reconnect = false,
    unreachable = false
  where refresh_token = p_started_with;
  return found;
end;
$$;

-- "refused": Spotify would not take the song, three times. It stops blocking the ones behind it.
alter table public.queue_items add column refusals integer not null default 0;
alter table public.queue_items drop constraint queue_items_status_check;
alter table public.queue_items add constraint queue_items_status_check
  check (status in ('waiting', 'sent', 'played', 'removed', 'refused'));

create function public.refuse_queue_item(p_item uuid)
returns void language sql set search_path = ''
as $$
  update public.queue_items set refusals = refusals + 1,
    status = case when refusals >= 2 then 'refused' else 'waiting' end
  where id = p_item and status = 'sent'
$$;
revoke execute on function public.refuse_queue_item(uuid) from public, anon, authenticated;
grant execute on function public.refuse_queue_item(uuid) to service_role;

-- When the newest look at Spotify started, so a slow, older one is not read as news.
alter table public.sessions add column looked_at timestamptz;

drop function public.observe_playback(uuid, boolean, text, integer, text, text);
create function public.observe_playback(p_session uuid, p_playing boolean, p_track text, p_progress integer,
  p_device_id text, p_device_name text, p_looked_at timestamptz)
returns void language plpgsql set search_path = ''
as $$
declare
  drive public.sessions;
  mine public.queue_items;
begin
  select * into drive from public.sessions where id = p_session and ended_at is null for update;
  if drive.id is null or p_looked_at < drive.looked_at then
    return;
  end if;
  if not p_playing then
    update public.sessions set is_playing = false, looked_at = p_looked_at where id = p_session;
    return;
  end if;
  -- A new song, or the same one from much earlier.
  if drive.current_track_id is distinct from p_track or p_progress < coalesce(drive.progress_ms, 0) - 5000 then
    select * into mine from public.queue_items where session_id = p_session and status = 'sent';
    if mine.spotify_track_id = p_track then
      update public.queue_items set status = 'played' where id = mine.id;
    elsif mine.id is not null and drive.current_track_id is not null and drive.current_track_id <> p_track then
      if drive.changes_since_sent >= 1 then
        update public.queue_items set status = 'played' where id = mine.id;
      else
        update public.sessions set changes_since_sent = 1 where id = p_session;
      end if;
    end if;
  end if;
  update public.sessions set is_playing = true, current_track_id = p_track, progress_ms = p_progress,
    last_activity_at = now(), device_id = p_device_id, device_name = p_device_name, looked_at = p_looked_at
  where id = p_session;
end;
$$;
revoke execute on function public.observe_playback(uuid, boolean, text, integer, text, text, timestamptz)
  from public, anon, authenticated;
grant execute on function public.observe_playback(uuid, boolean, text, integer, text, text, timestamptz) to service_role;

-- The timer writes a record every run. Keep a day of them.
select cron.schedule('sosu-tick-cleanup', '17 4 * * *',
  $job$ delete from cron.job_run_details where end_time < now() - interval '1 day' $job$);
