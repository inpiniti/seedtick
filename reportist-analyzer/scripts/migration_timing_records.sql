-- 타이밍 드릴 무로그인 기록 / 리더보드 테이블
-- Supabase SQL Editor에서 실행하세요. (등급은 티어명으로 저장합니다.)
--
-- 기록은 analyzer 백엔드(service_role)에서만 쓰고, 조회도 /api/timing/leaderboard로만 제공한다.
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
  created_at           timestamptz not null default now()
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
