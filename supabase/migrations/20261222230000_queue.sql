-- "Play next" for one drive. sosu keeps the order. Spotify's queue cannot be edited, so it only ever holds
-- one of our songs: the next one (Option A).

create table public.queue_items (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.sessions (id) on delete cascade,
  mix_id uuid not null references public.mixes (id) on delete cascade,
  spotify_track_id text not null,
  isrc text,
  title text not null,
  artist text not null,
  duration_ms integer,
  owner_id uuid references public.people (user_id) on delete set null,  -- the heart: whose song
  queued_by uuid references public.people (user_id) on delete set null, -- who put it in the queue
  position integer not null,
  status text not null default 'waiting' check (status in ('waiting', 'sent', 'played', 'removed')),
  created_at timestamptz not null default now()
);
-- The rule that stops two looks at the same moment from handing Spotify two songs.
create unique index queue_one_in_spotifys_hand on public.queue_items (session_id) where status = 'sent';
create index queue_items_order on public.queue_items (session_id, status, position);

-- Other songs that started since we handed one over. Two means ours was skipped before we saw it.
alter table public.sessions add column changes_since_sent integer not null default 0;

alter table public.queue_items enable row level security;
revoke all on public.queue_items from anon, authenticated, service_role;
grant select, insert, update, delete on public.queue_items to service_role;
grant select on public.queue_items to authenticated;
create policy queue_items_read on public.queue_items for select to authenticated using (private.is_member(mix_id));

-- The drive that is on, locked so that changes to its queue happen one after another.
create function private.lock_drive(p_mix uuid)
returns uuid language plpgsql set search_path = ''
as $$
declare
  drive uuid;
begin
  perform public.end_idle_sessions();
  select id into drive from public.sessions where mix_id = p_mix and ended_at is null for update;
  if drive is null then
    raise exception 'Nobody is on aux yet.';
  end if;
  update public.sessions set last_activity_at = now() where id = drive; -- a tap
  return drive;
end;
$$;

create function private.append_to_queue(p_mix uuid, p_who uuid, p_owner uuid, p_track text, p_isrc text,
  p_title text, p_artist text, p_ms integer)
returns uuid language plpgsql set search_path = ''
as $$
declare
  drive uuid := private.lock_drive(p_mix);
  item uuid;
begin
  insert into public.queue_items (session_id, mix_id, spotify_track_id, isrc, title, artist, duration_ms,
    owner_id, queued_by, position)
  values (drive, p_mix, p_track, p_isrc, p_title, p_artist, p_ms, p_owner, p_who,
    (select coalesce(max(position), 0) + 1 from public.queue_items where session_id = drive))
  returning id into item;
  return item;
end;
$$;

-- Queue a song that is in the Mix. It keeps that song's heart.
create function public.queue_add(p_mix uuid, p_song uuid)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  song public.mix_songs;
begin
  if not private.is_member(p_mix) then
    raise exception 'You are not in that Mix.';
  end if;
  select * into song from public.mix_songs where id = p_song and mix_id = p_mix and match_status = 'matched';
  if song.id is null then
    raise exception 'That song cannot be played from this Mix.';
  end if;
  return private.append_to_queue(p_mix, auth.uid(), song.owner_id, song.spotify_track_id, song.isrc,
    song.title, song.artist, song.duration_ms);
end;
$$;

-- Finds a waiting item of a drive that is on, for move and remove.
create function private.waiting_item(p_item uuid)
returns public.queue_items language plpgsql set search_path = ''
as $$
declare
  item public.queue_items;
begin
  select * into item from public.queue_items where id = p_item;
  if item.id is null or not private.is_member(item.mix_id) then
    raise exception 'That song is not in your queue.';
  end if;
  if private.lock_drive(item.mix_id) <> item.session_id then
    raise exception 'That drive is over.';
  end if;
  select * into item from public.queue_items where id = p_item; -- again: it may have changed while we waited
  if item.status <> 'waiting' then
    raise exception 'Spotify already has that song, so it cannot be changed.';
  end if;
  return item;
end;
$$;

-- p_place: 1 = play next.
create function public.queue_move(p_item uuid, p_place integer)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  item public.queue_items := private.waiting_item(p_item);
  ids uuid[];
  place integer;
begin
  select coalesce(array_agg(id order by position), '{}') into ids from public.queue_items
    where session_id = item.session_id and status = 'waiting' and id <> p_item;
  place := least(greatest(p_place, 1), cardinality(ids) + 1);
  ids := ids[1:place - 1] || p_item || ids[place:];
  update public.queue_items q set position = n.ordinality
    + (select coalesce(max(position), 0) from public.queue_items where session_id = item.session_id and status <> 'waiting')
    from unnest(ids) with ordinality as n (id, ordinality) where q.id = n.id;
end;
$$;

create function public.queue_remove(p_item uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  item public.queue_items := private.waiting_item(p_item);
begin
  update public.queue_items set status = 'removed' where id = item.id;
end;
$$;

-- What one look at Spotify means. All in one locked step, so three looks at once count a new song once.
create function public.observe_playback(p_session uuid, p_playing boolean, p_track text, p_progress integer,
  p_device_id text, p_device_name text)
returns void language plpgsql set search_path = ''
as $$
declare
  drive public.sessions;
  mine public.queue_items;
begin
  select * into drive from public.sessions where id = p_session and ended_at is null for update;
  if drive.id is null then
    return;
  end if;
  if not p_playing then
    update public.sessions set is_playing = false where id = p_session;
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
    last_activity_at = now(), device_id = p_device_id, device_name = p_device_name
  where id = p_session;
end;
$$;

-- The next song to give Spotify, marked as given. Nothing if Spotify still holds one.
create function public.claim_next(p_session uuid)
returns jsonb language plpgsql set search_path = ''
as $$
declare
  item public.queue_items;
begin
  perform 1 from public.sessions where id = p_session and ended_at is null for update;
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

revoke execute on all functions in schema private from public, anon;
revoke execute on function
  public.queue_add(uuid, uuid), public.queue_move(uuid, integer), public.queue_remove(uuid),
  public.observe_playback(uuid, boolean, text, integer, text, text), public.claim_next(uuid)
  from public, anon, authenticated;
grant execute on function public.queue_add(uuid, uuid), public.queue_move(uuid, integer), public.queue_remove(uuid)
  to authenticated, service_role;
grant execute on function
  public.observe_playback(uuid, boolean, text, integer, text, text), public.claim_next(uuid)
  to service_role;

-- The timer. Every 10 seconds, but it only calls the function while a drive is on. It does nothing until
-- the two secrets below exist (docs/BACKEND.md).
create extension if not exists pg_cron;
create extension if not exists pg_net;
select cron.schedule('sosu-tick', '10 seconds', $job$
  select net.http_post(
    url := u.decrypted_secret,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-tick-secret', s.decrypted_secret),
    body := '{}'::jsonb)
  from vault.decrypted_secrets u, vault.decrypted_secrets s
  where u.name = 'sosu_tick_url' and s.name = 'sosu_tick_secret'
    and exists (select 1 from public.sessions where ended_at is null)
$job$);
