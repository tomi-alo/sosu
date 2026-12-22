-- A profile photo each. You change only your own; the two of us see both; nobody else sees any.

alter table public.people add column photo_path text; -- a file in the profile-photos bucket; empty = none

-- It takes no "who": it can only ever change the row of the person calling.
create function public.set_my_photo(p_path text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not private.is_person() then
    raise exception 'This account is not part of sosu.';
  end if;
  if p_path is not null and not exists (
    select 1 from storage.objects
    where bucket_id = 'profile-photos' and name = p_path and (storage.foldername(name))[1] = auth.uid()::text
  ) then
    raise exception 'Upload the photo first.';
  end if;
  update public.people set photo_path = p_path where user_id = auth.uid();
end;
$$;
revoke execute on function public.set_my_photo(text) from public, anon;
grant execute on function public.set_my_photo(text) to authenticated, service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('profile-photos', 'profile-photos', false, 5 * 1024 * 1024, array['image/jpeg']);

-- Add under your own folder, read either folder. No rule lets a phone change or delete a file.
create policy profile_photos_read on storage.objects for select to authenticated using (
  bucket_id = 'profile-photos' and private.is_person());
create policy profile_photos_add on storage.objects for insert to authenticated with check (
  bucket_id = 'profile-photos' and private.is_person() and (storage.foldername(name))[1] = auth.uid()::text);
