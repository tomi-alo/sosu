-- Tomi's Spotify login. Only the server can see it.

create table public.spotify_login (
  id boolean primary key default true check (id),   -- can only be true, so there is only ever one row
  refresh_token text not null,
  access_token text,
  access_expires_at timestamptz,
  needs_reconnect boolean not null default false,
  unreachable boolean not null default false,        -- so one outage logs one row, not one per try
  updated_at timestamptz not null default now()
);
alter table public.spotify_login enable row level security;
revoke all on public.spotify_login from anon, authenticated, service_role;
grant select, insert, update, delete on public.spotify_login to service_role;
create trigger spotify_login_set_updated_at before update on public.spotify_login
  for each row execute function public.set_updated_at();

-- These are functions, not plain updates, so a token travels in the body of the request. A filter such as
-- "where refresh_token = ..." would travel in the address, and addresses get logged.

-- Saves a renewal only if the stored key is still the one the renewal started with.
create function public.save_spotify_renewal(
  p_started_with text, p_access_token text, p_expires_in integer, p_new_refresh_token text
) returns boolean language plpgsql set search_path = ''
as $$
begin
  if p_new_refresh_token <> p_started_with then
    insert into public.token_events (reason) values ('Spotify sent a new master key.');
  end if;
  update public.spotify_login set
    access_token = p_access_token,
    access_expires_at = now() + make_interval(secs => p_expires_in),
    refresh_token = coalesce(p_new_refresh_token, refresh_token),
    unreachable = false
  where refresh_token = p_started_with and not needs_reconnect;
  return found;
end;
$$;

create function public.mark_spotify_dead(p_started_with text)
returns boolean language plpgsql set search_path = ''
as $$
begin
  update public.spotify_login set needs_reconnect = true, access_token = null
  where refresh_token = p_started_with and not needs_reconnect;
  if not found then
    return false;
  end if;
  insert into public.token_events (reason) values ('The Spotify login stopped working. Tomi has to reconnect.');
  return true;
end;
$$;

create function public.mark_spotify_unreachable()
returns void language plpgsql set search_path = ''
as $$
begin
  update public.spotify_login set unreachable = true where not unreachable;
  if found then
    insert into public.token_events (reason) values ('Spotify did not answer after several tries.');
  end if;
end;
$$;

revoke execute on function
  public.save_spotify_renewal(text, text, integer, text), public.mark_spotify_dead(text), public.mark_spotify_unreachable()
  from public, anon, authenticated;
grant execute on function
  public.save_spotify_renewal(text, text, integer, text), public.mark_spotify_dead(text), public.mark_spotify_unreachable()
  to service_role;
