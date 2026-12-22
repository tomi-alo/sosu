-- The two people, who is in which Mix, and the rules that let a phone read only its own Mixes.

-- unique + check on service means there is room for exactly two rows: the Spotify person and the Apple one.
create table public.people (
  user_id uuid primary key references auth.users (id) on delete cascade,
  service text not null unique check (service in ('spotify', 'apple')),
  created_at timestamptz not null default now()
);

create table public.mix_members (
  mix_id uuid not null references public.mixes (id) on delete cascade,
  user_id uuid not null references public.people (user_id) on delete cascade,
  primary key (mix_id, user_id)
);

-- Helpers for the rules below. "private" is not served by the API, so phones can't call them as endpoints.
create schema private;
grant usage on schema private to authenticated, service_role;

-- security definer: looks past the table rules, otherwise a rule on mix_members would ask itself forever.
create function private.is_person(who uuid default auth.uid())
returns boolean language sql stable security definer set search_path = ''
as $$ select exists (select 1 from public.people where user_id = who) $$;

create function private.is_member(mix uuid, who uuid default auth.uid())
returns boolean language sql stable security definer set search_path = ''
as $$ select exists (select 1 from public.mix_members where mix_id = mix and user_id = who) $$;

revoke execute on all functions in schema private from public;
grant execute on all functions in schema private to authenticated, service_role;

-- Run once by hand after creating the two accounts (docs/BACKEND.md).
create function public.setup_sosu(tomi_email text, her_email text)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  tomi uuid := (select id from auth.users where lower(email) = lower(tomi_email));
  her uuid := (select id from auth.users where lower(email) = lower(her_email));
  car uuid;
begin
  if tomi is null or her is null or tomi = her then
    raise exception 'Create both accounts first, with two different emails.';
  end if;
  insert into public.people (user_id, service) values (tomi, 'spotify'), (her, 'apple')
    on conflict (user_id) do nothing;
  select m.id into car from public.mixes m join public.mix_members mm on mm.mix_id = m.id
    where m.name = 'Car Mix' and mm.user_id = tomi;
  if car is null then
    insert into public.mixes (name) values ('Car Mix') returning id into car;
  end if;
  insert into public.mix_members (mix_id, user_id) values (car, tomi), (car, her) on conflict do nothing;
  return car;
end;
$$;
revoke execute on function public.setup_sosu(text, text) from public, anon, authenticated;
grant execute on function public.setup_sosu(text, text) to service_role;

-- Local databases open new tables to every role by default, the real project does not.
-- Closing everything and opening by name makes both behave the same.
revoke all on public.people, public.mix_members, public.mixes, public.mix_songs from anon, authenticated, service_role;
grant select, insert, update, delete on public.people, public.mix_members, public.mixes, public.mix_songs to service_role;

-- Phones only ever read these tables. Every change goes through a function that checks who is asking.
grant select on public.people, public.mix_members, public.mixes, public.mix_songs to authenticated;

alter table public.people enable row level security;
alter table public.mix_members enable row level security;

create policy people_read on public.people for select to authenticated using (private.is_person());
create policy mix_members_read on public.mix_members for select to authenticated using (private.is_member(mix_id));
create policy mixes_read on public.mixes for select to authenticated using (private.is_member(id));
create policy mix_songs_read on public.mix_songs for select to authenticated using (private.is_member(mix_id));
