-- Undo: one import taken back out of the Mix. Importing again brings its songs back, as after a resync.
alter table public.imports add column undone_at timestamptz;

-- Whose an import is when a removed song comes back: the import that brought it back, so that one can be undone.
-- A resync line cannot be undone, so it only takes over from an import that already was.
create function public.owning_import(p_old uuid, p_new uuid)
returns uuid language sql stable set search_path = ''
as $$
  select case
    when p_new is null then p_old
    when exists (select 1 from public.imports where id = p_new and resync_mode is null)
      or exists (select 1 from public.imports where id = p_old and undone_at is not null) then p_new
    else p_old end
$$;

create function public.undo_import(p_mix uuid, p_import uuid)
returns jsonb language plpgsql set search_path = ''
as $$
declare
  line public.imports;
  undoing uuid[];
  blocked jsonb;
  held record;
  keeper uuid;
  gone uuid[];
begin
  select * into line from public.imports where id = p_import and mix_id = p_mix;
  -- a repeat of a call whose reply was lost
  if line.undone_at is not null then
    return jsonb_build_object('removed', cardinality(line.removed_ids), 'blocked', '[]'::jsonb);
  end if;

  -- its resyncs go with it, unless the playlist was also imported another time
  undoing := array[line.id];
  if not exists (select 1 from public.imports i where i.mix_id = p_mix and i.source = line.source and i.id <> line.id
      and i.resync_mode is null and i.undone_at is null) then
    undoing := undoing || array(select id from public.imports
      where mix_id = p_mix and source = line.source and resync_mode is not null and undone_at is null);
  end if;

  -- A later import whose songs are not all known might hold any of these. An earlier one cannot:
  -- this import would not have added what was already there.
  if exists (select 1 from public.mix_songs where import_id = any (undoing) and removed_at is null and match_status <> 'duplicate') then
    select jsonb_agg(distinct i.name) into blocked from public.imports i
    where i.mix_id = p_mix and i.id <> all (undoing) and i.undone_at is null and i.created_at > line.created_at
      and (i.songs is null or not i.read_all)
      and not exists (select 1 from public.imports c where c.mix_id = p_mix and c.source = i.source and c.undone_at is null
        and c.created_at > i.created_at and c.songs is not null and c.read_all and (c.resync_mode is not null or not c.picked));
  end if;
  if blocked is not null then
    return jsonb_build_object('removed', 0, 'blocked', blocked);
  end if;

  update public.imports set undone_at = now() where id = any (undoing);
  -- what another import also has stays, and becomes that import's, so undoing that one too takes it out
  for held in select h.source, jsonb_agg(h.song) as songs from public.held_songs(p_mix) h group by h.source loop
    select id into keeper from public.imports
      where mix_id = p_mix and source = held.source and resync_mode is null and undone_at is null
      order by created_at desc limit 1;
    update public.mix_songs set import_id = keeper
    where mix_id = p_mix and import_id = any (undoing) and removed_at is null
      and id in (select public.mix_rows(p_mix, held.songs, true));
  end loop;

  -- marked like a resync's removal, not a person's: a playlist that has the song brings it back
  with out as (
    update public.mix_songs set removed_at = now(), taken_off_at = null, removed_by_resync = true
    where mix_id = p_mix and import_id = any (undoing) and removed_at is null and not by_hand and match_status <> 'duplicate'
    returning id)
  select coalesce(array_agg(out.id), '{}') into gone from out;
  update public.imports set removed_ids = gone where id = line.id;
  return jsonb_build_object('removed', cardinality(gone), 'blocked', '[]'::jsonb);
end;
$$;

-- For the app's history. Runs as the caller, so only a Mix's members get rows.
create function public.import_states(p_mix uuid)
returns table (id uuid, can_undo boolean, undone boolean) language sql stable set search_path = ''
as $$
  select i.id, coalesce(i.person_id = auth.uid(), false) and i.resync_mode is null and i.undone_at is null, i.undone_at is not null
  from public.imports i where i.mix_id = p_mix
$$;

revoke execute on function public.owning_import(uuid, uuid), public.undo_import(uuid, uuid), public.import_states(uuid)
  from public, anon, authenticated;
grant execute on function public.owning_import(uuid, uuid), public.undo_import(uuid, uuid), public.import_states(uuid) to service_role;
grant execute on function public.import_states(uuid) to authenticated;

-- From here: as before, except that an undone import counts for nothing and a revived song changes owner.

create or replace function public.held_songs(p_mix uuid)
returns table (source text, song jsonb) language sql stable set search_path = ''
as $$
  select i.source, s.song
  from public.imports i cross join lateral jsonb_array_elements(i.songs) as s(song)
  where i.mix_id = p_mix and i.undone_at is null and i.created_at >= coalesce((
    select max(c.created_at) from public.imports c where c.mix_id = p_mix and c.source = i.source
      and c.undone_at is null and c.songs is not null and c.read_all and (c.resync_mode is not null or not c.picked)), '-infinity')
$$;

create or replace function public.resync_songs(p_mix uuid, p_person uuid, p_owner uuid, p_source text, p_mode text, p_run uuid,
  p_songs jsonb, p_read_all boolean)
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

create or replace function public.imported_sources(p_mix uuid)
returns table (source text, kind text, name text, person_id uuid, picked boolean, songs integer, total integer)
language sql stable set search_path = ''
as $$
  with held as (
    select h.source, count(distinct h.song)::integer as songs from public.held_songs(p_mix) h group by h.source
  )
  select i.source,
    (array_agg(i.kind order by i.created_at desc))[1],
    (array_agg(i.name order by i.created_at desc))[1],
    (array_agg(i.person_id order by i.created_at desc))[1],
    bool_and(i.picked),
    coalesce(max(held.songs), 0),
    (array_agg(i.total order by i.created_at desc) filter (where i.total is not null))[1]
  from public.imports i left join held on held.source = i.source
  where i.mix_id = p_mix and i.undone_at is null
  group by i.source
  order by min(i.created_at)
$$;

create or replace function public.import_songs(p_mix uuid, p_owner uuid, p_source text, p_songs jsonb, p_import uuid default null,
  p_revive boolean default false)
returns integer language plpgsql set search_path = ''
as $$
declare
  song record;
  added integer := 0;
  n integer;
begin
  -- what a resync took out, the source having it again brings back
  if p_source <> 'search' then
    update public.mix_songs set removed_at = null, taken_off_at = null, removed_by_resync = false, sync_status = 'pending',
      owner_id = p_owner, position = default, import_id = public.owning_import(import_id, p_import)
    where mix_id = p_mix and removed_at is not null and removed_by_resync and match_status <> 'duplicate'
      and id in (select public.mix_rows(p_mix, p_songs, p_source = 'apple_playlist'));
    get diagnostics added = row_count;
  end if;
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
        by_hand = by_hand or p_source = 'search', import_id = public.owning_import(import_id, p_import)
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

create or replace function public.set_match(p_song uuid, p_track text, p_isrc text, p_image text default null)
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
    and (spotify_track_id = p_track or isrc = p_isrc) order by removed_at is not null limit 1;
  if twin.id is null then
    update public.mix_songs set match_status = 'matched', spotify_track_id = p_track, isrc = p_isrc, image_url = p_image
    where id = p_song;
    return;
  end if;
  update public.mix_songs set match_status = 'duplicate', same_as = twin.id where id = p_song;
  if song.created_at < twin.created_at then
    update public.mix_songs set owner_id = song.owner_id where id = twin.id;
  end if;
  -- the same song under a new name, after a resync took the old one out
  if song.removed_at is null and twin.removed_at is not null and twin.removed_by_resync then
    update public.mix_songs set removed_at = null, taken_off_at = null, removed_by_resync = false, sync_status = 'pending',
      import_id = public.owning_import(import_id, song.import_id)
    where id = twin.id;
    update public.imports set removed_ids = array_remove(removed_ids, twin.id) where mix_id = song.mix_id and twin.id = any (removed_ids);
  end if;
end;
$$;
