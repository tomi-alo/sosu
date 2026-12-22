-- Queueing a search result. It is not in the Mix, so the server passes the song's details and who asked.
create function public.queue_add_track(p_mix uuid, p_who uuid, p_track text, p_isrc text, p_title text,
  p_artist text, p_ms integer)
returns uuid language plpgsql set search_path = ''
as $$
begin
  if not private.is_member(p_mix, p_who) then
    raise exception 'You are not in that Mix.';
  end if;
  return private.append_to_queue(p_mix, p_who, p_who, p_track, p_isrc, p_title, p_artist, p_ms); -- added by hand: their heart
end;
$$;
revoke execute on function public.queue_add_track(uuid, uuid, text, text, text, text, integer) from public, anon, authenticated;
grant execute on function public.queue_add_track(uuid, uuid, text, text, text, text, integer) to service_role;
grant execute on function private.append_to_queue(uuid, uuid, uuid, text, text, text, text, integer), private.lock_drive(uuid)
  to service_role;
