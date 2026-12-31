-- Resync can ask before it removes, and only sosu's own songs keep a session alive.
drop function public.resync_songs(uuid, uuid, uuid, text, text, uuid, jsonb, boolean);

create function public.resync_songs(p_mix uuid, p_person uuid, p_owner uuid, p_source text, p_mode text, p_run uuid,
  p_songs jsonb, p_read_all boolean, p_ask boolean default false)
returns uuid language plpgsql set search_path = ''
as $$
declare
  latest public.imports;
  prev jsonb;
  ticks jsonb;
  keep jsonb;
  unproven boolean;
  line uuid;
  gone uuid[] := '{}';
  live uuid[];
begin
  select * into latest from public.imports where mix_id = p_mix and source = p_source and undone_at is null order by created_at desc limit 1;

  select coalesce(jsonb_agg(distinct s.song), '[]') into prev
  from public.imports i cross join lateral jsonb_array_elements(i.songs) as s(song)
  where i.mix_id = p_mix and i.source = p_source and i.undone_at is null and i.created_at >= coalesce((
    select max(r.created_at) from public.imports r
    where r.mix_id = p_mix and r.source = p_source and r.undone_at is null and r.resync_mode is not null), '-infinity');

  keep := p_songs;
  if p_mode = 'picks' then
    -- every tick ever, so one the source dropped for a while is still ticked when it returns
    select coalesce(jsonb_agg(s.song), '[]') into ticks
    from public.imports i cross join lateral jsonb_array_elements(i.songs) as s(song)
    where i.mix_id = p_mix and i.source = p_source and i.undone_at is null;

    -- each list is read once: looked through once per song, 2000 by 2000 is too slow
    with t as materialized (select t.song ->> 'id' as id, lower(t.song ->> 'title') as title, lower(t.song ->> 'artist') as artist
      from jsonb_array_elements(ticks) as t(song))
    select coalesce(jsonb_agg(c.song order by c.n), '[]') into keep
    from jsonb_array_elements(p_songs) with ordinality as c(song, n)
    where c.song ->> 'spotify_track_id' in (select t.id from t)
      or (lower(c.song ->> 'title'), lower(c.song ->> 'artist')) in (select t.title, t.artist from t where t.id is null)
      -- Spotify may swap a ticked song for another copy of it
      or c.song ->> 'isrc' in (select m.isrc from public.mix_songs m join t on t.id = m.spotify_track_id where m.mix_id = p_mix);
  end if;

  -- Another source whose songs are not all known might hold anything.
  unproven := not p_read_all or exists (
    select 1 from public.imports i where i.mix_id = p_mix and i.source <> p_source and i.undone_at is null and (i.songs is null or not i.read_all)
      and not exists (select 1 from public.imports c where c.mix_id = p_mix and c.source = i.source
        and c.created_at > i.created_at and c.undone_at is null and c.songs is not null and c.read_all
        and (c.resync_mode is not null or not c.picked)));

  if not unproven then
    with out as (
      update public.mix_songs m set removed_at = now(), taken_off_at = null, removed_by_resync = true
      where m.id in (
          select public.mix_rows(p_mix, prev, false)
          except select public.mix_rows(p_mix, p_songs, latest.kind <> 'spotify')
          except select public.mix_rows(p_mix, (select jsonb_agg(h.song) from public.held_songs(p_mix) h where h.source <> p_source), true))
        and m.removed_at is null and not m.by_hand and m.match_status <> 'duplicate'
        and m.import_id is not null -- an import that was never written down may hold it
      returning m.id)
    select coalesce(array_agg(out.id), '{}') into gone from out;
  end if;

  -- the person has not agreed to lose songs yet: raising undoes the removal above and says how many it was
  if p_ask and cardinality(gone) > 0 then
    raise exception using errcode = 'SR001', message = cardinality(gone)::text;
  end if;

  insert into public.imports (mix_id, run_id, person_id, kind, source, name, picked, songs, resync_mode, read_all, total, removed_ids)
  select p_mix, p_run, p_person, latest.kind, p_source, latest.name, p_mode = 'picks',
    coalesce(jsonb_agg(distinct noted.song), '[]'), p_mode, p_read_all, jsonb_array_length(p_songs), gone
  from (
    select jsonb_build_object('id', c.song ->> 'spotify_track_id', 'title', c.song ->> 'title', 'artist', c.song ->> 'artist') as song
    from jsonb_array_elements(keep) as c(song)
    -- a drop that could not be acted on is remembered for the next resync
    union all select p.song from jsonb_array_elements(prev) as p(song) where unproven
  ) noted
  returning id into line;

  select coalesce(array_agg(id), '{}') into live from public.mix_songs where mix_id = p_mix and removed_at is null;
  perform public.import_songs(p_mix, p_owner,
    case latest.kind when 'spotify' then 'spotify_playlist' else 'apple_playlist' end, keep, line);
  update public.imports set added_ids = (
    select coalesce(array_agg(id), '{}') from public.mix_songs where mix_id = p_mix and removed_at is null and id <> all (live))
  where id = line;
  return line;
end;
$$;

revoke execute on function public.resync_songs(uuid, uuid, uuid, text, text, uuid, jsonb, boolean, boolean) from public, anon, authenticated;
grant execute on function public.resync_songs(uuid, uuid, uuid, text, text, uuid, jsonb, boolean, boolean) to service_role;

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
    -- his other listening must not hold the session open, or sosu could later stop music that is not its own
    last_activity_at = case when exists (select 1 from public.mix_songs where mix_id = drive.mix_id and spotify_track_id = p_track)
        or exists (select 1 from public.queue_items where session_id = p_session and spotify_track_id = p_track)
      then now() else last_activity_at end,
    device_id = p_device_id, device_name = p_device_name, looked_at = p_looked_at
  where id = p_session;
end;
$$;
