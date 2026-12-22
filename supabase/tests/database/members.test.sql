-- Two people only, and each sees only their own Mixes.
begin;
create extension if not exists pgtap with schema extensions;
select plan(19);

delete from public.mixes;   -- start clean even after the function tests; rolled back at the end
delete from public.people;

insert into auth.users (id, email) values
  ('10000000-0000-0000-0000-000000000001', 'tomi@pgtap.test'),
  ('10000000-0000-0000-0000-000000000002', 'her@pgtap.test'),
  ('10000000-0000-0000-0000-000000000003', 'stranger@pgtap.test');

select lives_ok($$ select public.setup_sosu('tomi@pgtap.test', 'her@pgtap.test') $$, 'setup runs');
select lives_ok($$ select public.setup_sosu('tomi@pgtap.test', 'her@pgtap.test') $$, 'setup is safe to run twice');
select is((select count(*) from public.mixes where name = 'Car Mix'), 1::bigint, 'one Car Mix, not two');
select is((select count(*) from public.people), 2::bigint, 'exactly two people');
select throws_ok($$ select public.setup_sosu('tomi@pgtap.test', 'nobody@pgtap.test') $$,
  'P0001', null, 'setup with an account that does not exist is a loud error');
select throws_ok($$ insert into public.people (user_id, service) values ('10000000-0000-0000-0000-000000000003', 'spotify') $$,
  '23505', null, 'a second Spotify person is refused');
select throws_ok($$ insert into public.people (user_id, service) values ('10000000-0000-0000-0000-000000000003', 'other') $$,
  '23514', null, 'there is no third kind of person');

-- A Mix only Tomi is in.
insert into public.mixes (id, name) values ('20000000-0000-0000-0000-000000000001', 'Tomi only');
insert into public.mix_members (mix_id, user_id) values ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001');
insert into public.mix_songs (mix_id, title, artist, source) values ('20000000-0000-0000-0000-000000000001', 'Private song', 'A', 'search');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select results_eq($$ select name from public.mixes order by name $$, $$ values ('Car Mix'::text), ('Tomi only') $$, 'Tomi sees both Mixes');

select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
select results_eq($$ select name from public.mixes $$, $$ values ('Car Mix'::text) $$, 'she sees only Car Mix');
select is_empty($$ select 1 from public.mix_songs where title = 'Private song' $$, 'she cannot read songs of a Mix she is not in');
select throws_ok($$ insert into public.mix_members (mix_id, user_id) values ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000002') $$,
  '42501', null, 'she cannot add herself to a Mix');
select throws_ok($$ insert into public.mixes (name) values ('sneaky') $$, '42501', null, 'a phone cannot create a Mix directly');
select throws_ok($$ update public.mixes set name = 'sneaky' $$, '42501', null, 'a phone cannot edit a Mix directly');
select throws_ok($$ delete from public.mix_songs $$, '42501', null, 'a phone cannot delete songs directly');
select throws_ok($$ select public.setup_sosu('her@pgtap.test', 'tomi@pgtap.test') $$, '42501', null, 'a phone cannot run setup');

select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000003","role":"authenticated"}', true);
select is_empty($$ select 1 from public.mixes $$, 'a third account sees no Mixes');
select is_empty($$ select 1 from public.people $$, 'a third account sees no people');

set local role anon;
select throws_ok($$ select * from public.mixes $$, '42501', null, 'a phone that is not logged in cannot read Mixes');
select throws_ok($$ select public.setup_sosu('tomi@pgtap.test', 'her@pgtap.test') $$, '42501', null, 'nor run setup');

reset role;
select * from finish();
rollback;
