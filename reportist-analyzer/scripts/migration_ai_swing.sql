-- ==============================================================================
-- AI Swing Committee (AI 스윙 위원회) Supabase Database Migration
--
-- 1. swing_market_snapshots    : 일일 시장폭·섹터 순환·스윙 후보·매크로 스냅샷 (PK: us_date)
-- 2. swing_plans               : 위원회 최종 SwingPlan 계약서 (PK: plan_id)
-- 3. swing_deliberation_logs   : 19마리 동물별 근거·판정·인계 메모 로그
-- 4. swing_portfolio_snapshots : toss-broker 계좌 잔고·보유·환율 스냅샷
-- 5. swing_executions          : SHADOW / LIVE 주문 체결 및 손절 실행 로그
--
-- 보안 원칙:
--   - 모든 테이블은 RLS를 활성화하고, 서버(reportist-analyzer / gateway)와 로컬 toss-broker는
--     서비스 롤 키(SUPABASE_SERVICE_ROLE_KEY)로만 접근합니다.
--   - 토스 계좌 번호·OAuth 시크릿은 어떤 테이블에도 저장하지 않습니다.
--   - Supabase 대시보드 > SQL Editor 에서 멱등 실행 가능합니다.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. swing_market_snapshots: 일일 배치 시장·섹터·후보·매크로 스냅샷
-- ------------------------------------------------------------------------------
create table if not exists public.swing_market_snapshots (
  us_date         date        not null primary key,
  market          text        not null default 'US',
  breadth_json    jsonb       not null default '{}'::jsonb,
  sectors_json    jsonb       not null default '{}'::jsonb,
  candidates_json jsonb       not null default '[]'::jsonb,
  macro_json      jsonb       not null default '{}'::jsonb,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create index if not exists swing_market_snapshots_market_date_idx
  on public.swing_market_snapshots (market, us_date desc);

alter table public.swing_market_snapshots enable row level security;


-- ------------------------------------------------------------------------------
-- 2. swing_plans: 위원회 최종 계절 판정 및 SwingPlan 계약서
-- ------------------------------------------------------------------------------
create table if not exists public.swing_plans (
  plan_id             text        not null primary key,
  us_date             date        not null,
  market              text        not null default 'US',
  mode                text        not null default 'SHADOW' check (mode in ('SHADOW', 'LIVE')),
  season              text        not null check (season in ('ICE_AGE', 'THAW', 'BOOM', 'PULLBACK')),
  confidence          numeric     not null check (confidence >= 0 and confidence <= 1),
  target_exposure_pct numeric     not null check (target_exposure_pct >= 0 and target_exposure_pct <= 100),
  plan_json           jsonb       not null,
  status              text        not null default 'PENDING' check (status in ('PENDING', 'CONSUMED', 'EXPIRED', 'REJECTED')),
  reject_reason       text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create index if not exists swing_plans_date_idx
  on public.swing_plans (us_date desc, created_at desc);
create index if not exists swing_plans_status_idx
  on public.swing_plans (status, us_date desc);

alter table public.swing_plans enable row level security;


-- ------------------------------------------------------------------------------
-- 3. swing_deliberation_logs: 19마리 동물별 심의 결과·근거·투표 로그
-- ------------------------------------------------------------------------------
create table if not exists public.swing_deliberation_logs (
  id            bigint      generated always as identity primary key,
  plan_id       text        not null references public.swing_plans(plan_id) on delete cascade,
  desk          text        not null check (desk in ('market', 'discovery', 'review', 'risk', 'decision')),
  agent_id      text        not null,
  symbol        text,
  verdict       text        not null check (verdict in ('우호', '중립', '경계')),
  confidence    numeric,
  line          text        not null,
  handoff_note  text,
  evidence_json jsonb       not null default '[]'::jsonb,
  result_json   jsonb       not null default '{}'::jsonb,
  model         text,
  elapsed_ms    integer     default 0,
  created_at    timestamptz not null default now()
);

create index if not exists swing_deliberation_logs_plan_idx
  on public.swing_deliberation_logs (plan_id, id);
create index if not exists swing_deliberation_logs_agent_idx
  on public.swing_deliberation_logs (agent_id, created_at desc);
create index if not exists swing_deliberation_logs_symbol_idx
  on public.swing_deliberation_logs (symbol, created_at desc);

alter table public.swing_deliberation_logs enable row level security;


-- ------------------------------------------------------------------------------
-- 4. swing_portfolio_snapshots: 계좌 잔고·보유 종목·환율 스냅샷 (toss-broker 동기화)
-- ------------------------------------------------------------------------------
create table if not exists public.swing_portfolio_snapshots (
  id                bigint      generated always as identity primary key,
  account_id        text        not null default 'default',
  mode              text        not null default 'SHADOW' check (mode in ('SHADOW', 'LIVE')),
  synced_at         timestamptz not null default now(),
  total_equity_usd  numeric     not null default 0,
  total_equity_krw  numeric     not null default 0,
  cash_usd          numeric     not null default 0,
  cash_krw          numeric     not null default 0,
  fx_rate           numeric     not null default 1350,
  exposure_pct      numeric     not null default 0,
  holdings_json     jsonb       not null default '[]'::jsonb
);

create index if not exists swing_portfolio_snapshots_acct_idx
  on public.swing_portfolio_snapshots (account_id, mode, synced_at desc);

alter table public.swing_portfolio_snapshots enable row level security;


-- ------------------------------------------------------------------------------
-- 5. swing_executions: SHADOW / LIVE 주문 체결 및 장중 손절 실행 로그
-- ------------------------------------------------------------------------------
create table if not exists public.swing_executions (
  id              bigint      generated always as identity primary key,
  plan_id         text        references public.swing_plans(plan_id) on delete set null,
  us_date         date        not null,
  mode            text        not null default 'SHADOW' check (mode in ('SHADOW', 'LIVE')),
  symbol          text        not null,
  side            text        not null check (side in ('BUY', 'SELL')),
  action          text        not null check (action in ('SELL_ALL', 'TRIM_HALF', 'NEW_BUY', 'PYRAMID_ADD', 'STOP_LOSS')),
  requested_usd   numeric     not null default 0,
  filled_qty      numeric     not null default 0,
  filled_price    numeric     not null default 0,
  order_id        text,
  client_order_id text        not null unique,
  reason          text,
  executed_at     timestamptz not null default now()
);

create index if not exists swing_executions_date_idx
  on public.swing_executions (us_date desc, executed_at desc);
create index if not exists swing_executions_symbol_idx
  on public.swing_executions (symbol, executed_at desc);
create index if not exists swing_executions_plan_idx
  on public.swing_executions (plan_id);

alter table public.swing_executions enable row level security;
