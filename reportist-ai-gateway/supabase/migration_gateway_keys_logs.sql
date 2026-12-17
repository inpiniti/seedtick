-- migration_gateway_keys_logs.sql
-- 게이트웨이 관리 UI(/gateway)용 테이블: 제공사 API 키 저장소 + 요청 attempt 로그
--
-- 적용 방법: Supabase 대시보드 → SQL Editor에서 이 파일 전체를 붙여넣어 실행하세요.
-- (PostgREST API로는 DDL을 만들 수 없습니다.)
--
-- 보안: RLS를 켜고 공개 정책을 만들지 않습니다. service_role 키만 접근할 수 있고,
-- 게이트웨이는 SUPABASE_SERVICE_ROLE_KEY로 서버에서만 읽고 씁니다.
-- UI의 키 목록 API는 마스킹된 값만 반환하며 전체 키는 브라우저로 전송하지 않습니다.

create table if not exists public.gateway_api_keys (
  id uuid primary key default gen_random_uuid(),
  provider text not null check (provider in ('openrouter', 'kilo', 'opencode', 'cline', 'gemini', 'orcarouter')),
  alias text,
  api_key text not null,
  -- 게이트웨이 내부 해시 규약과 동일합니다 (apiKey.slice(-8)).
  key_hash text not null,
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists gateway_api_keys_provider_enabled_idx
  on public.gateway_api_keys (provider, enabled, created_at);

create table if not exists public.gateway_request_logs (
  id bigint generated always as identity primary key,
  ts timestamptz not null default now(),
  provider text,
  model_id text,
  key_hash text,
  key_alias text,
  status text not null check (status in ('success', 'failure')),
  http_status integer,
  category text,
  latency_ms integer,
  source text,
  detail text
);

create index if not exists gateway_request_logs_ts_idx
  on public.gateway_request_logs (ts desc);

create index if not exists gateway_request_logs_provider_status_idx
  on public.gateway_request_logs (provider, status, ts desc);

alter table public.gateway_api_keys enable row level security;
alter table public.gateway_request_logs enable row level security;
