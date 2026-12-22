-- The description and photo of a Mix, the same on both phones. Last write wins.

alter table public.mixes add column description text not null default '' check (length(description) <= 500);
alter table public.mixes add column photo_path text; -- a file in the mix-photos bucket; empty = no photo

create function public.set_mix_description(p_mix uuid, p_text text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not private.is_member(p_mix) then
    raise exception 'You are not in that Mix.';
  end if;
  update public.mixes set description = coalesce(p_text, '') where id = p_mix;
end;
$$;

-- The phone uploads the file first, then points the Mix at it.
create function public.set_mix_photo(p_mix uuid, p_path text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not private.is_member(p_mix) then
    raise exception 'You are not in that Mix.';
  end if;
  if p_path is not null and not exists (
    select 1 from storage.objects
    where bucket_id = 'mix-photos' and name = p_path and (storage.foldername(name))[1] = p_mix::text
  ) then
    raise exception 'Upload the photo first.';
  end if;
  update public.mixes set photo_path = p_path where id = p_mix;
end;
$$;

revoke execute on function public.set_mix_description(uuid, text), public.set_mix_photo(uuid, text) from public, anon;
grant execute on function public.set_mix_description(uuid, text), public.set_mix_photo(uuid, text) to authenticated, service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('mix-photos', 'mix-photos', false, 5 * 1024 * 1024, array['image/jpeg']);

-- Members add and read, under a folder named after the Mix. No rule lets a phone change or delete a file.
create policy mix_photos_read on storage.objects for select to authenticated using (
  bucket_id = 'mix-photos' and exists (select 1 from public.mix_members m
    where m.user_id = auth.uid() and m.mix_id::text = (storage.foldername(objects.name))[1]));
create policy mix_photos_add on storage.objects for insert to authenticated with check (
  bucket_id = 'mix-photos' and exists (select 1 from public.mix_members m
    where m.user_id = auth.uid() and m.mix_id::text = (storage.foldername(objects.name))[1]));
