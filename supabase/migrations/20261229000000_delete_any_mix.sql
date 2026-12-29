-- Car Mix is no longer special: any Mix can be deleted, and the app offers to make one when none are left.
create or replace function public.delete_mix(p_mix uuid)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not private.is_member(p_mix) then
    raise exception 'You cannot delete that Mix.';
  end if;
  -- held so a session cannot start on it between the check and the delete
  perform 1 from public.mixes where id = p_mix for update;
  if exists (select 1 from public.sessions where mix_id = p_mix and ended_at is null) then
    raise exception 'End the session before deleting this Mix.';
  end if;
  delete from public.mixes where id = p_mix;
end;
$$;
