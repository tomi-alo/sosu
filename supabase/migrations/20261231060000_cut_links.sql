-- An undo held back by a link Apple's page cuts off says so, and whose it is. What it holds back is unchanged.
create or replace function public.undo_import(p_mix uuid, p_import uuid)
returns jsonb language plpgsql set search_path = ''
as $$
declare
  line public.imports;
  undoing uuid[];
  blocked jsonb;
  cut jsonb;
  theirs jsonb;
  held record;
  keeper uuid;
  gone uuid[];
begin
  select * into line from public.imports where id = p_import and mix_id = p_mix;
  -- a repeat of a call whose reply was lost
  if line.undone_at is not null then
    return jsonb_build_object('removed', cardinality(line.removed_ids), 'blocked', '[]'::jsonb, 'cut', '[]'::jsonb, 'cut_theirs', '[]'::jsonb);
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
    -- cut: a link whose page did not show every song. Importing it again reads no more, so only undoing it helps
    select jsonb_agg(distinct i.name),
      jsonb_agg(distinct i.name) filter (where i.kind = 'link' and i.songs is not null),
      jsonb_agg(distinct i.name) filter (where i.kind = 'link' and i.songs is not null and i.person_id is distinct from line.person_id)
      into blocked, cut, theirs
    from public.imports i
    where i.mix_id = p_mix and i.id <> all (undoing) and i.undone_at is null and i.created_at > line.created_at
      and (i.songs is null or not i.read_all)
      and not exists (select 1 from public.imports c where c.mix_id = p_mix and c.source = i.source and c.undone_at is null
        and c.created_at > i.created_at and c.songs is not null and c.read_all and (c.resync_mode is not null or not c.picked));
  end if;
  if blocked is not null then
    return jsonb_build_object('removed', 0, 'blocked', blocked,
      'cut', coalesce(cut, '[]'), 'cut_theirs', coalesce(theirs, '[]'));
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
  return jsonb_build_object('removed', cardinality(gone), 'blocked', '[]'::jsonb, 'cut', '[]'::jsonb, 'cut_theirs', '[]'::jsonb);
end;
$$;
