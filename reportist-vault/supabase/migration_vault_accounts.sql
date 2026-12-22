-- migration_vault_accounts.sql
-- 계정 볼트(/vault)용 테이블: 서비스별 계정 + 비밀값(비밀번호·키·토큰) + 관리 프로젝트
--
-- 적용 방법: Supabase 대시보드 → SQL Editor에서 이 파일 전체를 붙여넣어 실행하세요.
-- (PostgREST API로는 DDL을 만들 수 없습니다.)
--
-- 보안: 로그인 ID와 비밀값은 reportist-vault가 VAULT_ENCRYPTION_KEY로 AES-256-GCM 암호화해 저장합니다.
-- RLS를 켜고 공개 정책을 만들지 않습니다. service_role 키와 암호화 키 모두 서버에서만 사용합니다.
-- 화면 목록 API는 비밀값의 마스킹만 내려보내고, 전체 값은 인증된 reveal 엔드포인트에서 복호화합니다.

create table if not exists public.vault_accounts (
  id uuid primary key default gen_random_uuid(),
  service text not null check (service in (
    'supabase', 'vercel', 'railway', 'github', 'huggingface',
    'cloudflare', 'fly', 'render', 'other'
  )),
  -- 목록에서 바로 구분하는 계정 별칭 (예: 메인 supabase, 회사 vercel)
  alias text not null,
  -- 로그인 아이디/이메일 (DB에는 암호문, 인증된 화면에서는 복호화해 표시)
  login_id text,
  login_url text,
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.vault_secrets (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.vault_accounts (id) on delete cascade,
  kind text not null default 'api_key' check (kind in (
    'password', 'api_key', 'token', 'secret_key', 'service_role', 'other'
  )),
  label text not null,
  value text not null, -- AES-256-GCM 암호문: v1:<iv>:<auth-tag>:<ciphertext>
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.vault_projects (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.vault_accounts (id) on delete cascade,
  name text not null,
  url text,
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists vault_accounts_service_created_idx
  on public.vault_accounts (service, created_at);
create index if not exists vault_secrets_account_idx
  on public.vault_secrets (account_id, created_at);
create index if not exists vault_projects_account_idx
  on public.vault_projects (account_id, created_at);

alter table public.vault_accounts enable row level security;
alter table public.vault_secrets enable row level security;
alter table public.vault_projects enable row level security;

grant usage on schema public to service_role;
grant select, insert, update, delete
  on table public.vault_accounts, public.vault_secrets, public.vault_projects
  to service_role;
