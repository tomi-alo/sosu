-- Monitoring log: a row when Spotify sends a new master key, when the login dies, or when Spotify
-- stops answering after the retries. The reason is plain words and never contains a token.
create table public.token_events (
    id uuid primary key default gen_random_uuid(),
    happened_at timestamptz not null default now(),
    reason text not null check (length(trim(reason)) > 0)   -- a row must say why
);

-- RLS on with no policies: no row is visible to the phones.
alter table public.token_events enable row level security;

-- Local databases open new tables to every role by default, so close all doors, then open only the server's.
revoke all on public.token_events from anon, authenticated, service_role;

-- Append-only: the server can add and read rows, never edit or delete them.
grant select, insert on public.token_events to service_role;
