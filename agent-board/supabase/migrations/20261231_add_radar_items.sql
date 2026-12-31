-- 20261231_add_radar_items.sql
-- PM 정기 기술 소식 레이더가 수집·게시한 항목 이력을 저장하는 ab_radar_items 테이블을 추가한다.
-- Supabase SQL Editor에서 사람이 직접 실행해야 한다.
-- 여러 번 실행해도 안전(idempotent)하도록 IF NOT EXISTS를 사용한다.
-- 테이블이 없더라도 코드는 메모리 + 기존 tech-radar 게시글 조회 기반으로 안전하게 폴백한다.

create table if not exists public.ab_radar_items (
  id uuid primary key default gen_random_uuid(),
  source text not null,
  title text not null,
  url text not null unique,
  summary text not null default '',
  score integer not null default 0,
  tags text[] not null default '{}',
  posted_post_id uuid references public.ab_posts(id) on delete set null,
  first_seen_at timestamptz not null default now()
);

create index if not exists idx_ab_radar_items_first_seen
  on public.ab_radar_items (first_seen_at desc);

alter table public.ab_radar_items enable row level security;

drop policy if exists "authenticated full access" on public.ab_radar_items;
create policy "authenticated full access"
  on public.ab_radar_items
  for all
  to authenticated
  using (true)
  with check (true);
