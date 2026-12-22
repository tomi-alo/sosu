-- A session is one drive: from "I'm on aux" until Done, or an hour with no taps and no music.

create table public.sessions (
  id uuid primary key default gen_random_uuid(),
  mix_id uuid not null references public.mixes (id) on delete cascade,
  started_by uuid references public.people (user_id) on delete set null,
  started_at timestamptz not null default now(),
  last_activity_at timestamptz not null default now(), -- the last tap, or the last time music was seen
  ended_at timestamptz,                                -- empty while the drive is on
  device_id text,
  device_name text,
  is_playing boolean not null default true,
  current_track_id text,
  progress_ms integer
);
create unique index sessions_one_active_per_mix on public.sessions (mix_id) where ended_at is null;

alter table public.sessions enable row level security;
revoke all on public.sessions from anon, authenticated, service_role;
grant select, insert, update, delete on public.sessions to service_role;
grant select on public.sessions to authenticated;
create policy sessions_read on public.sessions for select to authenticated using (private.is_member(mix_id));

create function public.end_idle_sessions()
returns void language sql set search_path = ''
as $$
  update public.sessions set ended_at = now(), is_playing = false
  where ended_at is null and last_activity_at < now() - interval '1 hour'
$$;

-- "created" is false when the Mix already had a drive on. One Spotify means one speaker, so drives of
-- other Mixes end here.
create function public.start_session(p_mix uuid, p_who uuid, p_device_id text default null, p_device_name text default null)
returns jsonb language plpgsql set search_path = ''
as $$
declare
  drive public.sessions;
begin
  perform public.end_idle_sessions();
  update public.sessions set ended_at = now(), is_playing = false where ended_at is null and mix_id <> p_mix;
  insert into public.sessions (mix_id, started_by, device_id, device_name) values (p_mix, p_who, p_device_id, p_device_name)
    on conflict (mix_id) where ended_at is null do nothing
    returning * into drive;
  if found then
    return to_jsonb(drive) || '{"created": true}';
  end if;
  select * into drive from public.sessions where mix_id = p_mix and ended_at is null;
  return to_jsonb(drive) || '{"created": false}';
end;
$$;

-- The two a phone may call. security definer lets them write, so each checks membership itself.
create function public.active_session(p_mix uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  if not private.is_member(p_mix) then
    raise exception 'You are not in that Mix.';
  end if;
  perform public.end_idle_sessions();
  return (select to_jsonb(s) from public.sessions s where s.mix_id = p_mix and s.ended_at is null);
end;
$$;

create function public.end_session(p_mix uuid)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not private.is_member(p_mix) then
    raise exception 'You are not in that Mix.';
  end if;
  update public.sessions set ended_at = now(), is_playing = false where mix_id = p_mix and ended_at is null;
end;
$$;

revoke execute on function
  public.end_idle_sessions(), public.start_session(uuid, uuid, text, text), public.active_session(uuid), public.end_session(uuid)
  from public, anon, authenticated;
grant execute on function public.end_idle_sessions(), public.start_session(uuid, uuid, text, text) to service_role;
grant execute on function public.active_session(uuid), public.end_session(uuid) to authenticated, service_role;
