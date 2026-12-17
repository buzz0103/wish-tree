-- 소원 트리 테이블과 보안 규칙
-- Supabase 대시보드 > SQL Editor 에 통째로 붙여 넣고 Run 하면 됩니다.
-- 사람(익명 계정)마다 한 줄, items 에 그 사람의 소원 카드 최대 5장이 들어갑니다.

create table if not exists public.wishes (
    owner uuid primary key default auth.uid() references auth.users (id) on delete cascade,
    items jsonb not null default '[]'::jsonb,
    updated_at timestamptz not null default now(),
    constraint wishes_items_array check (jsonb_typeof(items) = 'array'),
    constraint wishes_items_count check (jsonb_array_length(items) <= 5),
    constraint wishes_items_size check (octet_length(items::text) <= 4000)
);

alter table public.wishes enable row level security;

-- 누구나 모든 소원을 볼 수 있다
drop policy if exists "wishes_select_all" on public.wishes;
create policy "wishes_select_all" on public.wishes for select to anon, authenticated using (true);

-- 자기 줄만 만들고, 고치고, 지울 수 있다
drop policy if exists "wishes_insert_own" on public.wishes;
create policy "wishes_insert_own" on public.wishes for insert to authenticated with check (owner = (select auth.uid()));

drop policy if exists "wishes_update_own" on public.wishes;
create policy "wishes_update_own" on public.wishes for update to authenticated using (owner = (select auth.uid())) with check (owner = (select auth.uid()));

drop policy if exists "wishes_delete_own" on public.wishes;
create policy "wishes_delete_own" on public.wishes for delete to authenticated using (owner = (select auth.uid()));

grant select on public.wishes to anon, authenticated;
grant insert, update, delete on public.wishes to authenticated;

-- 다른 사람이 단 소원이 바로 보이도록 실시간 알림을 켠다
do $$
begin
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'wishes') then
        alter publication supabase_realtime add table public.wishes;
    end if;
end $$;
