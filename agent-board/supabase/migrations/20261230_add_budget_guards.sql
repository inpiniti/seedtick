-- 20261230_add_budget_guards.sql
-- ab_system_settings에 비용·서브태스크 실행 횟수 상한 컬럼을 추가한다.
--   daily_budget_usd        : 당일 누적 비용 상한(USD). null이면 제한 없음
--   post_budget_usd         : 게시글 1건 누적 비용 상한(USD). null이면 제한 없음
--   max_subtask_runs_per_post : 게시글 1건당 서브태스크 실행 횟수 상한. 0이면 제한 없음
-- Supabase SQL Editor에서 사람이 직접 실행해야 한다.
-- 여러 번 실행해도 안전(idempotent)하도록 IF NOT EXISTS를 사용한다.
-- 기본값은 기존 동작을 막지 않도록 null / 0(제한 없음)이다.

alter table public.ab_system_settings
  add column if not exists daily_budget_usd double precision
    check (daily_budget_usd is null or daily_budget_usd >= 0);

alter table public.ab_system_settings
  add column if not exists post_budget_usd double precision
    check (post_budget_usd is null or post_budget_usd >= 0);

alter table public.ab_system_settings
  add column if not exists max_subtask_runs_per_post integer not null default 0
    check (max_subtask_runs_per_post >= 0);
