-- Jumping within a song. On her phone it is one more tap to pick up, with a place attached.
alter table public.host_commands drop constraint host_commands_action_check;
alter table public.host_commands add constraint host_commands_action_check
  check (action in ('pause', 'resume', 'next', 'previous', 'play', 'seek'));
alter table public.host_commands add column position_ms integer;

create or replace function public.host_report(p_session uuid, p_epoch integer, p_playing boolean, p_track text,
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
  select coalesce(jsonb_agg(jsonb_build_object('action', action, 'trackId', track_id, 'itemId', item_id)
      || case when position_ms is null then '{}'::jsonb else jsonb_build_object('positionMs', position_ms) end order by id), '[]'::jsonb)
    into taps from taken where created_at > now() - interval '30 seconds';
  return jsonb_build_object('host', true, 'commands', taps);
end;
$$;
