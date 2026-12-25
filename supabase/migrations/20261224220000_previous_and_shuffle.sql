-- Previous needs to know what played. Shuffle is remembered per drive so both phones show it.

alter table public.sessions add column shuffle boolean not null default false;

-- A stack of the songs of one drive, newest on top. "Previous" pops it, like a back button.
create table public.session_plays (
  id bigint generated always as identity primary key,
  session_id uuid not null references public.sessions (id) on delete cascade,
  spotify_track_id text not null,
  queue_item_id uuid references public.queue_items (id) on delete set null -- if it came from the queue
);
create index session_plays_newest on public.session_plays (session_id, id desc);
alter table public.session_plays enable row level security;
revoke all on public.session_plays from anon, authenticated, service_role;
grant select, insert, delete on public.session_plays to service_role;

-- A trigger, so a song is remembered whether the timer saw it or one of us started it.
create function private.remember_play()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.current_track_id is not null and new.current_track_id is distinct from
    (select spotify_track_id from public.session_plays where session_id = new.id order by id desc limit 1) then
    insert into public.session_plays (session_id, spotify_track_id, queue_item_id) values (new.id, new.current_track_id,
      (select q.id from public.queue_items q
        where q.session_id = new.id and q.status = 'played' and q.spotify_track_id = new.current_track_id
          and not exists (select 1 from public.session_plays p where p.queue_item_id = q.id)
        order by q.position limit 1));
  end if;
  return new;
end;
$$;
create trigger sessions_remember_play after update of current_track_id on public.sessions
  for each row execute function private.remember_play();
revoke execute on function private.remember_play() from public, anon, authenticated;
