-- Slice 1 tests. pgTAP = a testing add-on for Postgres (TAP = "Test Anything Protocol", a plain
-- pass/fail report format). Run with `npx supabase test db`; it uses a throwaway LOCAL database,
-- never your real project.

begin;                                              -- everything below is undone at the end (rollback)
create extension if not exists pgtap with schema extensions;  -- load the test tools
select plan(9);                                     -- we promise to run exactly 9 checks

-- Setup: one Mix to hang test songs on.
insert into public.mixes (id, name)
values ('00000000-0000-0000-0000-000000000001', 'Test Mix');

-- ---------------------------------------------------------------------------------------------
-- PROMISE 1: the lock. The phones can read and write nothing.
-- Failure it catches: RLS switched off, or someone adds a "let everyone in" policy.
-- ---------------------------------------------------------------------------------------------
select is(
  (select relrowsecurity from pg_class where oid = 'public.mixes'::regclass),      -- is RLS on?
  true,
  'PROMISE 1a: Row Level Security is ON for mixes');

select is(
  (select relrowsecurity from pg_class where oid = 'public.mix_songs'::regclass),
  true,
  'PROMISE 1b: Row Level Security is ON for mix_songs');

select is_empty(
  $$ select 1 from pg_policies
     where schemaname = 'public' and tablename in ('mixes', 'mix_songs') $$,        -- any policy at all?
  'PROMISE 1c: no policies exist, so the phones are let in by nothing');

-- ---------------------------------------------------------------------------------------------
-- PROMISE 2: the same ISRC twice in one Mix is refused.
-- Failure it catches: a song plays twice in the car.
-- 23505 = Postgres's error code for "unique rule broken".
-- ---------------------------------------------------------------------------------------------
insert into public.mix_songs (mix_id, title, artist, source, isrc)                   -- first copy: fine
values ('00000000-0000-0000-0000-000000000001', 'Song A', 'Artist A', 'search', 'USAAA0000001');

select throws_ok(
  $$ insert into public.mix_songs (mix_id, title, artist, source, isrc)
     values ('00000000-0000-0000-0000-000000000001', 'Song A again', 'Artist A', 'search', 'USAAA0000001') $$,
  '23505', null,
  'PROMISE 2a: a second row with the same ISRC in the same Mix is refused');

select lives_ok(                                                                     -- control: a DIFFERENT ISRC is allowed
  $$ insert into public.mix_songs (mix_id, title, artist, source, isrc)
     values ('00000000-0000-0000-0000-000000000001', 'Song B', 'Artist B', 'search', 'USBBB0000002') $$,
  'PROMISE 2b: a different ISRC is allowed (the rule is not too strict)');

-- ---------------------------------------------------------------------------------------------
-- PROMISE 3: an unmatched song (no ISRC) twice, same title + artist + source, is refused.
-- Failure it catches: a re-import piles up duplicate "Couldn't match" rows.
-- The check ignores upper/lower case: "Young Forever [Live]" = "young forever [live]".
-- ---------------------------------------------------------------------------------------------
insert into public.mix_songs (mix_id, title, artist, source)                         -- first copy, isrc left empty
values ('00000000-0000-0000-0000-000000000001', 'Young Forever [Live]', 'Some Artist', 'apple_playlist');

select throws_ok(
  $$ insert into public.mix_songs (mix_id, title, artist, source)
     values ('00000000-0000-0000-0000-000000000001', 'young forever [live]', 'SOME ARTIST', 'apple_playlist') $$,
  '23505', null,
  'PROMISE 3: the same unmatched song again (any letter case) is refused');

-- ---------------------------------------------------------------------------------------------
-- PROMISE 4: deleting a Mix deletes its rows in mix_songs, and nobody else's.
-- Failure it catches: Car Mix can't be deleted (or leaves rows behind), or deleting it wipes Chill Mix too.
-- ---------------------------------------------------------------------------------------------
insert into public.mixes (id, name)                                                  -- two Mixes
values ('00000000-0000-0000-0000-000000000002', 'Car Mix'),
       ('00000000-0000-0000-0000-000000000003', 'Chill Mix');

insert into public.mix_songs (mix_id, title, artist, source, isrc)                   -- Halo is in both
values ('00000000-0000-0000-0000-000000000002', 'Halo', 'Beyonce', 'search', 'USHALO000001'),
       ('00000000-0000-0000-0000-000000000003', 'Halo', 'Beyonce', 'search', 'USHALO000001');

select lives_ok(                                                                     -- do the thing: delete Car Mix
  $$ delete from public.mixes where id = '00000000-0000-0000-0000-000000000002' $$,
  'PROMISE 4a: a Mix with songs in it can be deleted');

select is_empty(                                                                     -- "Halo is in Car Mix" must be gone
  $$ select 1 from public.mix_songs where mix_id = '00000000-0000-0000-0000-000000000002' $$,
  'PROMISE 4b: its rows in mix_songs are gone');

select results_eq(                                                                   -- "Halo is in Chill Mix" must remain
  $$ select title from public.mix_songs where mix_id = '00000000-0000-0000-0000-000000000003' $$,
  $$ values ('Halo'::text) $$,
  'PROMISE 4c: the same song in Chill Mix is untouched');

select * from finish();                              -- print the score
rollback;                                            -- throw away all the test data
