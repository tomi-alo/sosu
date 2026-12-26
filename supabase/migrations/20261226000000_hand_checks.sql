-- "Spotify said OK" turned out not to mean "Spotify has it": songs were accepted and never played.
alter table public.queue_items add column handed_at timestamptz;  -- when Spotify accepted it
alter table public.queue_items add column seen_at timestamptz;    -- when it first showed in Spotify's "next" list
alter table public.queue_items add column missing_at timestamptz; -- first look that did not find it
alter table public.queue_items add column resends integer not null default 0;

-- What happened to each hand-over, so a lost song can be explained afterwards.
create table public.queue_events (
  id bigint generated always as identity primary key,
  happened_at timestamptz not null default now(),
  session_id uuid not null,
  item_id uuid not null,
  event text not null,
  detail jsonb
);
alter table public.queue_events enable row level security;
revoke all on public.queue_events from anon, authenticated, service_role;
grant select, insert on public.queue_events to service_role;

-- Spotify does not have the held song. One step behind a lock, so two timer runs cannot both resend it.
create function public.note_missing(p_item uuid, p_handed_at timestamptz, p_resend boolean)
returns text language plpgsql set search_path = ''
as $$
declare
  item public.queue_items;
begin
  select * into item from public.queue_items
    where id = p_item and status = 'sent' and handed_at = p_handed_at for update;
  if not found then
    return 'stale';
  end if;
  if item.missing_at is null then
    update public.queue_items set missing_at = now() where id = p_item;
    return 'first';
  end if;
  if item.missing_at > now() - interval '8 seconds' then
    return 'wait'; -- too close to count as a second look
  end if;
  if not p_resend then
    return 'missing';
  end if;
  if item.resends > 0 then
    update public.queue_items set status = 'unconfirmed' where id = p_item;
    return 'gave_up';
  end if;
  update public.queue_items set resends = 1, handed_at = null, missing_at = null where id = p_item;
  return 'resend';
end;
$$;
revoke execute on function public.note_missing(uuid, timestamptz, boolean) from public, anon, authenticated;
grant execute on function public.note_missing(uuid, timestamptz, boolean) to service_role;
