-- Its songs, queue and past sessions go with it. Its Spotify copy is left alone.
create function public.delete_mix(p_mix uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  wanted text;
begin
  if not private.is_member(p_mix) then
    raise exception 'You cannot delete that Mix.';
  end if;
  select name into wanted from public.mixes where id = p_mix for update;
  -- the app opens on Car Mix, so it has to stay
  if wanted = 'Car Mix' then
    raise exception 'Car Mix cannot be deleted.';
  end if;
  if exists (select 1 from public.sessions where mix_id = p_mix and ended_at is null) then
    raise exception 'End the session before deleting this Mix.';
  end if;
  delete from public.mixes where id = p_mix;
end;
$$;
revoke execute on function public.delete_mix(uuid) from public, anon;
grant execute on function public.delete_mix(uuid) to authenticated, service_role;
