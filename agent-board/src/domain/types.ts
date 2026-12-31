// types.ts - Agent Board 전체 도메인 타입 및 저장소 인터페이스

export type ExecutionMode = 'claude_direct' | 'opencode' | 't3_code' | 'auto';
export type ConcreteExecutionMode = 'claude_direct' | 'opencode' | 't3_code';
export type ProviderRoute = 'ai_gateway' | 'claude_native' | 'opencode_direct';
export type ReasoningEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';
export type PermissionMode = 'read_only' | 'workspace_write' | 'full_tools';
export type WorktreePolicy = 'inherit' | 'isolate_on_write' | 'always_worktree';
export type AgentLifecycle = 'permanent' | 'reusable' | 'ephemeral';
export type AgentStatus = 'active' | 'idle' | 'archived';
export type AgentRoleType = 'pm' | 'subagent';
export type TrustLevel = 'verified' | 'community' | 'draft' | 'blocked';
export type SkillSourceType =
  | 'repo_local'
  | 'board_core'
  | 'global_claude'
  | 'registry'
  | 'pm_authored';
export type McpTransport = 'stdio' | 'http' | 'sse';
export type McpHealthStatus = 'healthy' | 'degraded' | 'missing_env' | 'offline' | 'unknown';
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
export type AuthorType = 'human' | 'agent' | 'system';
export type CommentKind =
  | 'normal'
  | 'plan'
  | 'status_update'
  | 'result'
  | 'question'
  | 'upgrade_summary'
  | 'system';
export type TaskStatus = 'todo' | 'running' | 'review' | 'done' | 'failed' | 'blocked';
export type RunStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
export type RunTriggerSource =
  | 'post_created'
  | 'human_comment'
  | 'pm_dispatch'
  | 'manual_test'
  | 'biweekly_upgrade'
  | 'command';
export type RunEventType = 'system' | 'assistant' | 'tool_use' | 'tool_result' | 'status' | 'error';
export type CommandType =
  | 'dispatch_post'
  | 'run_upgrade_check'
  | 'rollback_snapshot'
  | 'sync_capabilities'
  | 'test_agent'
  | 'cancel_run';
export type CommandStatus = 'pending' | 'running' | 'completed' | 'failed';
export type UpgradeStatus = 'no_changes' | 'applied' | 'failed' | 'rolled_back';
export type ModelTier = 'reasoning' | 'coding' | 'standard' | 'fast';

export interface SystemSettings {
  id: 'default';
  full_auto_mode: boolean;
  paused: boolean;
  max_concurrency: number;
  max_auto_turns_per_post: number;
  /** 당일 누적 비용 상한(USD). null/0이면 제한 없음 */
  daily_budget_usd: number | null;
  /** 게시글 1건 누적 비용 상한(USD). null/0이면 제한 없음 */
  post_budget_usd: number | null;
  /** 게시글 1건당 서브태스크 실행 횟수 상한. 0이면 제한 없음 */
  max_subtask_runs_per_post: number;
  upgrade_interval_days: number;
  auto_apply_upgrades: boolean;
  default_execution_mode: ExecutionMode;
  default_provider_route: ProviderRoute;
  ai_gateway_url: string;
  updated_at: string;
}

export interface Workspace {
  id: string;
  slug: string;
  name: string;
  root_path: string;
  default_branch: string;
  t3_project_id: string | null;
  worktree_enabled: boolean;
  created_at: string;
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
  metadata_json: Record<string, unknown>;
}

export interface GatewayModel {
  model_id: string;
  provider: string;
  display_name: string;
  context_length: number | null;
  available: boolean;
  tier: ModelTier;
  raw_json: Record<string, unknown>;
  synced_at: string;
}

export interface AgentProfile {
  id: string;
  slug: string;
  display_name: string;
  role_type: AgentRoleType;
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
  source_type: SkillSourceType;
  source_uri: string | null;
  local_path: string | null;
  version: string;
  content_hash: string | null;
  content_preview: string;
  trust_level: TrustLevel;
  security_notes: string | null;
  enabled: boolean;
  last_checked_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface McpServerRecord {
  id: string;
  slug: string;
  name: string;
  description: string;
  transport: McpTransport;
  command_or_url: string;
  args_json: string[];
  required_env_keys: string[];
  scope_tags: string[];
  version: string;
  trust_level: TrustLevel;
  health_status: McpHealthStatus;
  health_detail: string | null;
  enabled: boolean;
  last_checked_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface AgentWithCapabilities {
  agent: AgentProfile;
  skills: SkillRecord[];
  mcps: McpServerRecord[];
}

export interface BoardPost {
  id: string;
  workspace_id: string | null;
  post_number: number;
  title: string;
  body_md: string;
  post_type: PostType;
  status: PostStatus;
  priority: Priority;
  author_type: AuthorType;
  author_name: string;
  author_agent_id: string | null;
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
  parent_comment_id: string | null;
  author_type: AuthorType;
  author_name: string;
  author_agent_id: string | null;
  comment_kind: CommentKind;
  body_md: string;
  mentions: string[];
  run_id: string | null;
  created_at: string;
}

/** 서브태스크 검증 명령 1건의 실행 결과 */
export interface TaskVerificationCommandResult {
  command: string;
  exitCode: number | null;
  passed: boolean;
  timedOut: boolean;
  durationMs: number;
  /** 출력 마지막 구간(잘림) */
  outputTail: string;
}

/** 서브태스크 종료 직후 데몬이 수집한 검증 증거 (ab_tasks.verification_json) */
export interface TaskVerificationEvidence {
  version: 1;
  collectedAt: string;
  workspaceDir: string;
  /** 실제로 검증을 수행한 격리 워크트리 경로(루트 체크아웃 실행이면 null/미정) */
  worktreeDir?: string | null;
  /** 워크트리 격리가 요청됐지만 실제 경로를 확인하지 못해 거짓 PASS를 막은 경우 true */
  worktreeDirUnresolved?: boolean;
  /** 실행 중 서브에이전트가 워크트리를 main에 머지하고 정리해 루트에서 검증한 경우 true */
  worktreeRemovedAfterMerge?: boolean;
  /** 워크트리 머지 반영 후 워크스페이스 루트의 HEAD sha (worktreeRemovedAfterMerge일 때) */
  mergedHead?: string;
  /** 실행 시작 시점의 워크스페이스 루트 HEAD sha */
  baseHead?: string;
  /** git status/diff 증거 수집 가능 여부 */
  gitAvailable: boolean;
  changedFiles: string[];
  diffStat: string;
  commands: TaskVerificationCommandResult[];
  /** 증거 수집 과정에서 발생한 오류(수집 불가 사유 포함) */
  errors: string[];
  /** passed: 모든 검증 명령 통과, failed: 하나 이상 실패, no_commands: 검증 명령 미설정 */
  outcome: 'passed' | 'failed' | 'no_commands';
}

export interface BoardTask {
  id: string;
  post_id: string;
  parent_task_id: string | null;
  title: string;
  description_md: string;
  status: TaskStatus;
  assigned_agent_id: string | null;
  depends_on: string[];
  execution_mode: ExecutionMode;
  worktree_branch: string | null;
  t3_thread_id: string | null;
  result_summary: string | null;
  /** 데몬이 수집한 검증 증거(변경 파일·diffstat·검증 명령 결과). 스키마 미적용 시 null */
  verification_json: TaskVerificationEvidence | null;
  order_index: number;
  created_at: string;
  updated_at: string;
}

export interface AgentRun {
  id: string;
  post_id: string | null;
  task_id: string | null;
  agent_id: string;
  runner_key: string | null;
  trigger_source: RunTriggerSource;
  execution_mode: ConcreteExecutionMode;
  claude_session_id: string | null;
  t3_thread_id: string | null;
  model_used: string | null;
  status: RunStatus;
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
  event_type: RunEventType;
  message: string;
  payload_json: Record<string, unknown>;
  created_at: string;
}

export interface BoardCommand {
  id: string;
  command_type: CommandType;
  payload_json: Record<string, unknown>;
  status: CommandStatus;
  result_json: Record<string, unknown> | null;
  error_message: string | null;
  requested_by: string;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
}

export interface ConfigSnapshotPayload {
  systemSettings: SystemSettings;
  agents: Array<{
    agent: AgentProfile;
    skillSlugs: string[];
    mcpSlugs: string[];
  }>;
  skills: SkillRecord[];
  mcps: McpServerRecord[];
}

export interface ConfigSnapshot {
  id: string;
  reason: string;
  created_by: string;
  snapshot_json: ConfigSnapshotPayload;
  created_at: string;
}

export interface UpgradeFinding {
  category: 'skill_drift' | 'skill_new' | 'claude_cli' | 'mcp_health' | 'pm_retrospective';
  target: string;
  severity: 'info' | 'recommended' | 'important';
  summary: string;
  action: 'sync_skill' | 'attach_skill_to_pm' | 'update_pm_prompt' | 'report_only';
  detail?: Record<string, unknown>;
}

export interface UpgradeCheckRecord {
  id: string;
  trigger_type: 'scheduled' | 'manual';
  checked_at: string;
  next_check_at: string;
  status: UpgradeStatus;
  summary: string;
  findings_json: UpgradeFinding[];
  applied_changes_json: string[];
  snapshot_id: string | null;
  report_post_id: string | null;
  error_message: string | null;
  created_at: string;
}

/** PM 정기 기술 소식 레이더가 수집·게시한 항목 이력 (ab_radar_items). */
export interface RadarItemRecord {
  id: string;
  source: string;
  title: string;
  url: string;
  summary: string;
  score: number;
  tags: string[];
  posted_post_id: string | null;
  first_seen_at: string;
}

export interface UpsertRadarItemInput {
  source: string;
  title: string;
  url: string;
  summary: string;
  score: number;
  tags?: string[];
  posted_post_id?: string | null;
}

/** 에러 로그 모니터가 code(또는 메시지 fingerprint)별로 기록하는 알림 이력 (ab_error_incidents). */
export interface ErrorIncidentRecord {
  id: string;
  group_key: string;
  code: string;
  fingerprint: string;
  first_seen_at: string;
  last_seen_at: string;
  last_notified_at: string | null;
  last_notified_post_id: string | null;
  notify_count: number;
  updated_at: string;
}

export interface UpsertErrorIncidentInput {
  group_key: string;
  code: string;
  fingerprint: string;
  first_seen_at: string;
  last_seen_at: string;
  last_notified_at: string | null;
  last_notified_post_id: string | null;
  notify_count: number;
}

/** 에러 로그 모니터의 마지막 스캔 워터마크 (ab_error_monitor_state, id='default'). */
export interface ErrorMonitorStateRecord {
  id: string;
  last_scan_at: string | null;
  last_error_log_at: string | null;
  updated_at: string;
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
}

export interface CreateAttachmentInput {
  post_id: string;
  comment_id?: string | null;
  kind: AttachmentKind;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  storage_bucket?: string;
  storage_path: string;
  width?: number | null;
  height?: number | null;
  duration_seconds?: number | null;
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

export interface CreateDocumentInput {
  post_id: string;
  comment_id?: string | null;
  file_path: string;
  file_name: string;
  language?: string;
  mime_type?: string;
  size_bytes?: number;
  content: string;
  truncated?: boolean;
}

export interface PostDetailBundle {
  post: BoardPost;
  comments: BoardComment[];
  tasks: BoardTask[];
  runs: AgentRun[];
  attachments: BoardAttachment[];
}

export interface CreatePostInput {
  workspace_id?: string | null;
  title: string;
  body_md: string;
  post_type?: PostType;
  status?: PostStatus;
  priority?: Priority;
  author_type?: AuthorType;
  author_name?: string;
  author_agent_id?: string | null;
  assigned_agent_id?: string | null;
  tags?: string[];
  auto_dispatch_pm?: boolean;
}

export interface CreateCommentInput {
  post_id: string;
  parent_comment_id?: string | null;
  author_type: AuthorType;
  author_name: string;
  author_agent_id?: string | null;
  comment_kind?: CommentKind;
  body_md: string;
  mentions?: string[];
  run_id?: string | null;
}

export interface CreateTaskInput {
  post_id: string;
  parent_task_id?: string | null;
  title: string;
  description_md?: string;
  assigned_agent_id?: string | null;
  depends_on?: string[];
  execution_mode?: ExecutionMode;
  order_index?: number;
}

export interface UpsertAgentInput {
  slug: string;
  display_name: string;
  role_type: AgentRoleType;
  specialty_role: string;
  languages: string[];
  description: string;
  system_prompt: string;
  execution_mode: ExecutionMode;
  provider_route: ProviderRoute;
  model_id: string;
  fallback_model_id?: string | null;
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
}

export interface UpsertSkillInput {
  slug: string;
  name: string;
  description: string;
  role_tags: string[];
  language_tags: string[];
  source_type: SkillSourceType;
  source_uri?: string | null;
  local_path?: string | null;
  version: string;
  content_hash: string | null;
  content_preview: string;
  trust_level: TrustLevel;
  security_notes?: string | null;
  enabled: boolean;
  last_checked_at?: string | null;
}

export interface UpsertMcpServerInput {
  slug: string;
  name: string;
  description: string;
  transport: McpTransport;
  command_or_url: string;
  args_json: string[];
  required_env_keys: string[];
  scope_tags: string[];
  version: string;
  trust_level: TrustLevel;
  health_status: McpHealthStatus;
  health_detail?: string | null;
  enabled: boolean;
  last_checked_at?: string | null;
}

export interface IBoardStore {
  // System & workspace
  getSystemSettings(): Promise<SystemSettings>;
  updateSystemSettings(
    patch: Partial<Omit<SystemSettings, 'id' | 'updated_at'>>
  ): Promise<SystemSettings>;
  getDefaultWorkspace(): Promise<Workspace | null>;
  upsertWorkspace(input: {
    slug: string;
    name: string;
    root_path: string;
    default_branch?: string;
    t3_project_id?: string | null;
    worktree_enabled?: boolean;
  }): Promise<Workspace>;

  // Runners & Gateway models
  upsertRunnerHeartbeat(input: Omit<RunnerRecord, 'id'>): Promise<RunnerRecord>;
  replaceGatewayModels(models: Omit<GatewayModel, 'synced_at'>[]): Promise<void>;
  listGatewayModels(): Promise<GatewayModel[]>;

  // Posts, comments, tasks
  listPosts(filter?: { status?: PostStatus; postType?: PostType; limit?: number }): Promise<
    BoardPost[]
  >;
  listPendingDispatchPosts(): Promise<BoardPost[]>;
  getPostDetail(postId: string): Promise<PostDetailBundle | null>;
  listAttachments(postId: string): Promise<BoardAttachment[]>;
  addAttachment(input: CreateAttachmentInput): Promise<BoardAttachment>;
  /** 비공개 Storage 버킷에서 첨부 바이너리를 내려받는다 (지원 스토어만 구현). */
  downloadAttachmentBytes?(attachment: BoardAttachment): Promise<Uint8Array | null>;
  createPost(input: CreatePostInput): Promise<BoardPost>;
  updatePost(
    postId: string,
    patch: Partial<
      Pick<
        BoardPost,
        | 'status'
        | 'priority'
        | 'assigned_agent_id'
        | 'pm_session_id'
        | 't3_thread_id'
        | 'pr_url'
        | 'auto_turn_count'
        | 'last_dispatched_at'
        | 'last_human_activity_at'
        | 'auto_dispatch_pm'
        | 'tags'
      >
    >
  ): Promise<BoardPost>;
  /** 여러 러너가 동시에 같은 글을 중복 실행하지 않도록 원자적으로 디스패치 권한을 선점한다. */
  claimPostForDispatch(
    postId: string,
    expectedLastDispatchedAt: string | null,
    patch: {
      status: PostStatus;
      assigned_agent_id: string;
      last_dispatched_at: string;
      auto_turn_count: number;
    }
  ): Promise<BoardPost | null>;
  addComment(input: CreateCommentInput): Promise<BoardComment>;
  listDocuments(postId: string): Promise<BoardDocument[]>;
  addDocuments(inputs: CreateDocumentInput[]): Promise<BoardDocument[]>;
  createTasks(inputs: CreateTaskInput[]): Promise<BoardTask[]>;
  updateTask(
    taskId: string,
    patch: Partial<
      Pick<
        BoardTask,
        | 'status'
        | 'assigned_agent_id'
        | 'execution_mode'
        | 'worktree_branch'
        | 't3_thread_id'
        | 'result_summary'
        | 'verification_json'
      >
    >
  ): Promise<BoardTask>;
  getTask(taskId: string): Promise<BoardTask | null>;

  // Agents, skills, MCPs
  listAgents(filter?: { roleType?: AgentRoleType; includeArchived?: boolean }): Promise<
    AgentProfile[]
  >;
  getAgentById(agentId: string): Promise<AgentProfile | null>;
  getAgentBySlug(slug: string): Promise<AgentProfile | null>;
  getAgentWithCapabilities(agentId: string): Promise<AgentWithCapabilities | null>;
  upsertAgent(input: UpsertAgentInput): Promise<AgentProfile>;
  updateAgent(
    agentId: string,
    patch: Partial<UpsertAgentInput> & {
      usage_count?: number;
      last_used_at?: string | null;
      version?: number;
    }
  ): Promise<AgentProfile>;
  setAgentSkills(agentId: string, skillIds: string[], autoAttached?: boolean): Promise<void>;
  setAgentMcps(agentId: string, mcpIds: string[]): Promise<void>;

  listSkills(filter?: { enabledOnly?: boolean }): Promise<SkillRecord[]>;
  upsertSkill(input: UpsertSkillInput): Promise<SkillRecord>;
  listMcpServers(filter?: { enabledOnly?: boolean }): Promise<McpServerRecord[]>;
  upsertMcpServer(input: UpsertMcpServerInput): Promise<McpServerRecord>;

  // Runs & events
  createRun(input: {
    post_id?: string | null;
    task_id?: string | null;
    agent_id: string;
    runner_key?: string | null;
    trigger_source: RunTriggerSource;
    execution_mode: ConcreteExecutionMode;
    model_used?: string | null;
    status?: RunStatus;
  }): Promise<AgentRun>;
  updateRun(
    runId: string,
    patch: Partial<
      Pick<
        AgentRun,
        | 'runner_key'
        | 'status'
        | 'claude_session_id'
        | 't3_thread_id'
        | 'model_used'
        | 'input_tokens'
        | 'output_tokens'
        | 'cost_usd'
        | 'summary'
        | 'error_message'
        | 'started_at'
        | 'finished_at'
      >
    >
  ): Promise<AgentRun>;
  listRecentRuns(sinceIso: string, limit?: number): Promise<AgentRun[]>;
  /** 지정 시각 이후 갱신된 서브태스크 목록(2주 회고의 검증 실패 비율 산출용). 미지원 스토어는 생략 가능. */
  listRecentTasks?(sinceIso: string, limit?: number): Promise<BoardTask[]>;
  /** 지정 시각 이후 생성된 런들의 비용 합계(USD) */
  sumRunCostUsdSince(sinceIso: string): Promise<number>;
  /** 특정 게시글의 누적 실행 비용 합계(USD) */
  sumPostRunCostUsd(postId: string): Promise<number>;
  /** 특정 게시글의 서브태스크 실행 횟수(취소된 런 제외) */
  countSubtaskRunsForPost(postId: string): Promise<number>;
  listQueuedRuns(limit?: number): Promise<AgentRun[]>;
  /** 이전 비정상 종료로 남아 있는 running 상태 런을 정리하고 대상 목록을 반환한다. */
  cancelStaleRunningRuns(
    runnerKey: string,
    reason: string
  ): Promise<Array<{ id: string; post_id: string | null }>>;
  appendRunEvent(input: {
    run_id: string;
    seq: number;
    event_type: RunEventType;
    message: string;
    payload_json?: Record<string, unknown>;
  }): Promise<void>;

  // Commands
  listPendingCommands(limit?: number): Promise<BoardCommand[]>;
  updateCommand(
    commandId: string,
    patch: Partial<
      Pick<BoardCommand, 'status' | 'result_json' | 'error_message' | 'started_at' | 'finished_at'>
    >
  ): Promise<BoardCommand>;

  // Snapshots & upgrades
  createConfigSnapshot(
    reason: string,
    createdBy: string,
    payload: ConfigSnapshotPayload
  ): Promise<ConfigSnapshot>;
  getConfigSnapshot(snapshotId: string): Promise<ConfigSnapshot | null>;
  getLatestUpgradeCheck(): Promise<UpgradeCheckRecord | null>;
  createUpgradeCheck(
    input: Omit<UpgradeCheckRecord, 'id' | 'created_at'>
  ): Promise<UpgradeCheckRecord>;
  updateUpgradeCheck(
    checkId: string,
    patch: Partial<
      Pick<UpgradeCheckRecord, 'status' | 'summary' | 'report_post_id' | 'error_message'>
    >
  ): Promise<UpgradeCheckRecord>;

  // PM 기술 소식 레이더 이력 (선택 구현: ab_radar_items 테이블 미적용 환경은 생략/빈 목록 폴백)
  listRadarItems?(limit?: number): Promise<RadarItemRecord[]>;
  upsertRadarItems?(items: UpsertRadarItemInput[]): Promise<void>;

  // 에러 로그 모니터 알림 이력·워터마크 (선택 구현: 테이블 미적용 환경은 게시글·메모리 폴백)
  listErrorIncidentRecords?(limit?: number): Promise<ErrorIncidentRecord[]>;
  upsertErrorIncidentRecords?(records: UpsertErrorIncidentInput[]): Promise<void>;
  getErrorMonitorState?(): Promise<ErrorMonitorStateRecord | null>;
  saveErrorMonitorState?(input: {
    last_scan_at: string;
    last_error_log_at?: string | null;
  }): Promise<void>;
}
