// InMemoryBoardStore.ts - 테스트 전용 IBoardStore 인메모리 구현

import { randomUUID } from 'node:crypto';
import type {
  AgentProfile,
  AgentRoleType,
  AgentRun,
  AgentWithCapabilities,
  BoardAttachment,
  BoardCommand,
  BoardComment,
  BoardDocument,
  BoardPost,
  BoardTask,
  ConcreteExecutionMode,
  ConfigSnapshot,
  ConfigSnapshotPayload,
  CreateAttachmentInput,
  CreateCommentInput,
  CreateDocumentInput,
  CreatePostInput,
  CreateTaskInput,
  ErrorIncidentRecord,
  ErrorMonitorStateRecord,
  GatewayModel,
  IBoardStore,
  McpServerRecord,
  PostDetailBundle,
  PostStatus,
  PostType,
  RadarItemRecord,
  RunEvent,
  RunEventType,
  RunStatus,
  RunTriggerSource,
  RunnerRecord,
  SkillRecord,
  SystemSettings,
  UpgradeCheckRecord,
  UpsertAgentInput,
  UpsertErrorIncidentInput,
  UpsertMcpServerInput,
  UpsertRadarItemInput,
  UpsertSkillInput,
  Workspace,
} from '../src/domain/types.ts';

export class InMemoryBoardStore implements IBoardStore {
  settings: SystemSettings = {
    id: 'default',
    full_auto_mode: true,
    paused: false,
    max_concurrency: 3,
    max_auto_turns_per_post: 8,
    daily_budget_usd: null,
    post_budget_usd: null,
    max_subtask_runs_per_post: 0,
    upgrade_interval_days: 14,
    auto_apply_upgrades: true,
    default_execution_mode: 'claude_direct',
    default_provider_route: 'ai_gateway',
    ai_gateway_url: 'http://127.0.0.1:8787',
    updated_at: new Date().toISOString(),
  };

  workspaces = new Map<string, Workspace>();
  runners = new Map<string, RunnerRecord>();
  gatewayModels = new Map<string, GatewayModel>();
  agents = new Map<string, AgentProfile>();
  skills = new Map<string, SkillRecord>();
  mcps = new Map<string, McpServerRecord>();
  agentSkills = new Map<string, string[]>();
  agentMcps = new Map<string, string[]>();
  posts = new Map<string, BoardPost>();
  comments: BoardComment[] = [];
  tasks = new Map<string, BoardTask>();
  runs = new Map<string, AgentRun>();
  runEvents: RunEvent[] = [];
  commands = new Map<string, BoardCommand>();
  snapshots = new Map<string, ConfigSnapshot>();
  upgradeChecks: UpgradeCheckRecord[] = [];
  radarItems: RadarItemRecord[] = [];
  errorIncidentRecords: ErrorIncidentRecord[] = [];
  errorMonitorState: ErrorMonitorStateRecord | null = null;
  attachments: BoardAttachment[] = [];
  attachmentBytes = new Map<string, Uint8Array>();
  documents: BoardDocument[] = [];
  private postCounter = 0;
  private eventCounter = 0;

  async getSystemSettings(): Promise<SystemSettings> {
    return { ...this.settings };
  }

  async updateSystemSettings(
    patch: Partial<Omit<SystemSettings, 'id' | 'updated_at'>>
  ): Promise<SystemSettings> {
    this.settings = { ...this.settings, ...patch, updated_at: new Date().toISOString() };
    return { ...this.settings };
  }

  async getDefaultWorkspace(): Promise<Workspace | null> {
    return [...this.workspaces.values()][0] ?? null;
  }

  async upsertWorkspace(input: {
    slug: string;
    name: string;
    root_path: string;
    default_branch?: string;
    t3_project_id?: string | null;
    worktree_enabled?: boolean;
  }): Promise<Workspace> {
    const existing = [...this.workspaces.values()].find((w) => w.slug === input.slug);
    const now = new Date().toISOString();
    const record: Workspace = {
      id: existing?.id ?? randomUUID(),
      slug: input.slug,
      name: input.name,
      root_path: input.root_path,
      default_branch: input.default_branch ?? 'main',
      t3_project_id: input.t3_project_id ?? null,
      worktree_enabled: input.worktree_enabled ?? true,
      created_at: existing?.created_at ?? now,
      updated_at: now,
    };
    this.workspaces.set(record.id, record);
    return record;
  }

  async upsertRunnerHeartbeat(input: Omit<RunnerRecord, 'id'>): Promise<RunnerRecord> {
    const existing = [...this.runners.values()].find((r) => r.runner_key === input.runner_key);
    const record: RunnerRecord = { id: existing?.id ?? randomUUID(), ...input };
    this.runners.set(record.id, record);
    return record;
  }

  async replaceGatewayModels(models: Omit<GatewayModel, 'synced_at'>[]): Promise<void> {
    const now = new Date().toISOString();
    for (const m of models) {
      this.gatewayModels.set(m.model_id, { ...m, synced_at: now });
    }
  }

  async listGatewayModels(): Promise<GatewayModel[]> {
    return [...this.gatewayModels.values()];
  }

  async listPosts(filter?: {
    status?: PostStatus;
    postType?: PostType;
    limit?: number;
  }): Promise<BoardPost[]> {
    return [...this.posts.values()]
      .filter(
        (p) =>
          (!filter?.status || p.status === filter.status) &&
          (!filter?.postType || p.post_type === filter.postType)
      )
      .slice(0, filter?.limit ?? 50);
  }

  async listPendingDispatchPosts(): Promise<BoardPost[]> {
    return [...this.posts.values()].filter((post) => {
      if (!post.auto_dispatch_pm || post.status === 'cancelled') return false;
      if (post.author_type !== 'human' && !post.last_dispatched_at) return false;
      if (!post.last_dispatched_at) return true;
      return (
        new Date(post.last_human_activity_at).getTime() >
        new Date(post.last_dispatched_at).getTime()
      );
    });
  }

  async getPostDetail(postId: string): Promise<PostDetailBundle | null> {
    const post = this.posts.get(postId);
    if (!post) return null;
    return {
      post,
      comments: this.comments.filter((c) => c.post_id === postId),
      tasks: [...this.tasks.values()].filter((t) => t.post_id === postId),
      runs: [...this.runs.values()].filter((r) => r.post_id === postId),
      attachments: this.attachments.filter((a) => a.post_id === postId),
    };
  }

  async listAttachments(postId: string): Promise<BoardAttachment[]> {
    return this.attachments.filter((a) => a.post_id === postId);
  }

  async addAttachment(input: CreateAttachmentInput): Promise<BoardAttachment> {
    const attachment: BoardAttachment = {
      id: randomUUID(),
      post_id: input.post_id,
      comment_id: input.comment_id ?? null,
      kind: input.kind,
      file_name: input.file_name,
      mime_type: input.mime_type,
      size_bytes: input.size_bytes,
      storage_bucket: input.storage_bucket ?? 'agent-board-media',
      storage_path: input.storage_path,
      width: input.width ?? null,
      height: input.height ?? null,
      duration_seconds: input.duration_seconds ?? null,
      created_at: new Date().toISOString(),
    };
    this.attachments.push(attachment);
    return attachment;
  }

  async downloadAttachmentBytes(attachment: BoardAttachment): Promise<Uint8Array | null> {
    return this.attachmentBytes.get(attachment.id) ?? null;
  }

  async createPost(input: CreatePostInput): Promise<BoardPost> {
    this.postCounter += 1;
    const now = new Date().toISOString();
    const authorType = input.author_type ?? 'human';
    const post: BoardPost = {
      id: randomUUID(),
      workspace_id: input.workspace_id ?? null,
      post_number: this.postCounter,
      title: input.title,
      body_md: input.body_md,
      post_type: input.post_type ?? 'request',
      status: input.status ?? 'inbox',
      priority: input.priority ?? 'normal',
      author_type: authorType,
      author_name: input.author_name ?? 'owner',
      author_agent_id: input.author_agent_id ?? null,
      assigned_agent_id: input.assigned_agent_id ?? null,
      tags: input.tags ?? [],
      auto_dispatch_pm: input.auto_dispatch_pm ?? authorType === 'human',
      pm_session_id: null,
      t3_thread_id: null,
      pr_url: null,
      auto_turn_count: 0,
      last_human_activity_at: now,
      last_dispatched_at: authorType === 'human' ? null : now,
      created_at: now,
      updated_at: now,
    };
    this.posts.set(post.id, post);
    return post;
  }

  async updatePost(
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
  ): Promise<BoardPost> {
    const existing = this.posts.get(postId);
    if (!existing) throw new Error(`post not found: ${postId}`);
    const updated: BoardPost = { ...existing, ...patch, updated_at: new Date().toISOString() };
    this.posts.set(postId, updated);
    return updated;
  }

  async claimPostForDispatch(
    postId: string,
    expectedLastDispatchedAt: string | null,
    patch: {
      status: PostStatus;
      assigned_agent_id: string;
      last_dispatched_at: string;
      auto_turn_count: number;
    }
  ): Promise<BoardPost | null> {
    const hasRunning = [...this.runs.values()].some(
      (r) => r.post_id === postId && r.status === 'running'
    );
    if (hasRunning) return null;
    const existing = this.posts.get(postId);
    if (!existing) return null;
    if (existing.last_dispatched_at !== expectedLastDispatchedAt) return null;
    return this.updatePost(postId, patch);
  }

  async addComment(input: CreateCommentInput): Promise<BoardComment> {
    const now = new Date().toISOString();
    const comment: BoardComment = {
      id: randomUUID(),
      post_id: input.post_id,
      parent_comment_id: input.parent_comment_id ?? null,
      author_type: input.author_type,
      author_name: input.author_name,
      author_agent_id: input.author_agent_id ?? null,
      comment_kind: input.comment_kind ?? 'normal',
      body_md: input.body_md,
      mentions: input.mentions ?? [],
      run_id: input.run_id ?? null,
      created_at: now,
    };
    this.comments.push(comment);
    if (input.author_type === 'human') {
      await this.updatePost(input.post_id, { last_human_activity_at: now });
    }
    return comment;
  }

  async listDocuments(postId: string): Promise<BoardDocument[]> {
    return this.documents
      .filter((d) => d.post_id === postId)
      .sort((a, b) => a.created_at.localeCompare(b.created_at));
  }

  async addDocuments(inputs: CreateDocumentInput[]): Promise<BoardDocument[]> {
    const now = new Date().toISOString();
    const created = inputs.map((input) => ({
      id: randomUUID(),
      post_id: input.post_id,
      comment_id: input.comment_id ?? null,
      file_path: input.file_path,
      file_name: input.file_name,
      language: input.language ?? 'text',
      mime_type: input.mime_type ?? 'text/plain',
      size_bytes: input.size_bytes ?? Buffer.byteLength(input.content, 'utf8'),
      content: input.content,
      truncated: input.truncated ?? false,
      created_at: now,
    }));
    this.documents.push(...created);
    return created;
  }

  async createTasks(inputs: CreateTaskInput[]): Promise<BoardTask[]> {
    const now = new Date().toISOString();
    const created: BoardTask[] = [];
    for (const [idx, item] of inputs.entries()) {
      const task: BoardTask = {
        id: randomUUID(),
        post_id: item.post_id,
        parent_task_id: item.parent_task_id ?? null,
        title: item.title,
        description_md: item.description_md ?? '',
        status: 'todo',
        assigned_agent_id: item.assigned_agent_id ?? null,
        depends_on: item.depends_on ?? [],
        execution_mode: item.execution_mode ?? 'claude_direct',
        worktree_branch: null,
        t3_thread_id: null,
        result_summary: null,
        verification_json: null,
        order_index: item.order_index ?? idx,
        created_at: now,
        updated_at: now,
      };
      this.tasks.set(task.id, task);
      created.push(task);
    }
    return created;
  }

  async updateTask(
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
  ): Promise<BoardTask> {
    const existing = this.tasks.get(taskId);
    if (!existing) throw new Error(`task not found: ${taskId}`);
    const updated: BoardTask = { ...existing, ...patch, updated_at: new Date().toISOString() };
    this.tasks.set(taskId, updated);
    return updated;
  }

  async getTask(taskId: string): Promise<BoardTask | null> {
    return this.tasks.get(taskId) ?? null;
  }

  async listAgents(filter?: {
    roleType?: AgentRoleType;
    includeArchived?: boolean;
  }): Promise<AgentProfile[]> {
    return [...this.agents.values()].filter((a) => {
      if (filter?.roleType && a.role_type !== filter.roleType) return false;
      if (!filter?.includeArchived && a.status === 'archived') return false;
      return true;
    });
  }

  async getAgentById(agentId: string): Promise<AgentProfile | null> {
    return this.agents.get(agentId) ?? null;
  }

  async getAgentBySlug(slug: string): Promise<AgentProfile | null> {
    return [...this.agents.values()].find((a) => a.slug === slug) ?? null;
  }

  async getAgentWithCapabilities(agentId: string): Promise<AgentWithCapabilities | null> {
    const agent = this.agents.get(agentId);
    if (!agent) return null;
    const skillIds = this.agentSkills.get(agentId) ?? [];
    const mcpIds = this.agentMcps.get(agentId) ?? [];
    return {
      agent,
      skills: skillIds
        .map((id) => this.skills.get(id))
        .filter((s): s is SkillRecord => Boolean(s?.enabled)),
      mcps: mcpIds
        .map((id) => this.mcps.get(id))
        .filter((m): m is McpServerRecord => Boolean(m?.enabled)),
    };
  }

  async upsertAgent(input: UpsertAgentInput): Promise<AgentProfile> {
    const existing = await this.getAgentBySlug(input.slug);
    const now = new Date().toISOString();
    const record: AgentProfile = {
      id: existing?.id ?? randomUUID(),
      ...input,
      fallback_model_id: input.fallback_model_id ?? null,
      version: existing?.version ?? 1,
      usage_count: existing?.usage_count ?? 0,
      last_used_at: existing?.last_used_at ?? null,
      created_at: existing?.created_at ?? now,
      updated_at: now,
    };
    this.agents.set(record.id, record);
    return record;
  }

  async updateAgent(
    agentId: string,
    patch: Partial<UpsertAgentInput> & {
      usage_count?: number;
      last_used_at?: string | null;
      version?: number;
    }
  ): Promise<AgentProfile> {
    const existing = this.agents.get(agentId);
    if (!existing) throw new Error(`agent not found: ${agentId}`);
    const updated: AgentProfile = { ...existing, ...patch, updated_at: new Date().toISOString() };
    this.agents.set(agentId, updated);
    return updated;
  }

  async setAgentSkills(agentId: string, skillIds: string[]): Promise<void> {
    this.agentSkills.set(agentId, [...new Set(skillIds)]);
  }

  async setAgentMcps(agentId: string, mcpIds: string[]): Promise<void> {
    this.agentMcps.set(agentId, [...new Set(mcpIds)]);
  }

  async listSkills(filter?: { enabledOnly?: boolean }): Promise<SkillRecord[]> {
    return [...this.skills.values()].filter((s) => !filter?.enabledOnly || s.enabled);
  }

  async upsertSkill(input: UpsertSkillInput): Promise<SkillRecord> {
    const existing = [...this.skills.values()].find((s) => s.slug === input.slug);
    const now = new Date().toISOString();
    const record: SkillRecord = {
      id: existing?.id ?? randomUUID(),
      ...input,
      source_uri: input.source_uri ?? null,
      local_path: input.local_path ?? null,
      security_notes: input.security_notes ?? null,
      last_checked_at: input.last_checked_at ?? null,
      created_at: existing?.created_at ?? now,
      updated_at: now,
    };
    this.skills.set(record.id, record);
    return record;
  }

  async listMcpServers(filter?: { enabledOnly?: boolean }): Promise<McpServerRecord[]> {
    return [...this.mcps.values()].filter((m) => !filter?.enabledOnly || m.enabled);
  }

  async upsertMcpServer(input: UpsertMcpServerInput): Promise<McpServerRecord> {
    const existing = [...this.mcps.values()].find((m) => m.slug === input.slug);
    const now = new Date().toISOString();
    const record: McpServerRecord = {
      id: existing?.id ?? randomUUID(),
      ...input,
      health_detail: input.health_detail ?? null,
      last_checked_at: input.last_checked_at ?? null,
      created_at: existing?.created_at ?? now,
      updated_at: now,
    };
    this.mcps.set(record.id, record);
    return record;
  }

  async createRun(input: {
    post_id?: string | null;
    task_id?: string | null;
    agent_id: string;
    runner_key?: string | null;
    trigger_source: RunTriggerSource;
    execution_mode: ConcreteExecutionMode;
    model_used?: string | null;
    status?: RunStatus;
  }): Promise<AgentRun> {
    const now = new Date().toISOString();
    const run: AgentRun = {
      id: randomUUID(),
      post_id: input.post_id ?? null,
      task_id: input.task_id ?? null,
      agent_id: input.agent_id,
      runner_key: input.runner_key ?? null,
      trigger_source: input.trigger_source,
      execution_mode: input.execution_mode,
      claude_session_id: null,
      t3_thread_id: null,
      model_used: input.model_used ?? null,
      status: input.status ?? 'queued',
      input_tokens: 0,
      output_tokens: 0,
      cost_usd: 0,
      summary: null,
      error_message: null,
      started_at: input.status === 'running' ? now : null,
      finished_at: null,
      created_at: now,
    };
    this.runs.set(run.id, run);
    return run;
  }

  async updateRun(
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
  ): Promise<AgentRun> {
    const existing = this.runs.get(runId);
    if (!existing) throw new Error(`run not found: ${runId}`);
    const updated: AgentRun = { ...existing, ...patch };
    this.runs.set(runId, updated);
    return updated;
  }

  async listRecentRuns(sinceIso: string, limit = 200): Promise<AgentRun[]> {
    const since = new Date(sinceIso).getTime();
    return [...this.runs.values()]
      .filter((r) => new Date(r.created_at).getTime() >= since)
      .slice(0, limit);
  }

  async listRecentTasks(sinceIso: string, limit = 200): Promise<BoardTask[]> {
    const since = new Date(sinceIso).getTime();
    return [...this.tasks.values()]
      .filter((t) => new Date(t.updated_at).getTime() >= since)
      .slice(0, limit);
  }

  async sumRunCostUsdSince(sinceIso: string): Promise<number> {
    const since = new Date(sinceIso).getTime();
    let total = 0;
    for (const run of this.runs.values()) {
      if (new Date(run.created_at).getTime() >= since) {
        total += Number.isFinite(run.cost_usd) ? run.cost_usd : 0;
      }
    }
    return total;
  }

  async sumPostRunCostUsd(postId: string): Promise<number> {
    let total = 0;
    for (const run of this.runs.values()) {
      if (run.post_id === postId) {
        total += Number.isFinite(run.cost_usd) ? run.cost_usd : 0;
      }
    }
    return total;
  }

  async countSubtaskRunsForPost(postId: string): Promise<number> {
    let count = 0;
    for (const run of this.runs.values()) {
      if (run.post_id === postId && run.task_id && run.status !== 'cancelled') count += 1;
    }
    return count;
  }

  async listQueuedRuns(limit = 10): Promise<AgentRun[]> {
    return [...this.runs.values()].filter((r) => r.status === 'queued').slice(0, limit);
  }

  async cancelStaleRunningRuns(
    runnerKey: string,
    reason: string
  ): Promise<Array<{ id: string; post_id: string | null }>> {
    const cancelled: Array<{ id: string; post_id: string | null }> = [];
    const now = new Date().toISOString();
    for (const run of this.runs.values()) {
      if (run.runner_key === runnerKey && run.status === 'running') {
        this.runs.set(run.id, {
          ...run,
          status: 'cancelled',
          error_message: reason,
          finished_at: now,
        });
        cancelled.push({ id: run.id, post_id: run.post_id });
      }
    }
    return cancelled;
  }

  async appendRunEvent(input: {
    run_id: string;
    seq: number;
    event_type: RunEventType;
    message: string;
    payload_json?: Record<string, unknown>;
  }): Promise<void> {
    this.eventCounter += 1;
    this.runEvents.push({
      id: this.eventCounter,
      run_id: input.run_id,
      seq: input.seq,
      event_type: input.event_type,
      message: input.message,
      payload_json: input.payload_json ?? {},
      created_at: new Date().toISOString(),
    });
  }

  async listPendingCommands(limit = 20): Promise<BoardCommand[]> {
    return [...this.commands.values()].filter((c) => c.status === 'pending').slice(0, limit);
  }

  async createCommandForTest(
    commandType: BoardCommand['command_type'],
    payload: Record<string, unknown> = {}
  ): Promise<BoardCommand> {
    const cmd: BoardCommand = {
      id: randomUUID(),
      command_type: commandType,
      payload_json: payload,
      status: 'pending',
      result_json: null,
      error_message: null,
      requested_by: 'owner',
      created_at: new Date().toISOString(),
      started_at: null,
      finished_at: null,
    };
    this.commands.set(cmd.id, cmd);
    return cmd;
  }

  async updateCommand(
    commandId: string,
    patch: Partial<
      Pick<BoardCommand, 'status' | 'result_json' | 'error_message' | 'started_at' | 'finished_at'>
    >
  ): Promise<BoardCommand> {
    const existing = this.commands.get(commandId);
    if (!existing) throw new Error(`command not found: ${commandId}`);
    const updated: BoardCommand = { ...existing, ...patch };
    this.commands.set(commandId, updated);
    return updated;
  }

  async createConfigSnapshot(
    reason: string,
    createdBy: string,
    payload: ConfigSnapshotPayload
  ): Promise<ConfigSnapshot> {
    const snap: ConfigSnapshot = {
      id: randomUUID(),
      reason,
      created_by: createdBy,
      snapshot_json: structuredClone(payload),
      created_at: new Date().toISOString(),
    };
    this.snapshots.set(snap.id, snap);
    return snap;
  }

  async getConfigSnapshot(snapshotId: string): Promise<ConfigSnapshot | null> {
    return this.snapshots.get(snapshotId) ?? null;
  }

  async getLatestUpgradeCheck(): Promise<UpgradeCheckRecord | null> {
    return this.upgradeChecks[this.upgradeChecks.length - 1] ?? null;
  }

  async createUpgradeCheck(
    input: Omit<UpgradeCheckRecord, 'id' | 'created_at'>
  ): Promise<UpgradeCheckRecord> {
    const record: UpgradeCheckRecord = {
      id: randomUUID(),
      ...input,
      created_at: new Date().toISOString(),
    };
    this.upgradeChecks.push(record);
    return record;
  }

  async updateUpgradeCheck(
    checkId: string,
    patch: Partial<
      Pick<UpgradeCheckRecord, 'status' | 'summary' | 'report_post_id' | 'error_message'>
    >
  ): Promise<UpgradeCheckRecord> {
    const idx = this.upgradeChecks.findIndex((c) => c.id === checkId);
    if (idx === -1) throw new Error(`upgrade check not found: ${checkId}`);
    const existing = this.upgradeChecks[idx];
    if (!existing) throw new Error(`upgrade check not found: ${checkId}`);
    const updated: UpgradeCheckRecord = { ...existing, ...patch };
    this.upgradeChecks[idx] = updated;
    return updated;
  }

  async listRadarItems(limit = 500): Promise<RadarItemRecord[]> {
    return [...this.radarItems]
      .sort((a, b) => b.first_seen_at.localeCompare(a.first_seen_at))
      .slice(0, limit);
  }

  async upsertRadarItems(items: UpsertRadarItemInput[]): Promise<void> {
    const now = new Date().toISOString();
    for (const item of items) {
      const existing = this.radarItems.find((r) => r.url === item.url);
      if (existing) continue;
      this.radarItems.push({
        id: randomUUID(),
        source: item.source,
        title: item.title,
        url: item.url,
        summary: item.summary,
        score: item.score,
        tags: item.tags ?? [],
        posted_post_id: item.posted_post_id ?? null,
        first_seen_at: now,
      });
    }
  }

  async listErrorIncidentRecords(limit = 500): Promise<ErrorIncidentRecord[]> {
    return [...this.errorIncidentRecords]
      .sort((a, b) => b.last_seen_at.localeCompare(a.last_seen_at))
      .slice(0, limit);
  }

  async upsertErrorIncidentRecords(records: UpsertErrorIncidentInput[]): Promise<void> {
    const now = new Date().toISOString();
    for (const record of records) {
      const existing = this.errorIncidentRecords.find((r) => r.group_key === record.group_key);
      if (existing) {
        Object.assign(existing, record, { updated_at: now });
        continue;
      }
      this.errorIncidentRecords.push({
        id: randomUUID(),
        ...record,
        updated_at: now,
      });
    }
  }

  async getErrorMonitorState(): Promise<ErrorMonitorStateRecord | null> {
    return this.errorMonitorState;
  }

  async saveErrorMonitorState(input: {
    last_scan_at: string;
    last_error_log_at?: string | null;
  }): Promise<void> {
    this.errorMonitorState = {
      id: 'default',
      last_scan_at: input.last_scan_at,
      last_error_log_at: input.last_error_log_at ?? null,
      updated_at: new Date().toISOString(),
    };
  }
}
