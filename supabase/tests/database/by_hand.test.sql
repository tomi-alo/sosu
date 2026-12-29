-- by_hand says a person chose the song; and many songs can be removed in one go.
begin;
create extension if not exists pgtap with schema extensions;
select plan(14);

delete from public.mixes;
delete from public.people;
insert into auth.users (id, email) values
  ('10000000-0000-0000-0000-000000000001', 'tomi@pgtap.test'),
  ('10000000-0000-0000-0000-000000000002', 'her@pgtap.test');
select public.setup_sosu('tomi@pgtap.test', 'her@pgtap.test');
insert into public.mixes (id, name) values ('00000000-0000-0000-0000-000000000009', 'Chill');
insert into public.mix_members (mix_id, user_id) values
  ('00000000-0000-0000-0000-000000000009', '10000000-0000-0000-0000-000000000001');

create function pg_temp.car() returns uuid language sql as $$ select id from public.mixes where name = 'Car Mix' $$;
create function pg_temp.hand(p_title text) returns boolean language sql as
  $$ select by_hand from public.mix_songs where mix_id = pg_temp.car() and title = p_title $$;
create function pg_temp.bring(p_source text, p_title text) returns integer language sql as
  $$ select public.import_songs(pg_temp.car(), null, p_source, jsonb_build_array(
       jsonb_build_object('title', p_title, 'artist', 'A', 'spotify_track_id', p_title, 'isrc', 'isrc-' || p_title))) $$;

select pg_temp.bring('spotify_playlist', 'Road');
select pg_temp.bring('apple_playlist', 'Hers');
select is(pg_temp.hand('Road'), false, 'a song a playlist brought in was not added by hand');

select is(pg_temp.bring('search', 'Found'), 1, 'search adds a new song');
select is(pg_temp.hand('Found'), true, '(a) and it was added by hand');

update public.mix_songs set removed_at = now() where mix_id = pg_temp.car() and title = 'Road';
select pg_temp.bring('spotify_playlist', 'Road');
select is(pg_temp.hand('Road'), false, 'an import leaves a removed song as it was');
select is(pg_temp.bring('search', 'Road'), 1, 'search restores it');
select is(pg_temp.hand('Road'), true, '(b) and it now counts as added by hand');

select is(pg_temp.bring('search', 'Hers'), 0, 'search finds a song a playlist already brought in');
select is(pg_temp.hand('Hers'), true, '(c) and it now counts as added by hand');

select pg_temp.bring('spotify_playlist', 'Found');
select pg_temp.bring('apple_playlist', 'Hers');
select is(pg_temp.hand('Found') and pg_temp.hand('Hers'), true, 'a later import does not clear it');

select pg_temp.bring('spotify_playlist', 'Copied');
select pg_temp.bring('spotify_playlist', 'Back');
insert into public.mix_songs (mix_id, title, artist, source, spotify_track_id, match_status, removed_at)
  values ('00000000-0000-0000-0000-000000000009', 'Back', 'A', 'spotify_playlist', 'Back', 'matched', now());
create temp table picked as select id, title from public.mix_songs where mix_id = pg_temp.car();
grant select on picked to authenticated;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select public.mix_add_song((select id from picked where title = 'Copied'), '00000000-0000-0000-0000-000000000009');
select public.mix_add_song((select id from picked where title = 'Back'), '00000000-0000-0000-0000-000000000009');
select is((select by_hand from public.mix_songs where mix_id = '00000000-0000-0000-0000-000000000009' and title = 'Copied'),
  true, '(d) a copy into another Mix is added by hand');
select is((select by_hand from public.mix_songs where mix_id = '00000000-0000-0000-0000-000000000009' and title = 'Back'),
  true, '(d) so is a removed song brought back by copying');
select throws_ok($$ select public.remove_songs(gen_random_uuid(), array[]::uuid[]) $$, '42501', null,
  'a phone cannot call the bulk remove itself');
reset role;

select is(public.remove_songs(pg_temp.car(), array(select id from public.mix_songs where title in ('Copied', 'Hers'))),
  false, 'a list reaching into another Mix is refused');
select is_empty($$ select 1 from public.mix_songs where mix_id = pg_temp.car() and removed_at is not null $$,
  'and nothing was removed');

select * from finish();
rollback;
