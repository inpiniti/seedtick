-- 타이밍 드릴 시즌 1: 누적 티어 / LP / 닉네임 소유권
-- Supabase SQL Editor에서 실행하세요. 기존 records 데이터는 수익률 보드에 그대로 남고,
-- 누적 티어는 이 마이그레이션 이후부터 브론즈 0 LP로 시작합니다 (백필 없음).

-- ── 플레이어(기기 1개 ↔ 닉네임 1개). 서비스 역할만 접근 ───────────
create table if not exists public.timing_players (
  player_id        uuid        primary key default gen_random_uuid(),
  client_id        text        not null unique,
  nickname         text        not null check (char_length(nickname) between 2 and 12),
  rating           integer     not null default 0 check (rating >= 0),
  tier             text        not null default '브론즈' check (
    tier in ('챌린저', '마스터', '다이아몬드', '플래티넘', '골드', '실버', '브론즈')
  ),
  peak_rating      integer     not null default 0 check (peak_rating >= 0),
  peak_tier        text        not null default '브론즈' check (
    peak_tier in ('챌린저', '마스터', '다이아몬드', '플래티넘', '골드', '실버', '브론즈')
  ),
  win_streak       integer     not null default 0 check (win_streak >= 0),
  max_win_streak   integer     not null default 0 check (max_win_streak >= 0),
  games_played     integer     not null default 0 check (games_played >= 0),
  wins             integer     not null default 0 check (wins >= 0),
  demotion_shield  smallint    not null default 0 check (demotion_shield between 0 and 1),
  -- 중도 포기 감지용: 시작한 게임과 확정된 거래 수
  active_game_id   text,
  active_game_trades integer   not null default 0 check (active_game_trades >= 0),
  -- 복구 코드 원문은 저장하지 않고 SHA-256 해시만 둔다.
  recovery_hash    text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

alter table public.timing_players enable row level security;

drop policy if exists "Allow service_role full access for timing_players"
  on public.timing_players;
create policy "Allow service_role full access for timing_players"
  on public.timing_players for all
  using (auth.role() = 'service_role')
  with check (auth.role() = 'service_role');

-- 닉네임은 대소문자 무시하고 유일 (단, 디폴트 닉네임은 등록 대상이 아니다).
create unique index if not exists idx_timing_players_nickname_lower
  on public.timing_players (lower(nickname));
create index if not exists idx_timing_players_rating
  on public.timing_players (rating desc, wins desc);

-- ── 기존 완주 기록 확장 (아이템포턴트) ─────────────────────────────
alter table public.timing_records add column if not exists player_id uuid;
alter table public.timing_records add column if not exists match_grade text;
alter table public.timing_records add column if not exists tier_before text;
alter table public.timing_records add column if not exists rating_before integer;
alter table public.timing_records add column if not exists rating_after integer;
alter table public.timing_records add column if not exists lp_delta integer;
alter table public.timing_records add column if not exists win_streak integer;
alter table public.timing_records add column if not exists max_win_streak integer;
alter table public.timing_records add column if not exists promoted boolean not null default false;
alter table public.timing_records add column if not exists demoted boolean not null default false;
alter table public.timing_records add column if not exists at_risk boolean not null default false;
alter table public.timing_records add column if not exists tier_applied boolean not null default false;

create index if not exists idx_timing_records_player
  on public.timing_records (player_id, created_at desc);
