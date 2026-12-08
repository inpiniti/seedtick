-- 타이밍 드릴 무로그인 기록 / 리더보드 테이블
-- Supabase SQL Editor에서 실행하세요. (등급은 티어명으로 저장합니다.)
--
-- 기록은 analyzer 백엔드(service_role)에서만 쓰고, 조회도 /api/timing/*로만 제공한다.
-- 프론트는 anon 키를 갖지 않으므로 개발자 도구로 수익률을 조작할 수 없다.

create table if not exists public.timing_records (
  id                   bigserial   primary key,
  game_id              text        not null unique,       -- 1게임 1기록 (중복 등록 방지)
  nickname             text        not null default '아무개'
                                   check (char_length(nickname) between 1 and 12),
  challenge_years      smallint    not null check (challenge_years in (1, 3, 5, 10)),
  target_days          integer     not null,
  cumulative_days      integer     not null,
  speed_mode           text        not null check (speed_mode in ('1s', '3s', '5s', 'manual')),
  initial_capital_krw  bigint      not null default 10000000,
  final_capital_krw    bigint      not null,
  total_return_pct     numeric(10, 2) not null,
  benchmark_return_pct numeric(10, 2) not null,
  alpha_pct            numeric(10, 2) not null,           -- 누적 초과 수익률
  cagr_pct             numeric(8, 2)  not null,           -- 연환산 수익률
  excess_cagr_pct      numeric(8, 2)  not null,           -- 연환산 초과 수익률 (티어 산정 기준)
  is_win               boolean     not null,
  tier                 text        not null check (
    tier in ('챌린저', '마스터', '다이아몬드', '플래티넘', '골드', '실버', '브론즈')
  ),
  rounds_played        integer     not null default 0,
  trades_count         integer     not null default 0,
  win_trades_count     integer     not null default 0,
  created_at           timestamptz not null default now(),

  -- Level A: 게임 단위 요약 (서버가 서명한 토큰에서 완주 시 1회 저장)
  mdd_pct              numeric(8, 2),                    -- 라운드 종료 자산 기준 최대 낙폭
  min_capital_krw      bigint,
  peak_capital_krw     bigint,
  sum_win_pct          numeric(12, 2),                   -- 익절 수익률 합계 (가중 평균 산출용)
  sum_loss_pct         numeric(12, 2),                   -- 손절 수익률 합계(음수)
  max_win_pct          numeric(8, 2),
  max_loss_pct         numeric(8, 2),
  sum_win_hold_days    integer,                          -- 처분 효과: 익절 보유일 합계
  sum_loss_hold_days   integer,                          -- 처분 효과: 손절 보유일 합계
  archetype            text,                             -- 6종 매매 성향 태그
  pass_count           integer     not null default 0,
  pass_good_count      integer     not null default 0,   -- 폭락 회피
  pass_miss_count      integer     not null default 0,   -- 놓친 상승
  auto_close_count     integer     not null default 0,
  max_win_streak       integer     not null default 0,
  max_loss_streak      integer     not null default 0,
  sum_wait_days        integer     not null default 0,
  pause_count          integer     not null default 0,
  play_duration_sec    integer,                          -- 게임 시작~완주 실제 소요 초
  client_id            text                              -- 익명 기기 구분(해시값, 로그인 아님)
);

alter table public.timing_records enable row level security;

drop policy if exists "Allow service_role full access for timing_records"
  on public.timing_records;
create policy "Allow service_role full access for timing_records"
  on public.timing_records for all
  using (auth.role() = 'service_role')
  with check (auth.role() = 'service_role');

-- 기간별 전체 순위 (수익률 DESC → 거래 수 DESC → 선착순)
create index if not exists idx_timing_records_years_return
  on public.timing_records (challenge_years, total_return_pct desc, trades_count desc, created_at asc);

-- 오늘/이번주/이번달 필터용
create index if not exists idx_timing_records_years_created
  on public.timing_records (challenge_years, created_at desc, total_return_pct desc);

-- 중복 등록 조회용 (game_id unique 제약이 이미 있지만 조회 경로도 함께 둔다)
create index if not exists idx_timing_records_game_id
  on public.timing_records (game_id);

-- 닉네임별 통계 페이지용
create index if not exists idx_timing_records_nickname_created
  on public.timing_records (nickname, created_at desc);

-- Level B: 라운드 단위 로그 (해답 공개 후 서버가 직접 1행 저장)
create table if not exists public.timing_round_logs (
  id                    bigserial primary key,
  round_id              text      not null unique,        -- 1라운드 1행 (재시도가 있어도 중복 방지)
  game_id               text      not null,
  round_seq             integer   not null,
  symbol                text      not null,
  market                text      not null,
  decision_date         text,
  action                text      not null,
  pnl_pct               numeric(10, 2) not null,
  pnl_krw               bigint    not null,
  capital_after         bigint    not null,
  entry_week52_pos      numeric(6, 2),                   -- 진입가의 52주 범위 내 위치(0~100%)
  entry_ma20_gap_pct    numeric(8, 2),                   -- 진입가 vs 20일선 괴리율
  entry_ma120_gap_pct   numeric(8, 2),                   -- 진입가 vs 120일선 괴리율
  context_trend_60d_pct numeric(8, 2),                   -- 결정 직전 60봉 등락률
  context_vol_20d_pct   numeric(8, 2),                   -- 결정 직전 20봉 일간 변동률 표준편차
  mfe_pct               numeric(8, 2),                   -- 보유 중 최대 평가익
  mae_pct               numeric(8, 2),                   -- 보유 중 최대 평가손
  post_best_pct         numeric(8, 2),                   -- 결정 후 최고 상승(놓친 수익)
  post_worst_pct        numeric(8, 2),                   -- 결정 후 최저 하락(피한 손실)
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
