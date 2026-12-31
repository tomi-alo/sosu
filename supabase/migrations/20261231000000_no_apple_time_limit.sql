-- Her phone pauses when told its session is over, and it reports nothing while asleep, so any time limit
-- can stop her music mid-drive. Only End or take over closes her session. His closes without pausing.
create or replace function public.end_idle_sessions()
returns void language sql set search_path = ''
as $$
  update public.sessions set ended_at = now(), is_playing = false
  where ended_at is null and service = 'spotify' and last_activity_at < now() - interval '1 hour'
$$;
