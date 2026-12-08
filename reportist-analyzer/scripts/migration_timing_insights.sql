-- 기존 배포용 업그레이드 마이그레이션 (idempotent, 여러 번 실행해도 안전)
-- timing_records.sql을 이미 실행한 DB에서 닉네임별 통계/심화 인사이트 수집을 켠다.
-- Supabase SQL Editor에서 서비스 역할로 실행하세요.

-- ── Level A: 게임 요약 컬럼 ────────────────────────────────────────
alter table public.timing_records add column if not exists mdd_pct numeric(8, 2);
alter table public.timing_records add column if not exists min_capital_krw bigint;
alter table public.timing_records add column if not exists peak_capital_krw bigint;
alter table public.timing_records add column if not exists sum_win_pct numeric(12, 2);
alter table public.timing_records add column if not exists sum_loss_pct numeric(12, 2);
alter table public.timing_records add column if not exists max_win_pct numeric(8, 2);
alter table public.timing_records add column if not exists max_loss_pct numeric(8, 2);
alter table public.timing_records add column if not exists sum_win_hold_days integer;
alter table public.timing_records add column if not exists sum_loss_hold_days integer;
alter table public.timing_records add column if not exists archetype text;
alter table public.timing_records add column if not exists pass_count integer not null default 0;
alter table public.timing_records add column if not exists pass_good_count integer not null default 0;
alter table public.timing_records add column if not exists pass_miss_count integer not null default 0;
alter table public.timing_records add column if not exists auto_close_count integer not null default 0;
alter table public.timing_records add column if not exists max_win_streak integer not null default 0;
alter table public.timing_records add column if not exists max_loss_streak integer not null default 0;
alter table public.timing_records add column if not exists sum_wait_days integer not null default 0;
alter table public.timing_records add column if not exists pause_count integer not null default 0;
alter table public.timing_records add column if not exists play_duration_sec integer;
alter table public.timing_records add column if not exists client_id text;

create index if not exists idx_timing_records_nickname_created
  on public.timing_records (nickname, created_at desc);

-- ── Level B: 라운드 로그 ───────────────────────────────────────────
create table if not exists public.timing_round_logs (
  id                    bigserial primary key,
  round_id              text      not null unique,
  game_id               text      not null,
  round_seq             integer   not null,
  symbol                text      not null,
  market                text      not null,
  decision_date         text,
  action                text      not null,
  pnl_pct               numeric(10, 2) not null,
  pnl_krw               bigint    not null,
  capital_after         bigint    not null,
  entry_week52_pos      numeric(6, 2),
  entry_ma20_gap_pct    numeric(8, 2),
  entry_ma120_gap_pct   numeric(8, 2),
  context_trend_60d_pct numeric(8, 2),
  context_vol_20d_pct   numeric(8, 2),
  mfe_pct               numeric(8, 2),
  mae_pct               numeric(8, 2),
  post_best_pct         numeric(8, 2),
  post_worst_pct        numeric(8, 2),
  wait_bars             integer   not null default 0,
  holding_bars          integer   not null default 0,
  game_days             integer   not null default 0,
  tone                  text,
  auto_closed           boolean   not null default false,
  created_at            timestamptz not null default now()
);

alter table public.timing_round_logs enable row level security;

drop policy if exists "Allow service_role full access for timing_round_logs"
  on public.timing_round_logs;
create policy "Allow service_role full access for timing_round_logs"
  on public.timing_round_logs for all
  using (auth.role() = 'service_role')
  with check (auth.role() = 'service_role');

create index if not exists idx_timing_round_logs_game_seq
  on public.timing_round_logs (game_id, round_seq);
create index if not exists idx_timing_round_logs_created
  on public.timing_round_logs (created_at desc);
