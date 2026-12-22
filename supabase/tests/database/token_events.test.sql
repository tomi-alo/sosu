-- Slice 2 tests: the token_events log table (tripwire + failures: new master key, dead login, Spotify not answering).
-- Written from Tomi's spec (2026-12-22) before the migration existed. Checks that look for something absent
-- (no token column, no policies, no foreign key) pass on an empty database, so each was also seen red on purpose.
-- Run with `npx supabase test db`; it uses a throwaway LOCAL database, never your real project.

begin;
create extension if not exists pgtap with schema extensions;
select plan(21);

-- ---------------------------------------------------------------------------------------------
-- PROMISE 1: the table has the three columns Tomi designed: id, happened_at, reason.
-- Failure it catches: the table is missing, or a column is misnamed, so the tripwire can't write its row.
-- ---------------------------------------------------------------------------------------------
select has_table('public', 'token_events', 'PROMISE 1a: the table public.token_events exists');
select has_column('public', 'token_events', 'id',          'PROMISE 1b: it has an id column');
select has_column('public', 'token_events', 'happened_at', 'PROMISE 1c: it has a happened_at column');
select has_column('public', 'token_events', 'reason',      'PROMISE 1d: it has a reason column');

-- ---------------------------------------------------------------------------------------------
-- PROMISE 2: the table can never hold a token. No column has "token" in its name.
-- Failure it catches: someone adds a refresh_token / access_token column "just to debug" and the
-- master key ends up in a log that gets read and copied around.
-- ---------------------------------------------------------------------------------------------
select is_empty(
  $$ select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'token_events'
       and column_name ilike '%token%' $$,
  'PROMISE 2a: no column in token_events is named like a token');

-- Allowlist: exactly these three columns, so a column named master_key or payload is caught too.
select columns_are('public', 'token_events', array['id', 'happened_at', 'reason'],
  'PROMISE 2b: token_events has exactly id, happened_at and reason');

-- ---------------------------------------------------------------------------------------------
-- PROMISE 3: a row must say why. A row with no reason is refused.
-- Failure it catches: a log row that says nothing, so the tripwire fires and you can't tell what happened.
-- 23502 = Postgres's error code for "not null rule broken".
-- ---------------------------------------------------------------------------------------------
select throws_ok(
  $$ insert into public.token_events (reason) values (null) $$,
  '23502', null,
  'PROMISE 3a: a log row with no reason is refused');

-- 23514 = Postgres's error code for "check rule broken".
select throws_ok(
  $$ insert into public.token_events (reason) values ('   ') $$,
  '23514', null,
  'PROMISE 3b: a log row whose reason is only spaces is refused');

-- ---------------------------------------------------------------------------------------------
-- PROMISE 4: the database stamps "when" by itself. The caller only has to give a reason.
-- Failure it catches: rows with an empty time, so you can't tell when Spotify changed its rules.
-- ---------------------------------------------------------------------------------------------
select lives_ok(
  $$ insert into public.token_events (reason) values ('Spotify sent a new master key') $$,
  'PROMISE 4a: a row with only a reason can be written');

select is(
  (select happened_at is not null from public.token_events where reason = 'Spotify sent a new master key'),
  true,
  'PROMISE 4b: the database filled in happened_at');

-- ---------------------------------------------------------------------------------------------
-- PROMISE 5: the lock. The phones can read and write nothing; only the server (service_role) can write.
-- Failure it catches: RLS off, a "let everyone in" policy, or the table opened to the phones, so
-- anyone holding the public app key could read or fake the log.
-- 42501 = Postgres's error code for "permission denied".
-- ---------------------------------------------------------------------------------------------
select is(
  (select relrowsecurity from pg_class where oid = 'public.token_events'::regclass),
  true,
  'PROMISE 5a: Row Level Security is ON for token_events');

select is_empty(
  $$ select 1 from pg_policies where schemaname = 'public' and tablename = 'token_events' $$,
  'PROMISE 5b: no policies exist, so the phones are let in by nothing');

set local role anon;                                -- act like a phone that is not logged in
select throws_ok($$ select * from public.token_events $$,
  '42501', null, 'PROMISE 5c: a phone that is not logged in cannot read the log');
select throws_ok($$ insert into public.token_events (reason) values ('fake') $$,
  '42501', null, 'PROMISE 5d: a phone that is not logged in cannot write the log');

set local role authenticated;                       -- act like a logged-in phone
select throws_ok($$ select * from public.token_events $$,
  '42501', null, 'PROMISE 5e: a logged-in phone cannot read the log either');
select throws_ok($$ insert into public.token_events (reason) values ('fake') $$,
  '42501', null, 'PROMISE 5f: a logged-in phone cannot write the log either');

set local role service_role;                        -- act like the server function (the control)
select lives_ok($$ insert into public.token_events (reason) values ('server write') $$,
  'PROMISE 5g: the server can write a row (the lock is not too tight)');
select lives_ok($$ select * from public.token_events $$,
  'PROMISE 5h: the server can read the log');
-- A log is append-only: the server may add rows but never change or erase them.
select throws_ok($$ update public.token_events set reason = 'edited' $$,
  '42501', null, 'PROMISE 5i: the server cannot edit a log row');
select throws_ok($$ delete from public.token_events $$,
  '42501', null, 'PROMISE 5j: the server cannot delete log rows');
reset role;                                         -- back to the test user

-- ---------------------------------------------------------------------------------------------
-- PROMISE 6: no foreign key. An event about the one Spotify login points at no Mix or song.
-- Failure it catches: the log gets tied to a Mix, so deleting that Mix silently deletes the evidence.
-- ---------------------------------------------------------------------------------------------
select is_empty(
  $$ select 1 from pg_constraint
     where conrelid = 'public.token_events'::regclass and contype = 'f' $$,
  'PROMISE 6: token_events has no foreign key');

select * from finish();
rollback;
