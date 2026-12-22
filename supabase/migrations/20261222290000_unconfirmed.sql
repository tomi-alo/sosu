-- Spotify's reply to "add to queue" can be lost. Tomi's rule: never send it again. It is marked
-- "unconfirmed" so the phones can say so, and whoever wants it queues it again.

alter table public.queue_items drop constraint queue_items_status_check;
alter table public.queue_items add constraint queue_items_status_check
  check (status in ('waiting', 'sent', 'played', 'removed', 'refused', 'unconfirmed'));

-- Two in a row means Spotify is in trouble: stop until a new song starts, or an outage empties the queue.
alter table public.sessions add column lost_in_a_row integer not null default 0;

create function public.lose_queue_item(p_item uuid)
returns void language plpgsql set search_path = ''
as $$
declare
  drive uuid;
begin
  update public.queue_items set status = 'unconfirmed' where id = p_item and status = 'sent'
    returning session_id into drive;
  if found then
    update public.sessions set lost_in_a_row = lost_in_a_row + 1 where id = drive;
  end if;
end;
$$;
revoke execute on function public.lose_queue_item(uuid) from public, anon, authenticated;
grant execute on function public.lose_queue_item(uuid) to service_role;

create or replace function public.claim_next(p_session uuid)
returns jsonb language plpgsql set search_path = ''
as $$
declare
  item public.queue_items;
begin
  perform 1 from public.sessions where id = p_session and ended_at is null and lost_in_a_row < 2 for update;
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

create or replace function public.observe_playback(p_session uuid, p_playing boolean, p_track text, p_progress integer,
  p_device_id text, p_device_name text, p_looked_at timestamptz)
returns void language plpgsql set search_path = ''
as $$
declare
  drive public.sessions;
  mine public.queue_items;
  late uuid;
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
    update public.sessions set lost_in_a_row = 0 where id = p_session;
    select * into mine from public.queue_items where session_id = p_session and status = 'sent';
    select id into late from public.queue_items
      where session_id = p_session and status = 'unconfirmed' and spotify_track_id = p_track
      order by position limit 1;
    if mine.spotify_track_id = p_track then
      update public.queue_items set status = 'played' where id = mine.id;
    elsif late is not null then
      update public.queue_items set status = 'played' where id = late; -- it did arrive, so it is no sign of a skip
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

-- An unconfirmed song may be cleared off the list; anything else follows the old rule.
create or replace function public.queue_remove(p_item uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  item public.queue_items;
begin
  update public.queue_items set status = 'removed'
    where id = p_item and status = 'unconfirmed' and private.is_member(mix_id);
  if not found then
    item := private.waiting_item(p_item); -- once: inside the WHERE below it would run for every row
    update public.queue_items set status = 'removed' where id = item.id;
  end if;
end;
$$;
