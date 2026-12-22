-- Drives: one at a time per Mix, readable by members, changed only through functions.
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

insert into public.sessions (mix_id, started_by) select id, '10000000-0000-0000-0000-000000000001' from public.mixes;
select throws_ok($$ insert into public.sessions (mix_id) select id from public.mixes $$,
  '23505', null, 'a Mix cannot have two active drives');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
select isnt_empty($$ select 1 from public.sessions $$, 'she sees the drive');
select throws_ok($$ update public.sessions set ended_at = now() $$, '42501', null, 'a phone cannot edit a drive directly');
select throws_ok($$ select public.start_session(gen_random_uuid(), gen_random_uuid()) $$, '42501', null, 'a phone cannot start one behind the server');

select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000003","role":"authenticated"}', true);
select is_empty($$ select 1 from public.sessions $$, 'a stranger sees no drive');
select throws_ok($$ select public.active_session((select '20000000-0000-0000-0000-000000000009'::uuid)) $$, 'P0001', null, 'nor asks about one');

set local role anon;
select throws_ok($$ select public.end_session(gen_random_uuid()) $$, '42501', null, 'not logged in: cannot end a drive');
select throws_ok($$ select public.active_session(gen_random_uuid()) $$, '42501', null, 'nor ask about one');
reset role;

select * from finish();
rollback;
