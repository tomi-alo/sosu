-- The stored Spotify login: no phone can ever see or touch it.
begin;
create extension if not exists pgtap with schema extensions;
select plan(15);

delete from public.spotify_login;
insert into public.spotify_login (refresh_token) values ('fake-refresh');
select throws_ok($$ insert into public.spotify_login (refresh_token) values ('another') $$,
  '23505', null, 'there is only ever one Spotify login');

set local role anon;
select throws_ok($$ select * from public.spotify_login $$, '42501', null, 'not logged in: cannot read the login');
select throws_ok($$ select public.save_spotify_renewal('fake-refresh', 'a', 3600, 'b') $$, '42501', null, 'cannot save a renewal');
select throws_ok($$ select public.mark_spotify_dead('fake-refresh') $$, '42501', null, 'cannot declare the login dead');
select throws_ok($$ select public.mark_spotify_unreachable() $$, '42501', null, 'cannot write outage rows');

set local role authenticated;
select throws_ok($$ select * from public.spotify_login $$, '42501', null, 'logged in: cannot read the login either');
select throws_ok($$ update public.spotify_login set refresh_token = 'mine' $$, '42501', null, 'cannot swap the key');
select throws_ok($$ select public.save_spotify_renewal('fake-refresh', 'a', 3600, 'b') $$, '42501', null, 'cannot save a renewal');
select throws_ok($$ select public.mark_spotify_dead('fake-refresh') $$, '42501', null, 'cannot declare the login dead');

set local role service_role;
select is(public.save_spotify_renewal('an-older-key', 'a', 3600, 'b'), false, 'a renewal that started from an old key is not saved');
select is((select refresh_token from public.spotify_login), 'fake-refresh', 'and the stored key is unchanged');
select is(public.save_spotify_renewal('fake-refresh', 'a', 3600, null), true, 'a renewal from the current key is saved');
-- Two renewals overlap: one is told the key is dead, the other still succeeds with a new one.
select public.mark_spotify_dead('fake-refresh');
select is(public.save_spotify_renewal('fake-refresh', 'a', 3600, 'newer'), true, 'a successful renewal is never thrown away');
select is((select needs_reconnect from public.spotify_login), false, 'and the login is alive again');
reset role;

insert into cron.job_run_details (jobid, runid, status, start_time, end_time)
values (999, 999999999, 'succeeded', now() - interval '3 days', now() - interval '3 days');
do $$ begin execute (select command from cron.job where jobname = 'sosu-tick-cleanup'); exception when others then null; end $$;
select is_empty($$ select 1 from cron.job_run_details where runid = 999999999 $$, 'old timer records are cleared out');

select * from finish();
rollback;
