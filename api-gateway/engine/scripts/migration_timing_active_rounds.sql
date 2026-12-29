-- 타이밍 드릴 진행 중 라운드 스냅샷 테이블
-- Supabase SQL Editor에서 실행하세요.
--
-- HF Space 재배포·재시작으로 인메모리 라운드가 사라져도, 저장된 메타데이터로
-- 캔들을 1회 재조회해 라운드를 지연 복원(lazy hydration)한다.
-- 캔들 전체를 저장하지 않으므로 행 하나는 수백 바이트 수준이다.
-- service_role(백엔드)만 읽고 쓴다. 프론트는 이 테이블에 접근하지 않는다.

create table if not exists public.timing_active_rounds (
  round_id       text        primary key,
  symbol         text        not null,
  name           text        not null,
  market         text        not null,
  interval       text        not null check (interval in ('1m', '5m', '1d')),
  range_period   text        not null,
  decision_ts    bigint      not null,
  cursor_ts      bigint      not null,
  entry_ts       bigint,
  entry_price    numeric(14, 4),
  status         text        not null check (status in ('playing', 'long')),
  mode           text        not null check (mode in ('1s', '3s', '5s', 'manual')),
  speed_ms       integer     not null default 1000,
  created_epoch  bigint      not null,
  capital_krw    bigint      not null,
  game_token     text,
  expires_at     bigint      not null,
  updated_at     timestamptz not null default now()
);

alter table public.timing_active_rounds enable row level security;

drop policy if exists "Allow service_role full access for timing_active_rounds"
  on public.timing_active_rounds;
create policy "Allow service_role full access for timing_active_rounds"
  on public.timing_active_rounds for all
  using (auth.role() = 'service_role')
  with check (auth.role() = 'service_role');

create index if not exists idx_timing_active_rounds_expires
  on public.timing_active_rounds (expires_at);

-- 만료된 스냅샷 정리용 (주기적 실행 또는 스냅샷 저장 시 함께 호출).
create or replace function public.cleanup_timing_active_rounds()
returns integer
language plpgsql
security definer
as $$
declare
  deleted_count integer;
begin
  delete from public.timing_active_rounds where expires_at < extract(epoch from now())::bigint;
  get diagnostics deleted_count = row_count;
  return deleted_count;
end;
$$;
