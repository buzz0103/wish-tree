-- 소원 이미지 저장 공간과 보안 규칙
-- Supabase 대시보드 > SQL Editor 에 통째로 붙여 넣고 Run 하면 됩니다.
-- 이미지는 wish-images/{사람 id}/{소원 id}.webp 로 저장되고, 누구나 주소로 볼 수 있습니다.

-- 공개 버킷: 한 장 최대 1MB, webp·jpeg 만 받는다 (브라우저에서 미리 줄여서 올린다)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('wish-images', 'wish-images', true, 1048576, array['image/webp', 'image/jpeg'])
on conflict (id) do update set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- 자기 폴더({사람 id}/)에만 올리고, 보고, 지울 수 있다
drop policy if exists "wish_images_insert_own" on storage.objects;
create policy "wish_images_insert_own" on storage.objects for insert to authenticated with check (bucket_id = 'wish-images' and (storage.foldername(name))[1] = (select auth.uid()::text));

drop policy if exists "wish_images_select_own" on storage.objects;
create policy "wish_images_select_own" on storage.objects for select to authenticated using (bucket_id = 'wish-images' and (storage.foldername(name))[1] = (select auth.uid()::text));

drop policy if exists "wish_images_delete_own" on storage.objects;
create policy "wish_images_delete_own" on storage.objects for delete to authenticated using (bucket_id = 'wish-images' and (storage.foldername(name))[1] = (select auth.uid()::text));

-- 같은 파일을 다시 올릴 때(덮어쓰기) 필요하다
drop policy if exists "wish_images_update_own" on storage.objects;
create policy "wish_images_update_own" on storage.objects for update to authenticated using (bucket_id = 'wish-images' and (storage.foldername(name))[1] = (select auth.uid()::text)) with check (bucket_id = 'wish-images' and (storage.foldername(name))[1] = (select auth.uid()::text));
