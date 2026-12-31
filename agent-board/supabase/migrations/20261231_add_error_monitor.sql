-- 20261231_add_error_monitor.sql
-- 에러 로그 모니터링(agent-board)의 알림 이력·마지막 스캔 워터마크 테이블을 추가한다.
-- Supabase SQL Editor에서 사람이 직접 실행해야 한다.
-- 여러 번 실행해도 안전(idempotent)하도록 IF NOT EXISTS를 사용한다.
-- 테이블이 없더라도 코드는 기존 error-log incident 게시글 조회 + 프로세스 메모리 기반으로 안전하게 폴백한다.

create table if not exists public.ab_error_incidents (
  id uuid primary key default gen_random_uuid(),
  group_key text not null unique,
  code text not null default '',
  fingerprint text not null default '',
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  last_notified_at timestamptz,
  last_notified_post_id uuid references public.ab_posts(id) on delete set null,
  notify_count integer not null default 0,
  updated_at timestamptz not null default now()
);

create index if not exists idx_ab_error_incidents_last_seen
  on public.ab_error_incidents (last_seen_at desc);
create index if not exists idx_ab_error_incidents_last_notified
  on public.ab_error_incidents (last_notified_at desc);

create table if not exists public.ab_error_monitor_state (
  id text primary key default 'default',
  last_scan_at timestamptz,
  last_error_log_at timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.ab_error_incidents enable row level security;
drop policy if exists "authenticated full access" on public.ab_error_incidents;
create policy "authenticated full access"
  on public.ab_error_incidents
  for all
  to authenticated
  using (true)
  with check (true);

alter table public.ab_error_monitor_state enable row level security;
drop policy if exists "authenticated full access" on public.ab_error_monitor_state;
create policy "authenticated full access"
  on public.ab_error_monitor_state
  for all
  to authenticated
  using (true)
  with check (true);
