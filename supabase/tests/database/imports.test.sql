-- Import history: read by members, written only by the server.
begin;
create extension if not exists pgtap with schema extensions;
select plan(8);

delete from public.mixes;
delete from public.people;
insert into auth.users (id, email) values
  ('10000000-0000-0000-0000-000000000001', 'tomi@pgtap.test'),
  ('10000000-0000-0000-0000-000000000002', 'her@pgtap.test'),
  ('10000000-0000-0000-0000-000000000003', 'stranger@pgtap.test');
select public.setup_sosu('tomi@pgtap.test', 'her@pgtap.test');

insert into public.imports (mix_id, run_id, kind, source, name)
  select id, '30000000-0000-0000-0000-000000000001', 'spotify', 'road1', 'Road' from public.mixes;
select lives_ok($$ select public.import_songs((select id from public.mixes), null, 'search',
  '[{"title":"T","artist":"A","spotify_track_id":"abc"}]') $$, 'the four-argument call still works');

select lives_ok($$ insert into public.imports (mix_id, run_id, kind, source, name)
  select id, '30000000-0000-0000-0000-000000000002', 'library', 'library:p1', 'Gym' from public.mixes $$, 'songs picked on an iPhone have their own kind');
select throws_ok($$ insert into public.imports (mix_id, run_id, kind, source, name)
  select id, '30000000-0000-0000-0000-000000000003', 'other', 'x', 'x' from public.mixes $$, '23514', null, 'other kinds are still refused');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
select isnt_empty($$ select 1 from public.imports $$, 'she sees the history');
select throws_ok($$ delete from public.imports $$, '42501', null, 'a phone cannot change it');
select throws_ok($$ select public.import_songs(gen_random_uuid(), null, 'search', '[]') $$, '42501', null, 'nor add songs behind the server');

select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000003","role":"authenticated"}', true);
select is_empty($$ select 1 from public.imports $$, 'a stranger sees none');

set local role anon;
select throws_ok($$ select 1 from public.imports $$, '42501', null, 'not logged in: nothing');
reset role;

select * from finish();
rollback;
