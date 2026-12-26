-- One resend given up on means Spotify's list cannot be trusted, so the drive gets no more.
alter table public.sessions add column resend_stopped boolean not null default false;

-- A fresh claim gets its one resend back, in the same write as the claim.
create or replace function public.claim_next(p_session uuid)
returns jsonb language plpgsql set search_path = ''
as $$
declare
  item public.queue_items;
begin
  perform 1 from public.sessions where id = p_session and ended_at is null and lost_in_a_row < 2 and service = 'spotify' for update;
  if not found or exists (select 1 from public.queue_items where session_id = p_session and status = 'sent') then
    return null;
  end if;
  update public.queue_items set status = 'sent', resends = 0
  where id = (select id from public.queue_items where session_id = p_session and status = 'waiting'
              order by position limit 1)
  returning * into item;
  if item.id is null then
    return null;
  end if;
  update public.sessions set changes_since_sent = 0 where id = p_session;
  return to_jsonb(item);
end;
$$;

create or replace function public.note_missing(p_item uuid, p_handed_at timestamptz, p_resend boolean)
returns text language plpgsql set search_path = ''
as $$
declare
  item public.queue_items;
  drive public.sessions;
begin
  -- the session is locked before the item, the same order as everywhere else
  select * into drive from public.sessions
    where id = (select session_id from public.queue_items where id = p_item) for update;
  if not found or drive.ended_at is not null then
    return 'stale';
  end if;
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
    update public.sessions set lost_in_a_row = 2, resend_stopped = true where id = drive.id;
    return 'gave_up';
  end if;
  if drive.resend_stopped then
    return 'missing';
  end if;
  update public.queue_items set resends = 1, handed_at = null, missing_at = null where id = p_item;
  return 'resend';
end;
$$;
