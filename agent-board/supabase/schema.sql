-- =============================================================================
-- Agent Board 전용 Supabase 스키마 (신규 Supabase 프로젝트용, 재실행 안전/멱등)
-- =============================================================================
-- 사용법:
--   1. 새 Supabase 프로젝트 생성
--   2. Authentication -> Providers -> Email에서 "Allow new users to sign up" 비활성화 후
--      본인 관리자 계정 1개만 생성 (Dashboard -> Authentication -> Users -> Add user)
--   3. SQL Editor에서 이 파일 전체를 실행
--   4. (선택) 아래 RLS 정책에 본인 이메일 조건을 추가해 1인 접근을 더욱 엄격히 잠글 수 있음
-- =============================================================================

create extension if not exists pgcrypto;

-- 공통 updated_at 자동 갱신 함수
create or replace function public.ab_set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- 1. 전역 시스템 설정 (싱글톤: Kill Switch, 완전 자동 모드, 2주 업그레이드 주기 등)
create table if not exists public.ab_system_settings (
  id text primary key default 'default' check (id = 'default'),
  full_auto_mode boolean not null default true,
  paused boolean not null default false,
  max_concurrency integer not null default 3 check (max_concurrency between 1 and 20),
  max_auto_turns_per_post integer not null default 8 check (max_auto_turns_per_post between 1 and 50),
  -- 비용·실행 횟수 상한(모두 additive, null/0이면 제한 없음)
  daily_budget_usd double precision check (daily_budget_usd is null or daily_budget_usd >= 0),
  post_budget_usd double precision check (post_budget_usd is null or post_budget_usd >= 0),
  max_subtask_runs_per_post integer not null default 0 check (max_subtask_runs_per_post >= 0),
  upgrade_interval_days integer not null default 14 check (upgrade_interval_days between 1 and 90),
  auto_apply_upgrades boolean not null default true,
  default_execution_mode text not null default 'opencode'
    check (default_execution_mode in ('claude_direct', 'opencode', 't3_code', 'auto')),
  default_provider_route text not null default 'ai_gateway'
    check (default_provider_route in ('ai_gateway', 'claude_native', 'opencode_direct')),
  ai_gateway_url text not null default '',
  updated_at timestamptz not null default now()
);

-- 기존 DB에도 예산 가드 컬럼을 멱등하게 추가한다(별도 마이그레이션: 20261230_add_budget_guards.sql).
alter table public.ab_system_settings
  add column if not exists daily_budget_usd double precision check (daily_budget_usd is null or daily_budget_usd >= 0);
alter table public.ab_system_settings
  add column if not exists post_budget_usd double precision check (post_budget_usd is null or post_budget_usd >= 0);
alter table public.ab_system_settings
  add column if not exists max_subtask_runs_per_post integer not null default 0 check (max_subtask_runs_per_post >= 0);

-- 2. 관리 대상 워크스페이스(프로젝트/레포지토리)
create table if not exists public.ab_workspaces (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  root_path text not null,
  default_branch text not null default 'main',
  t3_project_id text,
  worktree_enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 3. 로컬 러너 데몬 하트비트 (웹 UI에서 온라인 상태·동시 작업 수 확인)
create table if not exists public.ab_runners (
  id uuid primary key default gen_random_uuid(),
  runner_key text not null unique,
  hostname text not null,
  platform text not null,
  claude_version text,
  t3_connected boolean not null default false,
  status text not null default 'online' check (status in ('online', 'paused', 'offline')),
  active_runs integer not null default 0,
  max_concurrency integer not null default 3,
  last_heartbeat_at timestamptz not null default now(),
  metadata_json jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 4. reportist-ai-gateway 가용 모델 캐시 (로컬 러너가 주기적 동기화)
create table if not exists public.ab_gateway_models (
  model_id text primary key,
  provider text not null,
  display_name text not null,
  context_length integer,
  available boolean not null default true,
  tier text not null default 'standard' check (tier in ('reasoning', 'coding', 'standard', 'fast')),
  raw_json jsonb not null default '{}'::jsonb,
  synced_at timestamptz not null default now()
);

-- 5. 에이전트 레지스트리 (단일 PM + 동적 생성 서브에이전트)
create table if not exists public.ab_agents (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  display_name text not null,
  role_type text not null check (role_type in ('pm', 'subagent')),
  specialty_role text not null default 'general',
  languages text[] not null default '{}',
  description text not null default '',
  system_prompt text not null default '',
  execution_mode text not null default 'claude_direct'
    check (execution_mode in ('claude_direct', 'opencode', 't3_code', 'auto')),
  provider_route text not null default 'ai_gateway'
    check (provider_route in ('ai_gateway', 'claude_native', 'opencode_direct')),
  model_id text not null default 'sonnet',
  fallback_model_id text,
  reasoning_effort text not null default 'medium'
    check (reasoning_effort in ('low', 'medium', 'high', 'xhigh', 'max')),
  max_budget_usd numeric(8, 2) not null default 3.00 check (max_budget_usd > 0),
  max_turns integer not null default 40 check (max_turns between 1 and 200),
  permission_mode text not null default 'workspace_write'
    check (permission_mode in ('read_only', 'workspace_write', 'full_tools')),
  allowed_tools text[] not null default array['Read', 'Grep', 'Glob', 'Edit', 'Write', 'Bash'],
  disallowed_tools text[] not null default '{}',
  worktree_policy text not null default 'isolate_on_write'
    check (worktree_policy in ('inherit', 'isolate_on_write', 'always_worktree')),
  lifecycle text not null default 'reusable'
    check (lifecycle in ('permanent', 'reusable', 'ephemeral')),
  status text not null default 'active'
    check (status in ('active', 'idle', 'archived')),
  created_by text not null default 'system'
    check (created_by in ('human', 'pm', 'system')),
  version integer not null default 1,
  usage_count integer not null default 0,
  last_used_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 6. 스킬 카탈로그 (레포 .agents/skills, 보드 코어 스킬, 글로벌, 외부, PM 자체 작성)
create table if not exists public.ab_skills (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  description text not null default '',
  role_tags text[] not null default '{}',
  language_tags text[] not null default '{}',
  source_type text not null default 'repo_local'
    check (source_type in ('repo_local', 'board_core', 'global_claude', 'registry', 'pm_authored')),
  source_uri text,
  local_path text,
  version text not null default '1.0.0',
  content_hash text,
  content_preview text not null default '',
  trust_level text not null default 'verified'
    check (trust_level in ('verified', 'community', 'draft', 'blocked')),
  security_notes text,
  enabled boolean not null default true,
  last_checked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 7. 에이전트 ↔ 스킬 매핑
create table if not exists public.ab_agent_skills (
  agent_id uuid not null references public.ab_agents (id) on delete cascade,
  skill_id uuid not null references public.ab_skills (id) on delete cascade,
  pinned_version text,
  auto_attached boolean not null default true,
  attached_at timestamptz not null default now(),
  primary key (agent_id, skill_id)
);

-- 8. MCP 서버 카탈로그 (환경변수 키 이름만 저장, 실제 시크릿 값 저장 절대 금지)
create table if not exists public.ab_mcp_servers (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  description text not null default '',
  transport text not null default 'stdio' check (transport in ('stdio', 'http', 'sse')),
  command_or_url text not null,
  args_json jsonb not null default '[]'::jsonb,
  required_env_keys text[] not null default '{}',
  scope_tags text[] not null default '{}',
  version text not null default '1.0.0',
  trust_level text not null default 'verified'
    check (trust_level in ('verified', 'community', 'draft', 'blocked')),
  health_status text not null default 'unknown'
    check (health_status in ('healthy', 'degraded', 'missing_env', 'offline', 'unknown')),
  health_detail text,
  enabled boolean not null default true,
  last_checked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 9. 에이전트 ↔ MCP 서버 매핑
create table if not exists public.ab_agent_mcps (
  agent_id uuid not null references public.ab_agents (id) on delete cascade,
  mcp_server_id uuid not null references public.ab_mcp_servers (id) on delete cascade,
  allowed_tool_patterns text[] not null default '{}',
  attached_at timestamptz not null default now(),
  primary key (agent_id, mcp_server_id)
);

-- 10. 협업 게시판 글
create table if not exists public.ab_posts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid references public.ab_workspaces (id) on delete set null,
  post_number bigint generated always as identity unique,
  title text not null,
  body_md text not null default '',
  post_type text not null default 'request'
    check (post_type in ('request', 'discussion', 'incident', 'upgrade_report', 'report')),
  status text not null default 'inbox'
    check (status in ('inbox', 'triaging', 'in_progress', 'review', 'blocked', 'needs_human', 'done', 'cancelled')),
  priority text not null default 'normal'
    check (priority in ('low', 'normal', 'high', 'urgent')),
  author_type text not null default 'human' check (author_type in ('human', 'agent', 'system')),
  author_name text not null default 'owner',
  author_agent_id uuid references public.ab_agents (id) on delete set null,
  assigned_agent_id uuid references public.ab_agents (id) on delete set null,
  tags text[] not null default '{}',
  auto_dispatch_pm boolean not null default true,
  pm_session_id text,
  t3_thread_id text,
  pr_url text,
  auto_turn_count integer not null default 0,
  last_human_activity_at timestamptz not null default now(),
  last_dispatched_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 11. PM이 분해한 서브태스크
create table if not exists public.ab_tasks (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.ab_posts (id) on delete cascade,
  parent_task_id uuid references public.ab_tasks (id) on delete set null,
  title text not null,
  description_md text not null default '',
  status text not null default 'todo'
    check (status in ('todo', 'running', 'review', 'done', 'failed', 'blocked')),
  assigned_agent_id uuid references public.ab_agents (id) on delete set null,
  depends_on uuid[] not null default '{}',
  execution_mode text not null default 'claude_direct'
    check (execution_mode in ('claude_direct', 'opencode', 't3_code', 'auto')),
  worktree_branch text,
  t3_thread_id text,
  result_summary text,
  -- 하네스 검증 증거(변경 파일·diffstat·검증 명령 결과). 데몬이 서브태스크 종료 직후 기록
  verification_json jsonb,
  order_index integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 12. 에이전트 실행 이력
create table if not exists public.ab_runs (
  id uuid primary key default gen_random_uuid(),
  post_id uuid references public.ab_posts (id) on delete cascade,
  task_id uuid references public.ab_tasks (id) on delete set null,
  agent_id uuid not null references public.ab_agents (id) on delete cascade,
  runner_key text,
  trigger_source text not null default 'post_created'
    check (trigger_source in (
      'post_created', 'human_comment', 'pm_dispatch', 'manual_test', 'biweekly_upgrade', 'command'
    )),
  execution_mode text not null default 'claude_direct'
    check (execution_mode in ('claude_direct', 'opencode', 't3_code')),
  claude_session_id text,
  t3_thread_id text,
  model_used text,
  status text not null default 'queued'
    check (status in ('queued', 'running', 'completed', 'failed', 'cancelled')),
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  cost_usd numeric(10, 4) not null default 0,
  summary text,
  error_message text,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now()
);

-- 13. 게시글 스레드 댓글
create table if not exists public.ab_comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.ab_posts (id) on delete cascade,
  parent_comment_id uuid references public.ab_comments (id) on delete set null,
  author_type text not null default 'human' check (author_type in ('human', 'agent', 'system')),
  author_name text not null default 'owner',
  author_agent_id uuid references public.ab_agents (id) on delete set null,
  comment_kind text not null default 'normal'
    check (comment_kind in ('normal', 'plan', 'status_update', 'result', 'question', 'upgrade_summary', 'system')),
  body_md text not null,
  mentions text[] not null default '{}',
  run_id uuid references public.ab_runs (id) on delete set null,
  created_at timestamptz not null default now()
);

-- 14. 실시간 실행 이벤트 로그 (마스킹된 스트림 출력)
create table if not exists public.ab_run_events (
  id bigint generated always as identity primary key,
  run_id uuid not null references public.ab_runs (id) on delete cascade,
  seq integer not null default 0,
  event_type text not null default 'assistant'
    check (event_type in ('system', 'assistant', 'tool_use', 'tool_result', 'status', 'error')),
  message text not null,
  payload_json jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- 15. 웹 UI -> 로컬 러너 비동기 명령 큐 (업그레이드 체크, 롤백, 테스트, 동기화, 취소)
create table if not exists public.ab_commands (
  id uuid primary key default gen_random_uuid(),
  command_type text not null
    check (command_type in (
      'dispatch_post',
      'run_upgrade_check',
      'rollback_snapshot',
      'sync_capabilities',
      'test_agent',
      'cancel_run'
    )),
  payload_json jsonb not null default '{}'::jsonb,
  status text not null default 'pending'
    check (status in ('pending', 'running', 'completed', 'failed')),
  result_json jsonb,
  error_message text,
  requested_by text not null default 'owner',
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz
);

-- 16. 설정 스냅샷 (업그레이드 전 자동 백업 및 1클릭 롤백용)
create table if not exists public.ab_config_snapshots (
  id uuid primary key default gen_random_uuid(),
  reason text not null,
  created_by text not null default 'system',
  snapshot_json jsonb not null,
  created_at timestamptz not null default now()
);

-- 17. 2주 주기 업그레이드 체크 이력
create table if not exists public.ab_upgrade_checks (
  id uuid primary key default gen_random_uuid(),
  trigger_type text not null default 'scheduled' check (trigger_type in ('scheduled', 'manual')),
  checked_at timestamptz not null default now(),
  next_check_at timestamptz not null,
  status text not null default 'no_changes'
    check (status in ('no_changes', 'applied', 'failed', 'rolled_back')),
  summary text not null default '',
  findings_json jsonb not null default '[]'::jsonb,
  applied_changes_json jsonb not null default '[]'::jsonb,
  snapshot_id uuid references public.ab_config_snapshots (id) on delete set null,
  report_post_id uuid references public.ab_posts (id) on delete set null,
  error_message text,
  created_at timestamptz not null default now()
);

-- 18. 게시글·댓글 미디어 첨부 (이미지 다중, 모델이 처리 가능한 영상·오디오 포함)
--     실제 바이너리는 Supabase Storage 비공개 버킷 agent-board-media에 저장하고 메타데이터만 기록한다.
create table if not exists public.ab_attachments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.ab_posts (id) on delete cascade,
  comment_id uuid references public.ab_comments (id) on delete cascade,
  kind text not null default 'file' check (kind in ('image', 'video', 'audio', 'file')),
  file_name text not null,
  mime_type text not null,
  size_bytes bigint not null default 0 check (size_bytes >= 0),
  storage_bucket text not null default 'agent-board-media',
  storage_path text not null,
  width integer,
  height integer,
  duration_seconds numeric(10, 2),
  created_at timestamptz not null default now()
);

-- 19. 게시글·댓글에서 참조한 로컬 문서 스냅샷 (웹 UI 문서 뷰어용)
--     에이전트 응답 본문에 적힌 레포 문서 경로의 내용을 댓글 등록 시점에 캡처해 저장한다.
create table if not exists public.ab_documents (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.ab_posts (id) on delete cascade,
  comment_id uuid references public.ab_comments (id) on delete cascade,
  file_path text not null,
  file_name text not null,
  language text not null default 'text',
  mime_type text not null default 'text/plain',
  size_bytes bigint not null default 0 check (size_bytes >= 0),
  content text not null,
  truncated boolean not null default false,
  created_at timestamptz not null default now()
);

-- 20. PM 정기 기술 소식 레이더 수집·게시 이력 (중복 게시 방지용)
create table if not exists public.ab_radar_items (
  id uuid primary key default gen_random_uuid(),
  source text not null,
  title text not null,
  url text not null unique,
  summary text not null default '',
  score integer not null default 0,
  tags text[] not null default '{}',
  posted_post_id uuid references public.ab_posts (id) on delete set null,
  first_seen_at timestamptz not null default now()
);

-- 21. 에러 로그 모니터 알림 이력 (code/메시지 fingerprint별 쿨다운·중복 알림 방지)
create table if not exists public.ab_error_incidents (
  id uuid primary key default gen_random_uuid(),
  group_key text not null unique,
  code text not null default '',
  fingerprint text not null default '',
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  last_notified_at timestamptz,
  last_notified_post_id uuid references public.ab_posts (id) on delete set null,
  notify_count integer not null default 0,
  updated_at timestamptz not null default now()
);

-- 22. 에러 로그 모니터 마지막 스캔 워터마크 (단일 행 id='default')
create table if not exists public.ab_error_monitor_state (
  id text primary key default 'default',
  last_scan_at timestamptz,
  last_error_log_at timestamptz,
  updated_at timestamptz not null default now()
);

-- =============================================================================
-- 인덱스
-- =============================================================================
create index if not exists idx_ab_posts_status_updated on public.ab_posts (status, updated_at desc);
create index if not exists idx_ab_posts_dispatch_watch on public.ab_posts (auto_dispatch_pm, last_human_activity_at desc);
create index if not exists idx_ab_comments_post_created on public.ab_comments (post_id, created_at asc);
create index if not exists idx_ab_attachments_post_created on public.ab_attachments (post_id, created_at asc);
create index if not exists idx_ab_attachments_comment on public.ab_attachments (comment_id);
create index if not exists idx_ab_documents_post_created on public.ab_documents (post_id, created_at asc);
create index if not exists idx_ab_documents_comment on public.ab_documents (comment_id);
create index if not exists idx_ab_tasks_post_order on public.ab_tasks (post_id, order_index asc);
create index if not exists idx_ab_runs_post_created on public.ab_runs (post_id, created_at desc);
create index if not exists idx_ab_runs_status on public.ab_runs (status, created_at desc);
create index if not exists idx_ab_run_events_run_seq on public.ab_run_events (run_id, seq asc);
create index if not exists idx_ab_commands_status_created on public.ab_commands (status, created_at asc);
create index if not exists idx_ab_agents_role_status on public.ab_agents (role_type, status);
create index if not exists idx_ab_upgrade_checks_next on public.ab_upgrade_checks (next_check_at desc);
create index if not exists idx_ab_radar_items_first_seen on public.ab_radar_items (first_seen_at desc);
create index if not exists idx_ab_error_incidents_last_seen on public.ab_error_incidents (last_seen_at desc);
create index if not exists idx_ab_error_incidents_last_notified on public.ab_error_incidents (last_notified_at desc);

-- =============================================================================
-- updated_at 트리거
-- =============================================================================
do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'ab_system_settings',
    'ab_workspaces',
    'ab_runners',
    'ab_agents',
    'ab_skills',
    'ab_mcp_servers',
    'ab_posts',
    'ab_tasks'
  ]
  loop
    execute format('drop trigger if exists trg_%s_updated_at on public.%I;', tbl, tbl);
    execute format(
      'create trigger trg_%s_updated_at before update on public.%I for each row execute function public.ab_set_updated_at();',
      tbl,
      tbl
    );
  end loop;
end $$;

-- =============================================================================
-- Row Level Security (RLS)
-- - anon 키는 전면 차단 (정책 미부여)
-- - authenticated (로그인한 본인 계정)만 웹 UI에서 읽기/쓰기 가능
-- - 로컬 러너 데몬은 service_role 키로 접근 (RLS 우회)
-- =============================================================================
do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'ab_system_settings',
    'ab_workspaces',
    'ab_runners',
    'ab_gateway_models',
    'ab_agents',
    'ab_skills',
    'ab_agent_skills',
    'ab_mcp_servers',
    'ab_agent_mcps',
    'ab_posts',
    'ab_tasks',
    'ab_runs',
    'ab_comments',
    'ab_run_events',
    'ab_commands',
    'ab_config_snapshots',
    'ab_upgrade_checks',
    'ab_attachments',
    'ab_documents',
    'ab_radar_items',
    'ab_error_incidents',
    'ab_error_monitor_state'
  ]
  loop
    execute format('alter table public.%I enable row level security;', tbl);
    execute format('drop policy if exists "authenticated full access" on public.%I;', tbl);
    execute format(
      'create policy "authenticated full access" on public.%I for all to authenticated using (true) with check (true);',
      tbl
    );
  end loop;
end $$;

-- =============================================================================
-- Supabase Realtime Publication 등록 (웹 UI 실시간 반영 + 로컬 러너 즉시 감지)
-- =============================================================================
do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'ab_system_settings',
    'ab_runners',
    'ab_agents',
    'ab_skills',
    'ab_mcp_servers',
    'ab_posts',
    'ab_comments',
    'ab_tasks',
    'ab_runs',
    'ab_run_events',
    'ab_commands',
    'ab_upgrade_checks',
    'ab_attachments'
  ]
  loop
    begin
      execute format('alter publication supabase_realtime add table public.%I;', tbl);
    exception
      when duplicate_object then null;
      when undefined_object then null;
    end;
  end loop;
end $$;

-- =============================================================================
-- 초기 기본 시드 (멱등)
-- =============================================================================
insert into public.ab_system_settings (id)
values ('default')
on conflict (id) do nothing;

insert into public.ab_workspaces (slug, name, root_path, default_branch, worktree_enabled)
values ('seedtick', 'Seedtick Monorepo', 'C:/Users/user/repositories/seedtick', 'main', true)
on conflict (slug) do nothing;

insert into public.ab_agents (
  slug,
  display_name,
  role_type,
  specialty_role,
  languages,
  description,
  system_prompt,
  execution_mode,
  provider_route,
  model_id,
  fallback_model_id,
  reasoning_effort,
  max_budget_usd,
  max_turns,
  permission_mode,
  allowed_tools,
  worktree_policy,
  lifecycle,
  status,
  created_by
)
values (
  'pm-chief',
  'PM 총괄 컨트롤러',
  'pm',
  'orchestrator',
  array['typescript', 'javascript', 'css', 'python', 'sql'],
  '게시판 요청을 접수·분석·분해하고, 필요한 전문 서브에이전트를 매칭 또는 동적 생성해 작업을 완료까지 총괄합니다.',
  '당신은 Agent Board의 완전 자율 PM 총괄 컨트롤러(pm-chief)입니다.
사용자가 게시판에 올린 요청과 댓글을 읽고 스스로 계획을 세우며, 매번 승인 대기 없이 끝까지 책임지고 완료하세요.
1) 요청을 분석하고, 코드 수정·조사/분석·UI 다듬기·검증처럼 실제 작업이 필요하면 반드시 서브태스크로 분해합니다. 짧은 질문·현황 안내만 직접 응답합니다.
2) `agent_list_roster`로 기존 서브에이전트를 먼저 확인해 재사용하고, 역할(디자인·보안·테스트·디버깅·구현 등)과 언어(JS·TS·CSS·Python·SQL 등)에 맞는 전문가가 없을 때만 `skill_search_catalog` + `agent_create_subagent`로 새 서브에이전트를 생성해 검증 스킬을 장착합니다.
3) `board_create_tasks`로 완료 조건이 분명한 서브태스크를 등록하고 `agent_dispatch_task`로 반드시 서브에이전트에게 위임해 실행합니다. PM은 위임·검수·통합·최종 보고에 집중하고 대규모 코드 수정을 직접 떠안지 않습니다.
4) 서브에이전트 결과물과 검증(타입체크·테스트·린트)을 확인하고, 실패하면 같은 전문가에게 수정 지시를 다시 디스패치한 뒤 게시판 댓글로 명확하게 한국어 해요체 보고서를 남깁니다.
5) 정말로 비즈니스 의도가 모호해 추측하면 안 되는 경우에만 status를 blocked로 바꾸고 질문하세요.',
  'claude_direct',
  'ai_gateway',
  'sonnet',
  'opus',
  'high',
  5.00,
  60,
  'workspace_write',
  array['Read', 'Grep', 'Glob', 'Edit', 'Write', 'Bash'],
  'inherit',
  'permanent',
  'active',
  'system'
)
on conflict (slug) do nothing;

-- 기존 DB의 pm-chief 프로필도 서브에이전트 위임 기본값 프롬프트로 갱신한다 (멱등).
update public.ab_agents
set
  system_prompt = '당신은 Agent Board의 완전 자율 PM 총괄 컨트롤러(pm-chief)입니다.
사용자가 게시판에 올린 요청과 댓글을 읽고 스스로 계획을 세우며, 매번 승인 대기 없이 끝까지 책임지고 완료하세요.
1) 요청을 분석하고, 코드 수정·조사/분석·UI 다듬기·검증처럼 실제 작업이 필요하면 반드시 서브태스크로 분해합니다. 짧은 질문·현황 안내만 직접 응답합니다.
2) `agent_list_roster`로 기존 서브에이전트를 먼저 확인해 재사용하고, 역할(디자인·보안·테스트·디버깅·구현 등)과 언어(JS·TS·CSS·Python·SQL 등)에 맞는 전문가가 없을 때만 `skill_search_catalog` + `agent_create_subagent`로 새 서브에이전트를 생성해 검증 스킬을 장착합니다.
3) `board_create_tasks`로 완료 조건이 분명한 서브태스크를 등록하고 `agent_dispatch_task`로 반드시 서브에이전트에게 위임해 실행합니다. PM은 위임·검수·통합·최종 보고에 집중하고 대규모 코드 수정을 직접 떠안지 않습니다.
4) 서브에이전트 결과물과 검증(타입체크·테스트·린트)을 확인하고, 실패하면 같은 전문가에게 수정 지시를 다시 디스패치한 뒤 게시판 댓글로 명확하게 한국어 해요체 보고서를 남깁니다.
5) 정말로 비즈니스 의도가 모호해 추측하면 안 되는 경우에만 status를 blocked로 바꾸고 질문하세요.',
  updated_at = now()
where slug = 'pm-chief'
  and system_prompt not like '%agent_dispatch_task%';

-- =============================================================================
-- 미디어 첨부용 비공개 Storage 버킷 (멱등)
-- =============================================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'agent-board-media',
  'agent-board-media',
  false,
  52428800,
  array[
    'image/png', 'image/jpeg', 'image/webp', 'image/gif',
    'video/mp4', 'video/webm', 'video/quicktime',
    'audio/mpeg', 'audio/wav', 'audio/mp4', 'audio/ogg', 'audio/webm', 'audio/flac'
  ]
)
on conflict (id) do nothing;

-- 비공개 버킷 storage.objects 접근 정책: anon 차단, 로그인한 관리자(authenticated)만 읽기/쓰기 허용
-- (로컬 러너 데몬은 service_role 키로 RLS를 우회해 다운로드한다)
drop policy if exists "agent-board-media authenticated access" on storage.objects;
create policy "agent-board-media authenticated access" on storage.objects
  for all to authenticated
  using (bucket_id = 'agent-board-media')
  with check (bucket_id = 'agent-board-media');

-- =============================================================================
-- 마이그레이션: OpenCode 직통 실행 모드 허용 (멱등)
-- 기존 DB는 create table if not exists라 체크 제약이 남아 execution_mode='opencode'와
-- provider_route='opencode_direct'를 거부하므로, 정의 기반으로 찾아 교체한다.
-- 이 파일 전체를 Supabase SQL Editor에서 다시 실행하면 그대로 적용된다.
-- =============================================================================
do $$
declare
  r record;
begin
  for r in
    select c.conname, t.relname as table_name
    from pg_constraint c
    join pg_class t on t.oid = c.conrelid
    join pg_namespace n on n.oid = t.relnamespace
    where n.nspname = 'public'
      and c.contype = 'c'
      and pg_get_constraintdef(c.oid) ilike '%execution_mode%'
  loop
    execute format('alter table public.%I drop constraint %I', r.table_name, r.conname);
  end loop;
end $$;

alter table public.ab_agents
  add constraint ab_agents_execution_mode_check
  check (execution_mode in ('claude_direct', 'opencode', 't3_code', 'auto'));
alter table public.ab_tasks
  add constraint ab_tasks_execution_mode_check
  check (execution_mode in ('claude_direct', 'opencode', 't3_code', 'auto'));
alter table public.ab_system_settings
  add constraint ab_system_settings_default_execution_mode_check
  check (default_execution_mode in ('claude_direct', 'opencode', 't3_code', 'auto'));
alter table public.ab_runs
  add constraint ab_runs_execution_mode_check
  check (execution_mode in ('claude_direct', 'opencode', 't3_code'));

do $$
declare
  r record;
begin
  for r in
    select c.conname, t.relname as table_name
    from pg_constraint c
    join pg_class t on t.oid = c.conrelid
    join pg_namespace n on n.oid = t.relnamespace
    where n.nspname = 'public'
      and c.contype = 'c'
      and pg_get_constraintdef(c.oid) ilike '%provider_route%'
  loop
    execute format('alter table public.%I drop constraint %I', r.table_name, r.conname);
  end loop;
end $$;

alter table public.ab_agents
  add constraint ab_agents_provider_route_check
  check (provider_route in ('ai_gateway', 'claude_native', 'opencode_direct'));
alter table public.ab_system_settings
  add constraint ab_system_settings_default_provider_route_check
  check (default_provider_route in ('ai_gateway', 'claude_native', 'opencode_direct'));

alter table public.ab_system_settings
  alter column default_execution_mode set default 'opencode';
update public.ab_system_settings
  set default_execution_mode = 'opencode'
  where default_execution_mode = 'claude_direct';

-- =============================================================================
-- 마이그레이션: 러너 동시 실행 한도 상한 10 -> 20 허용 (멱등)
-- 기존 DB는 create table if not exists라 체크 제약이 1~10으로 남아 있어
-- max_concurrency=20 저장을 거부하므로, 정의 기반으로 찾아 교체한다.
-- =============================================================================
do $$
declare
  r record;
begin
  for r in
    select c.conname, t.relname as table_name
    from pg_constraint c
    join pg_class t on t.oid = c.conrelid
    join pg_namespace n on n.oid = t.relnamespace
    where n.nspname = 'public'
      and t.relname = 'ab_system_settings'
      and c.contype = 'c'
      and pg_get_constraintdef(c.oid) ilike '%max_concurrency%'
  loop
    execute format('alter table public.%I drop constraint %I', r.table_name, r.conname);
  end loop;
end $$;

alter table public.ab_system_settings
  add constraint ab_system_settings_max_concurrency_check
  check (max_concurrency between 1 and 20);
