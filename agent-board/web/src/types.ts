// types.ts - 웹 UI 도메인 타입 (Supabase 스키마와 1:1 매핑)

export type ExecutionMode = 'claude_direct' | 'opencode' | 't3_code' | 'auto';
export type ProviderRoute = 'ai_gateway' | 'claude_native' | 'opencode_direct';
export type ReasoningEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';
export type PermissionMode = 'read_only' | 'workspace_write' | 'full_tools';
export type WorktreePolicy = 'inherit' | 'isolate_on_write' | 'always_worktree';
export type AgentLifecycle = 'permanent' | 'reusable' | 'ephemeral';
export type AgentStatus = 'active' | 'idle' | 'archived';
export type PostType = 'request' | 'discussion' | 'incident' | 'upgrade_report' | 'report';
export type PostStatus =
  | 'inbox'
  | 'triaging'
  | 'in_progress'
  | 'review'
  | 'blocked'
  | 'needs_human'
  | 'done'
  | 'cancelled';
export type Priority = 'low' | 'normal' | 'high' | 'urgent';
export type TaskStatus = 'todo' | 'running' | 'review' | 'done' | 'failed' | 'blocked';

export interface SystemSettings {
  id: 'default';
  full_auto_mode: boolean;
  paused: boolean;
  max_concurrency: number;
  max_auto_turns_per_post: number;
  daily_budget_usd: number | null;
  post_budget_usd: number | null;
  max_subtask_runs_per_post: number;
  upgrade_interval_days: number;
  auto_apply_upgrades: boolean;
  default_execution_mode: ExecutionMode;
  default_provider_route: ProviderRoute;
  ai_gateway_url: string;
  updated_at: string;
}

export interface RunnerRecord {
  id: string;
  runner_key: string;
  hostname: string;
  platform: string;
  claude_version: string | null;
  t3_connected: boolean;
  status: 'online' | 'paused' | 'offline';
  active_runs: number;
  max_concurrency: number;
  last_heartbeat_at: string;
}

export interface GatewayModel {
  model_id: string;
  provider: string;
  display_name: string;
  context_length: number | null;
  available: boolean;
  tier: 'reasoning' | 'coding' | 'standard' | 'fast';
  synced_at: string;
}

export interface AgentProfile {
  id: string;
  slug: string;
  display_name: string;
  role_type: 'pm' | 'subagent';
  specialty_role: string;
  languages: string[];
  description: string;
  system_prompt: string;
  execution_mode: ExecutionMode;
  provider_route: ProviderRoute;
  model_id: string;
  fallback_model_id: string | null;
  reasoning_effort: ReasoningEffort;
  max_budget_usd: number;
  max_turns: number;
  permission_mode: PermissionMode;
  allowed_tools: string[];
  disallowed_tools: string[];
  worktree_policy: WorktreePolicy;
  lifecycle: AgentLifecycle;
  status: AgentStatus;
  created_by: 'human' | 'pm' | 'system';
  version: number;
  usage_count: number;
  last_used_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface SkillRecord {
  id: string;
  slug: string;
  name: string;
  description: string;
  role_tags: string[];
  language_tags: string[];
  source_type: 'repo_local' | 'board_core' | 'global_claude' | 'registry' | 'pm_authored';
  local_path: string | null;
  version: string;
  content_preview: string;
  trust_level: 'verified' | 'community' | 'draft' | 'blocked';
  security_notes: string | null;
  enabled: boolean;
  updated_at: string;
}

export interface McpServerRecord {
  id: string;
  slug: string;
  name: string;
  description: string;
  transport: 'stdio' | 'http' | 'sse';
  command_or_url: string;
  args_json: string[];
  required_env_keys: string[];
  scope_tags: string[];
  version: string;
  trust_level: 'verified' | 'community' | 'draft' | 'blocked';
  health_status: 'healthy' | 'degraded' | 'missing_env' | 'offline' | 'unknown';
  health_detail: string | null;
  enabled: boolean;
  last_checked_at: string | null;
}

export interface BoardPost {
  id: string;
  post_number: number;
  title: string;
  body_md: string;
  post_type: PostType;
  status: PostStatus;
  priority: Priority;
  author_type: 'human' | 'agent' | 'system';
  author_name: string;
  assigned_agent_id: string | null;
  tags: string[];
  auto_dispatch_pm: boolean;
  pm_session_id: string | null;
  t3_thread_id: string | null;
  pr_url: string | null;
  auto_turn_count: number;
  last_human_activity_at: string;
  last_dispatched_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface BoardComment {
  id: string;
  post_id: string;
  author_type: 'human' | 'agent' | 'system';
  author_name: string;
  author_agent_id: string | null;
  comment_kind: string;
  body_md: string;
  mentions: string[];
  run_id: string | null;
  created_at: string;
}

export type AttachmentKind = 'image' | 'video' | 'audio' | 'file';

export interface BoardAttachment {
  id: string;
  post_id: string;
  comment_id: string | null;
  kind: AttachmentKind;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  storage_bucket: string;
  storage_path: string;
  width: number | null;
  height: number | null;
  duration_seconds: number | null;
  created_at: string;
  signed_url?: string | null;
}

export interface BoardDocument {
  id: string;
  post_id: string;
  comment_id: string | null;
  file_path: string;
  file_name: string;
  language: string;
  mime_type: string;
  size_bytes: number;
  content: string;
  truncated: boolean;
  created_at: string;
}

export interface TaskVerificationCommandResult {
  command: string;
  exitCode: number | null;
  passed: boolean;
  timedOut?: boolean;
  durationMs?: number;
  outputTail?: string;
}

export interface TaskVerificationEvidence {
  version?: number;
  collectedAt?: string;
  workspaceDir?: string;
  gitAvailable?: boolean;
  changedFiles?: string[];
  diffStat?: string;
  commands?: TaskVerificationCommandResult[];
  errors?: string[];
  outcome?: 'passed' | 'failed' | 'no_commands';
}

export interface BoardTask {
  id: string;
  post_id: string;
  title: string;
  description_md: string;
  status: TaskStatus;
  assigned_agent_id: string | null;
  execution_mode: ExecutionMode;
  worktree_branch: string | null;
  t3_thread_id: string | null;
  result_summary: string | null;
  verification_json?: TaskVerificationEvidence | null;
  order_index: number;
}

export interface AgentRun {
  id: string;
  post_id: string | null;
  task_id: string | null;
  agent_id: string;
  trigger_source: string;
  execution_mode: 'claude_direct' | 'opencode' | 't3_code';
  claude_session_id: string | null;
  t3_thread_id: string | null;
  model_used: string | null;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
  input_tokens: number;
  output_tokens: number;
  cost_usd: number;
  summary: string | null;
  error_message: string | null;
  started_at: string | null;
  finished_at: string | null;
  created_at: string;
}

export interface RunEvent {
  id: number;
  run_id: string;
  seq: number;
  event_type: 'system' | 'assistant' | 'tool_use' | 'tool_result' | 'status' | 'error';
  message: string;
  created_at: string;
}

export interface UpgradeCheckRecord {
  id: string;
  trigger_type: 'scheduled' | 'manual';
  checked_at: string;
  next_check_at: string;
  status: 'no_changes' | 'applied' | 'failed' | 'rolled_back';
  summary: string;
  findings_json: Array<{ category: string; target: string; summary: string }>;
  applied_changes_json: string[];
  snapshot_id: string | null;
  report_post_id: string | null;
  error_message: string | null;
}

export interface BoardStateSnapshot {
  settings: SystemSettings;
  runners: RunnerRecord[];
  gatewayModels: GatewayModel[];
  agents: AgentProfile[];
  agentSkillMap: Record<string, string[]>;
  agentMcpMap: Record<string, string[]>;
  skills: SkillRecord[];
  mcps: McpServerRecord[];
  posts: BoardPost[];
  upgradeChecks: UpgradeCheckRecord[];
}
