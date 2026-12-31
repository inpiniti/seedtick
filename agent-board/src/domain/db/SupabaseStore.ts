// SupabaseStore.ts - Supabase PostgREST + Realtime 기반 IBoardStore 구현

import { type RealtimeChannel, type SupabaseClient, createClient } from '@supabase/supabase-js';
import { createLogger } from '../logger.ts';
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
} from '../types.ts';

export interface RealtimeBoardEvent {
  table: 'ab_posts' | 'ab_comments' | 'ab_commands' | 'ab_system_settings';
  eventType: 'INSERT' | 'UPDATE' | 'DELETE';
  record: Record<string, unknown>;
}

function throwIfError(error: { message: string } | null, context: string): void {
  if (error) {
    throw new Error(`[SupabaseStore:${context}] ${error.message}`);
  }
}

/**
 * 새 테이블·컬럼이 아직 Supabase에 적용되지 않아 발생하는 오류인지 판별한다.
 * (PGRST205: 스키마 캐시에 테이블 없음, 42P01: relation does not exist, 42703: column does not exist)
 */
export function isMissingRelationError(
  error: { code?: string | null; message?: string | null } | null | undefined
): boolean {
  if (!error) return false;
  const code = (error.code ?? '').trim().toUpperCase();
  if (code === 'PGRST205' || code === '42P01' || code === '42703' || code === 'PGRST204') {
    return true;
  }
  const message = (error.message ?? '').toLowerCase();
  return (
    message.includes('could not find the table') ||
    message.includes('does not exist') ||
    (message.includes('relation') && message.includes('ab_attachments'))
  );
}

/**
 * ab_documents 테이블 미적용 오류만 좁게 판별한다.
 * (PGRST205/42P01, 메시지에 'could not find the table' 또는 relation + ab_documents)
 */
export function isMissingDocumentTableError(
  error: { code?: string | null; message?: string | null } | null | undefined
): boolean {
  if (!error) return false;
  const code = (error.code ?? '').trim().toUpperCase();
  if (code === 'PGRST205' || code === '42P01') return true;
  const message = (error.message ?? '').toLowerCase();
  if (message.includes('could not find the table')) return true;
  return message.includes('relation') && message.includes('ab_documents');
}

/**
 * ab_radar_items 테이블 미적용 오류만 좁게 판별한다.
 * (PGRST205/42P01, 메시지에 'could not find the table' 또는 relation + ab_radar_items)
 */
export function isMissingRadarTableError(
  error: { code?: string | null; message?: string | null } | null | undefined
): boolean {
  if (!error) return false;
  const code = (error.code ?? '').trim().toUpperCase();
  if (code === 'PGRST205' || code === '42P01') return true;
  const message = (error.message ?? '').toLowerCase();
  if (message.includes('could not find the table')) return true;
  return message.includes('relation') && message.includes('ab_radar_items');
}

/**
 * 에러 로그 모니터 테이블(ab_error_incidents/ab_error_monitor_state) 미적용 오류만 좁게 판별한다.
 * (PGRST205/42P01, 메시지에 'could not find the table' 또는 relation + ab_error_*)
 */
export function isMissingErrorMonitorTableError(
  error: { code?: string | null; message?: string | null } | null | undefined
): boolean {
  if (!error) return false;
  const code = (error.code ?? '').trim().toUpperCase();
  if (code === 'PGRST205' || code === '42P01') return true;
  const message = (error.message ?? '').toLowerCase();
  if (message.includes('could not find the table')) return true;
  return (
    message.includes('relation') &&
    (message.includes('ab_error_incidents') || message.includes('ab_error_monitor_state'))
  );
}

const logger = createLogger('supabase-store');

const BUDGET_SETTINGS_KEYS = new Set([
  'daily_budget_usd',
  'post_budget_usd',
  'max_subtask_runs_per_post',
]);

function asNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

/** ab_system_settings 행을 SystemSettings로 정규화한다. 예산 컬럼이 아직 없으면 null/0(제한 없음)으로 채운다. */
function normalizeSystemSettings(row: Partial<SystemSettings>): SystemSettings {
  return {
    ...(row as SystemSettings),
    daily_budget_usd: asNullableNumber(row.daily_budget_usd),
    post_budget_usd: asNullableNumber(row.post_budget_usd),
    max_subtask_runs_per_post: Math.max(
      0,
      Math.round(asNullableNumber(row.max_subtask_runs_per_post) ?? 0)
    ),
  };
}

/** ab_tasks 행을 BoardTask로 정규화한다. verification_json 컬럼이 아직 없으면 null로 채운다. */
function normalizeTaskRow(row: BoardTask): BoardTask {
  return {
    ...row,
    verification_json: row.verification_json ?? null,
  };
}

function sumCostRows(rows: Array<{ cost_usd?: unknown }>): number {
  let total = 0;
  for (const row of rows) {
    const num = Number(row.cost_usd);
    if (Number.isFinite(num)) total += num;
  }
  return total;
}

export class SupabaseStore implements IBoardStore {
  private readonly client: SupabaseClient;

  constructor(
    supabaseUrl: string,
    serviceRoleKey: string,
    options: { fetchImpl?: typeof fetch } = {}
  ) {
    this.client = createClient(supabaseUrl, serviceRoleKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
      realtime: {
        params: {
          eventsPerSecond: 10,
        },
      },
      ...(options.fetchImpl ? { global: { fetch: options.fetchImpl } } : {}),
    });
  }

  /** Supabase Realtime 구독을 연결해 새 글·댓글·명령·Kill Switch 변경을 즉시 수신한다. */
  subscribeToBoardEvents(
    onEvent: (event: RealtimeBoardEvent) => void,
    onStatus?: (status: string) => void
  ): () => Promise<void> {
    const tables: RealtimeBoardEvent['table'][] = [
      'ab_posts',
      'ab_comments',
      'ab_commands',
      'ab_system_settings',
    ];
    let channel: RealtimeChannel = this.client.channel('agent-board-daemon-watch');
    for (const table of tables) {
      channel = channel.on(
        'postgres_changes',
        { event: '*', schema: 'public', table },
        (payload) => {
          const eventType = payload.eventType as RealtimeBoardEvent['eventType'];
          const record =
            (payload.new && Object.keys(payload.new).length > 0
              ? (payload.new as Record<string, unknown>)
              : (payload.old as Record<string, unknown>)) ?? {};
          onEvent({ table, eventType, record });
        }
      );
    }

    channel.subscribe((status) => {
      onStatus?.(status);
    });

    return async () => {
      await this.client.removeChannel(channel);
    };
  }

  async getSystemSettings(): Promise<SystemSettings> {
    const { data, error } = await this.client
      .from('ab_system_settings')
      .select('*')
      .eq('id', 'default')
      .maybeSingle();
    throwIfError(error, 'getSystemSettings');
    if (data) return normalizeSystemSettings(data as Partial<SystemSettings>);

    const inserted = await this.client
      .from('ab_system_settings')
      .insert({ id: 'default' })
      .select('*')
      .single();
    throwIfError(inserted.error, 'getSystemSettings.insert');
    return normalizeSystemSettings(inserted.data as Partial<SystemSettings>);
  }

  async updateSystemSettings(
    patch: Partial<Omit<SystemSettings, 'id' | 'updated_at'>>
  ): Promise<SystemSettings> {
    const { data, error } = await this.client
      .from('ab_system_settings')
      .update(patch)
      .eq('id', 'default')
      .select('*')
      .single();
    if (error) {
      // 예산 가드 컬럼 마이그레이션 전(42703/PGRST204 등)에는 신규 필드를 제외하고 재시도해 기존 기능을 유지한다.
      const touchesBudgetKeys = Object.keys(patch).some((key) => BUDGET_SETTINGS_KEYS.has(key));
      if (touchesBudgetKeys && isMissingRelationError(error)) {
        const legacyPatch = Object.fromEntries(
          Object.entries(patch).filter(([key]) => !BUDGET_SETTINGS_KEYS.has(key))
        );
        if (Object.keys(legacyPatch).length === 0) {
          logger.warn('예산 설정 컬럼이 아직 없어 변경을 건너뛰고 기존 설정을 유지합니다', {
            keys: Object.keys(patch),
          });
          return this.getSystemSettings();
        }
        const retry = await this.client
          .from('ab_system_settings')
          .update(legacyPatch)
          .eq('id', 'default')
          .select('*')
          .single();
        throwIfError(retry.error, 'updateSystemSettings');
        return normalizeSystemSettings(retry.data as Partial<SystemSettings>);
      }
    }
    throwIfError(error, 'updateSystemSettings');
    return normalizeSystemSettings(data as Partial<SystemSettings>);
  }

  async getDefaultWorkspace(): Promise<Workspace | null> {
    const { data, error } = await this.client
      .from('ab_workspaces')
      .select('*')
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle();
    throwIfError(error, 'getDefaultWorkspace');
    return (data as Workspace | null) ?? null;
  }

  async upsertWorkspace(input: {
    slug: string;
    name: string;
    root_path: string;
    default_branch?: string;
    t3_project_id?: string | null;
    worktree_enabled?: boolean;
  }): Promise<Workspace> {
    const { data, error } = await this.client
      .from('ab_workspaces')
      .upsert(input, { onConflict: 'slug' })
      .select('*')
      .single();
    throwIfError(error, 'upsertWorkspace');
    return data as Workspace;
  }

  async upsertRunnerHeartbeat(input: Omit<RunnerRecord, 'id'>): Promise<RunnerRecord> {
    const { data, error } = await this.client
      .from('ab_runners')
      .upsert(input, { onConflict: 'runner_key' })
      .select('*')
      .single();
    throwIfError(error, 'upsertRunnerHeartbeat');
    return data as RunnerRecord;
  }

  async replaceGatewayModels(models: Omit<GatewayModel, 'synced_at'>[]): Promise<void> {
    if (models.length === 0) return;
    const now = new Date().toISOString();
    const rows = models.map((m) => ({ ...m, synced_at: now }));
    const { error } = await this.client
      .from('ab_gateway_models')
      .upsert(rows, { onConflict: 'model_id' });
    throwIfError(error, 'replaceGatewayModels');
  }

  async listGatewayModels(): Promise<GatewayModel[]> {
    const { data, error } = await this.client
      .from('ab_gateway_models')
      .select('*')
      .order('available', { ascending: false })
      .order('provider', { ascending: true })
      .order('model_id', { ascending: true });
    throwIfError(error, 'listGatewayModels');
    return (data as GatewayModel[]) ?? [];
  }

  async listPosts(filter?: {
    status?: PostStatus;
    postType?: PostType;
    limit?: number;
  }): Promise<BoardPost[]> {
    let query = this.client
      .from('ab_posts')
      .select('*')
      .order('updated_at', { ascending: false })
      .limit(filter?.limit ?? 50);
    if (filter?.status) query = query.eq('status', filter.status);
    if (filter?.postType) query = query.eq('post_type', filter.postType);
    const { data, error } = await query;
    throwIfError(error, 'listPosts');
    return (data as BoardPost[]) ?? [];
  }

  async listPendingDispatchPosts(): Promise<BoardPost[]> {
    const { data, error } = await this.client
      .from('ab_posts')
      .select('*')
      .eq('auto_dispatch_pm', true)
      .not('status', 'in', '(cancelled)')
      .order('last_human_activity_at', { ascending: true })
      .limit(30);
    throwIfError(error, 'listPendingDispatchPosts');
    const posts = (data as BoardPost[]) ?? [];
    // 마지막 인간 활동 시각이 마지막 디스패치 시각보다 최신인 글만 추린다.
    return posts.filter((post) => {
      if (post.author_type !== 'human' && !post.last_dispatched_at) {
        // 에이전트가 작성한 upgrade_report/report는 자동 디스패치하지 않는다.
        return false;
      }
      if (!post.last_dispatched_at) return true;
      return (
        new Date(post.last_human_activity_at).getTime() >
        new Date(post.last_dispatched_at).getTime()
      );
    });
  }

  async getPostDetail(postId: string): Promise<PostDetailBundle | null> {
    const postRes = await this.client.from('ab_posts').select('*').eq('id', postId).maybeSingle();
    throwIfError(postRes.error, 'getPostDetail.post');
    if (!postRes.data) return null;

    const [commentsRes, tasksRes, runsRes, attachmentsRes] = await Promise.all([
      this.client
        .from('ab_comments')
        .select('*')
        .eq('post_id', postId)
        .order('created_at', { ascending: true }),
      this.client
        .from('ab_tasks')
        .select('*')
        .eq('post_id', postId)
        .order('order_index', { ascending: true })
        .order('created_at', { ascending: true }),
      this.client
        .from('ab_runs')
        .select('*')
        .eq('post_id', postId)
        .order('created_at', { ascending: false })
        .limit(30),
      this.client
        .from('ab_attachments')
        .select('*')
        .eq('post_id', postId)
        .order('created_at', { ascending: true }),
    ]);
    throwIfError(commentsRes.error, 'getPostDetail.comments');
    throwIfError(tasksRes.error, 'getPostDetail.tasks');
    throwIfError(runsRes.error, 'getPostDetail.runs');
    // ab_attachments 테이블이 아직 적용되지 않은 환경에서도 기존 보드가 죽지 않도록 빈 목록으로 폴백한다.
    if (attachmentsRes.error && !isMissingRelationError(attachmentsRes.error)) {
      throwIfError(attachmentsRes.error, 'getPostDetail.attachments');
    }

    return {
      post: postRes.data as BoardPost,
      comments: (commentsRes.data as BoardComment[]) ?? [],
      tasks: ((tasksRes.data as BoardTask[]) ?? []).map((t) => normalizeTaskRow(t)),
      runs: (runsRes.data as AgentRun[]) ?? [],
      attachments: attachmentsRes.error ? [] : ((attachmentsRes.data as BoardAttachment[]) ?? []),
    };
  }

  async listAttachments(postId: string): Promise<BoardAttachment[]> {
    const { data, error } = await this.client
      .from('ab_attachments')
      .select('*')
      .eq('post_id', postId)
      .order('created_at', { ascending: true });
    if (error && isMissingRelationError(error)) return [];
    throwIfError(error, 'listAttachments');
    return (data as BoardAttachment[]) ?? [];
  }

  /** 비공개 Storage 버킷에서 첨부 파일 바이트를 내려받는다 (service_role 키로 실행되는 데몬 전용). */
  async downloadAttachmentBytes(attachment: BoardAttachment): Promise<Uint8Array | null> {
    try {
      const { data, error } = await this.client.storage
        .from(attachment.storage_bucket || 'agent-board-media')
        .download(attachment.storage_path);
      if (error || !data) return null;
      return new Uint8Array(await data.arrayBuffer());
    } catch {
      return null;
    }
  }

  async addAttachment(input: CreateAttachmentInput): Promise<BoardAttachment> {
    const { data, error } = await this.client
      .from('ab_attachments')
      .insert({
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
      })
      .select('*')
      .single();
    throwIfError(error, 'addAttachment');
    return data as BoardAttachment;
  }

  async createPost(input: CreatePostInput): Promise<BoardPost> {
    const now = new Date().toISOString();
    const row = {
      workspace_id: input.workspace_id ?? null,
      title: input.title,
      body_md: input.body_md,
      post_type: input.post_type ?? 'request',
      status: input.status ?? 'inbox',
      priority: input.priority ?? 'normal',
      author_type: input.author_type ?? 'human',
      author_name: input.author_name ?? 'owner',
      author_agent_id: input.author_agent_id ?? null,
      assigned_agent_id: input.assigned_agent_id ?? null,
      tags: input.tags ?? [],
      auto_dispatch_pm: input.auto_dispatch_pm ?? (input.author_type ?? 'human') === 'human',
      last_human_activity_at: now,
      last_dispatched_at: (input.author_type ?? 'human') === 'human' ? null : now,
    };
    const { data, error } = await this.client.from('ab_posts').insert(row).select('*').single();
    throwIfError(error, 'createPost');
    return data as BoardPost;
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
    const { data, error } = await this.client
      .from('ab_posts')
      .update(patch)
      .eq('id', postId)
      .select('*')
      .single();
    throwIfError(error, 'updatePost');
    return data as BoardPost;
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
    const activeRes = await this.client
      .from('ab_runs')
      .select('id')
      .eq('post_id', postId)
      .eq('status', 'running')
      .limit(1);
    throwIfError(activeRes.error, 'claimPostForDispatch.activeRuns');
    if (Array.isArray(activeRes.data) && activeRes.data.length > 0) {
      return null;
    }

    let query = this.client.from('ab_posts').update(patch).eq('id', postId);
    query =
      expectedLastDispatchedAt === null
        ? query.is('last_dispatched_at', null)
        : query.eq('last_dispatched_at', expectedLastDispatchedAt);
    const { data, error } = await query.select('*').maybeSingle();
    throwIfError(error, 'claimPostForDispatch');
    return (data as BoardPost | null) ?? null;
  }

  async addComment(input: CreateCommentInput): Promise<BoardComment> {
    const { data, error } = await this.client
      .from('ab_comments')
      .insert({
        post_id: input.post_id,
        parent_comment_id: input.parent_comment_id ?? null,
        author_type: input.author_type,
        author_name: input.author_name,
        author_agent_id: input.author_agent_id ?? null,
        comment_kind: input.comment_kind ?? 'normal',
        body_md: input.body_md,
        mentions: input.mentions ?? [],
        run_id: input.run_id ?? null,
      })
      .select('*')
      .single();
    throwIfError(error, 'addComment');

    // 인간 댓글일 때만 last_human_activity_at을 갱신해 PM이 후속 지시를 자동 처리하도록 한다.
    // 에이전트 댓글은 갱신하지 않아 에이전트 간 무한 루프를 원천 차단한다.
    if (input.author_type === 'human') {
      await this.updatePost(input.post_id, {
        last_human_activity_at: new Date().toISOString(),
      });
    }
    return data as BoardComment;
  }

  async listDocuments(postId: string): Promise<BoardDocument[]> {
    const { data, error } = await this.client
      .from('ab_documents')
      .select('*')
      .eq('post_id', postId)
      .order('created_at', { ascending: true });
    if (error && isMissingDocumentTableError(error)) {
      logger.warn('ab_documents 테이블이 아직 적용되지 않아 문서 목록을 빈 배열로 대체합니다.', {
        postId,
      });
      return [];
    }
    throwIfError(error, 'listDocuments');
    return (data as BoardDocument[]) ?? [];
  }

  async addDocuments(inputs: CreateDocumentInput[]): Promise<BoardDocument[]> {
    if (inputs.length === 0) return [];
    const rows = inputs.map((input) => ({
      post_id: input.post_id,
      comment_id: input.comment_id ?? null,
      file_path: input.file_path,
      file_name: input.file_name,
      language: input.language ?? 'text',
      mime_type: input.mime_type ?? 'text/plain',
      size_bytes: input.size_bytes ?? Buffer.byteLength(input.content, 'utf8'),
      content: input.content,
      truncated: input.truncated ?? false,
    }));
    const { data, error } = await this.client.from('ab_documents').insert(rows).select('*');
    if (error && isMissingDocumentTableError(error)) {
      logger.warn('ab_documents 테이블이 아직 적용되지 않아 문서 스냅샷 저장을 건너뜁니다.', {
        count: rows.length,
      });
      return [];
    }
    throwIfError(error, 'addDocuments');
    return (data as BoardDocument[]) ?? [];
  }

  async createTasks(inputs: CreateTaskInput[]): Promise<BoardTask[]> {
    if (inputs.length === 0) return [];
    const rows = inputs.map((item, idx) => ({
      post_id: item.post_id,
      parent_task_id: item.parent_task_id ?? null,
      title: item.title,
      description_md: item.description_md ?? '',
      assigned_agent_id: item.assigned_agent_id ?? null,
      depends_on: item.depends_on ?? [],
      execution_mode: item.execution_mode ?? 'claude_direct',
      order_index: item.order_index ?? idx,
    }));
    const { data, error } = await this.client.from('ab_tasks').insert(rows).select('*');
    throwIfError(error, 'createTasks');
    return (data as BoardTask[]) ?? [];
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
    const { data, error } = await this.client
      .from('ab_tasks')
      .update(patch)
      .eq('id', taskId)
      .select('*')
      .single();
    if (error && patch.verification_json !== undefined && isMissingRelationError(error)) {
      // ab_tasks.verification_json 컬럼이 아직 적용되지 않은 환경에서는
      // 증거 저장을 건너뛰고 나머지 필드만 갱신해 기존 기능이 죽지 않도록 한다.
      logger.warn(
        'ab_tasks.verification_json 컬럼이 아직 적용되지 않아 증거 저장 없이 태스크를 갱신합니다.',
        { taskId }
      );
      const rest = Object.fromEntries(
        Object.entries(patch).filter(([key]) => key !== 'verification_json')
      ) as Partial<typeof patch>;
      if (Object.keys(rest).length === 0) {
        const current = await this.getTask(taskId);
        if (current) return current;
        throwIfError(error, 'updateTask');
      }
      const retry = await this.client
        .from('ab_tasks')
        .update(rest)
        .eq('id', taskId)
        .select('*')
        .single();
      throwIfError(retry.error, 'updateTask');
      return normalizeTaskRow(retry.data as BoardTask);
    }
    throwIfError(error, 'updateTask');
    return normalizeTaskRow(data as BoardTask);
  }

  async getTask(taskId: string): Promise<BoardTask | null> {
    const { data, error } = await this.client
      .from('ab_tasks')
      .select('*')
      .eq('id', taskId)
      .maybeSingle();
    throwIfError(error, 'getTask');
    return data ? normalizeTaskRow(data as BoardTask) : null;
  }

  async listAgents(filter?: {
    roleType?: AgentRoleType;
    includeArchived?: boolean;
  }): Promise<AgentProfile[]> {
    let query = this.client
      .from('ab_agents')
      .select('*')
      .order('role_type', { ascending: true })
      .order('usage_count', { ascending: false })
      .order('created_at', { ascending: true });
    if (filter?.roleType) query = query.eq('role_type', filter.roleType);
    if (!filter?.includeArchived) query = query.neq('status', 'archived');
    const { data, error } = await query;
    throwIfError(error, 'listAgents');
    return (data as AgentProfile[]) ?? [];
  }

  async getAgentById(agentId: string): Promise<AgentProfile | null> {
    const { data, error } = await this.client
      .from('ab_agents')
      .select('*')
      .eq('id', agentId)
      .maybeSingle();
    throwIfError(error, 'getAgentById');
    return (data as AgentProfile | null) ?? null;
  }

  async getAgentBySlug(slug: string): Promise<AgentProfile | null> {
    const { data, error } = await this.client
      .from('ab_agents')
      .select('*')
      .eq('slug', slug)
      .maybeSingle();
    throwIfError(error, 'getAgentBySlug');
    return (data as AgentProfile | null) ?? null;
  }

  async getAgentWithCapabilities(agentId: string): Promise<AgentWithCapabilities | null> {
    const agent = await this.getAgentById(agentId);
    if (!agent) return null;

    const [skillLinksRes, mcpLinksRes] = await Promise.all([
      this.client.from('ab_agent_skills').select('skill_id').eq('agent_id', agentId),
      this.client.from('ab_agent_mcps').select('mcp_server_id').eq('agent_id', agentId),
    ]);
    throwIfError(skillLinksRes.error, 'getAgentWithCapabilities.skillLinks');
    throwIfError(mcpLinksRes.error, 'getAgentWithCapabilities.mcpLinks');

    const skillIds = ((skillLinksRes.data as Array<{ skill_id: string }>) ?? []).map(
      (row) => row.skill_id
    );
    const mcpIds = ((mcpLinksRes.data as Array<{ mcp_server_id: string }>) ?? []).map(
      (row) => row.mcp_server_id
    );

    const [skills, mcps] = await Promise.all([
      skillIds.length > 0
        ? this.client
            .from('ab_skills')
            .select('*')
            .in('id', skillIds)
            .eq('enabled', true)
            .then((r) => {
              throwIfError(r.error, 'getAgentWithCapabilities.skills');
              return (r.data as SkillRecord[]) ?? [];
            })
        : Promise.resolve<SkillRecord[]>([]),
      mcpIds.length > 0
        ? this.client
            .from('ab_mcp_servers')
            .select('*')
            .in('id', mcpIds)
            .eq('enabled', true)
            .then((r) => {
              throwIfError(r.error, 'getAgentWithCapabilities.mcps');
              return (r.data as McpServerRecord[]) ?? [];
            })
        : Promise.resolve<McpServerRecord[]>([]),
    ]);

    return { agent, skills, mcps };
  }

  async upsertAgent(input: UpsertAgentInput): Promise<AgentProfile> {
    const { data, error } = await this.client
      .from('ab_agents')
      .upsert(input, { onConflict: 'slug' })
      .select('*')
      .single();
    throwIfError(error, 'upsertAgent');
    return data as AgentProfile;
  }

  async updateAgent(
    agentId: string,
    patch: Partial<UpsertAgentInput> & {
      usage_count?: number;
      last_used_at?: string | null;
      version?: number;
    }
  ): Promise<AgentProfile> {
    const { data, error } = await this.client
      .from('ab_agents')
      .update(patch)
      .eq('id', agentId)
      .select('*')
      .single();
    throwIfError(error, 'updateAgent');
    return data as AgentProfile;
  }

  async setAgentSkills(agentId: string, skillIds: string[], autoAttached = true): Promise<void> {
    const delRes = await this.client.from('ab_agent_skills').delete().eq('agent_id', agentId);
    throwIfError(delRes.error, 'setAgentSkills.delete');
    const unique = [...new Set(skillIds)];
    if (unique.length === 0) return;
    const rows = unique.map((skillId) => ({
      agent_id: agentId,
      skill_id: skillId,
      auto_attached: autoAttached,
    }));
    const insRes = await this.client.from('ab_agent_skills').insert(rows);
    throwIfError(insRes.error, 'setAgentSkills.insert');
  }

  async setAgentMcps(agentId: string, mcpIds: string[]): Promise<void> {
    const delRes = await this.client.from('ab_agent_mcps').delete().eq('agent_id', agentId);
    throwIfError(delRes.error, 'setAgentMcps.delete');
    const unique = [...new Set(mcpIds)];
    if (unique.length === 0) return;
    const rows = unique.map((mcpId) => ({
      agent_id: agentId,
      mcp_server_id: mcpId,
    }));
    const insRes = await this.client.from('ab_agent_mcps').insert(rows);
    throwIfError(insRes.error, 'setAgentMcps.insert');
  }

  async listSkills(filter?: { enabledOnly?: boolean }): Promise<SkillRecord[]> {
    let query = this.client.from('ab_skills').select('*').order('slug', { ascending: true });
    if (filter?.enabledOnly) query = query.eq('enabled', true);
    const { data, error } = await query;
    throwIfError(error, 'listSkills');
    return (data as SkillRecord[]) ?? [];
  }

  async upsertSkill(input: UpsertSkillInput): Promise<SkillRecord> {
    const { data, error } = await this.client
      .from('ab_skills')
      .upsert(input, { onConflict: 'slug' })
      .select('*')
      .single();
    throwIfError(error, 'upsertSkill');
    return data as SkillRecord;
  }

  async listMcpServers(filter?: { enabledOnly?: boolean }): Promise<McpServerRecord[]> {
    let query = this.client.from('ab_mcp_servers').select('*').order('slug', { ascending: true });
    if (filter?.enabledOnly) query = query.eq('enabled', true);
    const { data, error } = await query;
    throwIfError(error, 'listMcpServers');
    return (data as McpServerRecord[]) ?? [];
  }

  async upsertMcpServer(input: UpsertMcpServerInput): Promise<McpServerRecord> {
    const { data, error } = await this.client
      .from('ab_mcp_servers')
      .upsert(input, { onConflict: 'slug' })
      .select('*')
      .single();
    throwIfError(error, 'upsertMcpServer');
    return data as McpServerRecord;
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
    const { data, error } = await this.client
      .from('ab_runs')
      .insert({
        post_id: input.post_id ?? null,
        task_id: input.task_id ?? null,
        agent_id: input.agent_id,
        runner_key: input.runner_key ?? null,
        trigger_source: input.trigger_source,
        execution_mode: input.execution_mode,
        model_used: input.model_used ?? null,
        status: input.status ?? 'queued',
        started_at: input.status === 'running' ? new Date().toISOString() : null,
      })
      .select('*')
      .single();
    throwIfError(error, 'createRun');
    return data as AgentRun;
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
    const { data, error } = await this.client
      .from('ab_runs')
      .update(patch)
      .eq('id', runId)
      .select('*')
      .single();
    throwIfError(error, 'updateRun');
    return data as AgentRun;
  }

  async listRecentRuns(sinceIso: string, limit = 200): Promise<AgentRun[]> {
    const { data, error } = await this.client
      .from('ab_runs')
      .select('*')
      .gte('created_at', sinceIso)
      .order('created_at', { ascending: false })
      .limit(limit);
    throwIfError(error, 'listRecentRuns');
    return (data as AgentRun[]) ?? [];
  }

  async listRecentTasks(sinceIso: string, limit = 200): Promise<BoardTask[]> {
    try {
      const { data, error } = await this.client
        .from('ab_tasks')
        .select('*')
        .gte('updated_at', sinceIso)
        .order('updated_at', { ascending: false })
        .limit(limit);
      if (error) {
        // ab_tasks.verification_json 등 스키마 미적용(42703/PGRST205/42P01) 환경에서는 조용히 빈 목록으로 폴백한다.
        if (isMissingRelationError(error)) return [];
        throw new Error(error.message);
      }
      return ((data as BoardTask[]) ?? []).map(normalizeTaskRow);
    } catch (err) {
      logger.warn('최근 태스크 조회 실패 — 빈 목록으로 폴백', {
        error: err instanceof Error ? err.message : String(err),
      });
      return [];
    }
  }

  async sumRunCostUsdSince(sinceIso: string): Promise<number> {
    try {
      const { data, error } = await this.client
        .from('ab_runs')
        .select('cost_usd')
        .gte('created_at', sinceIso);
      if (error) {
        if (isMissingRelationError(error)) return 0;
        throw new Error(error.message);
      }
      return sumCostRows((data as Array<{ cost_usd?: unknown }>) ?? []);
    } catch (err) {
      logger.warn('당일 비용 집계 실패 — 0으로 폴백', {
        error: err instanceof Error ? err.message : String(err),
      });
      return 0;
    }
  }

  async sumPostRunCostUsd(postId: string): Promise<number> {
    try {
      const { data, error } = await this.client
        .from('ab_runs')
        .select('cost_usd')
        .eq('post_id', postId);
      if (error) {
        if (isMissingRelationError(error)) return 0;
        throw new Error(error.message);
      }
      return sumCostRows((data as Array<{ cost_usd?: unknown }>) ?? []);
    } catch (err) {
      logger.warn('게시글 비용 집계 실패 — 0으로 폴백', {
        postId,
        error: err instanceof Error ? err.message : String(err),
      });
      return 0;
    }
  }

  async countSubtaskRunsForPost(postId: string): Promise<number> {
    try {
      const { count, error } = await this.client
        .from('ab_runs')
        .select('id', { count: 'exact', head: true })
        .eq('post_id', postId)
        .not('task_id', 'is', null)
        .neq('status', 'cancelled');
      if (error) {
        if (isMissingRelationError(error)) return 0;
        throw new Error(error.message);
      }
      return count ?? 0;
    } catch (err) {
      logger.warn('서브태스크 실행 수 집계 실패 — 0으로 폴백', {
        postId,
        error: err instanceof Error ? err.message : String(err),
      });
      return 0;
    }
  }

  async listQueuedRuns(limit = 10): Promise<AgentRun[]> {
    const { data, error } = await this.client
      .from('ab_runs')
      .select('*')
      .eq('status', 'queued')
      .order('created_at', { ascending: true })
      .limit(limit);
    throwIfError(error, 'listQueuedRuns');
    return (data as AgentRun[]) ?? [];
  }

  async cancelStaleRunningRuns(
    runnerKey: string,
    reason: string
  ): Promise<Array<{ id: string; post_id: string | null }>> {
    const { data, error } = await this.client
      .from('ab_runs')
      .update({
        status: 'cancelled',
        error_message: reason,
        finished_at: new Date().toISOString(),
      })
      .eq('runner_key', runnerKey)
      .eq('status', 'running')
      .select('id, post_id');
    throwIfError(error, 'cancelStaleRunningRuns');
    return (data as Array<{ id: string; post_id: string | null }>) ?? [];
  }

  async appendRunEvent(input: {
    run_id: string;
    seq: number;
    event_type: RunEventType;
    message: string;
    payload_json?: Record<string, unknown>;
  }): Promise<void> {
    const { error } = await this.client.from('ab_run_events').insert({
      run_id: input.run_id,
      seq: input.seq,
      event_type: input.event_type,
      message: input.message,
      payload_json: input.payload_json ?? {},
    });
    throwIfError(error, 'appendRunEvent');
  }

  async listPendingCommands(limit = 20): Promise<BoardCommand[]> {
    const { data, error } = await this.client
      .from('ab_commands')
      .select('*')
      .eq('status', 'pending')
      .order('created_at', { ascending: true })
      .limit(limit);
    throwIfError(error, 'listPendingCommands');
    return (data as BoardCommand[]) ?? [];
  }

  async updateCommand(
    commandId: string,
    patch: Partial<
      Pick<BoardCommand, 'status' | 'result_json' | 'error_message' | 'started_at' | 'finished_at'>
    >
  ): Promise<BoardCommand> {
    const { data, error } = await this.client
      .from('ab_commands')
      .update(patch)
      .eq('id', commandId)
      .select('*')
      .single();
    throwIfError(error, 'updateCommand');
    return data as BoardCommand;
  }

  async createConfigSnapshot(
    reason: string,
    createdBy: string,
    payload: ConfigSnapshotPayload
  ): Promise<ConfigSnapshot> {
    const { data, error } = await this.client
      .from('ab_config_snapshots')
      .insert({
        reason,
        created_by: createdBy,
        snapshot_json: payload,
      })
      .select('*')
      .single();
    throwIfError(error, 'createConfigSnapshot');
    return data as ConfigSnapshot;
  }

  async getConfigSnapshot(snapshotId: string): Promise<ConfigSnapshot | null> {
    const { data, error } = await this.client
      .from('ab_config_snapshots')
      .select('*')
      .eq('id', snapshotId)
      .maybeSingle();
    throwIfError(error, 'getConfigSnapshot');
    return (data as ConfigSnapshot | null) ?? null;
  }

  async getLatestUpgradeCheck(): Promise<UpgradeCheckRecord | null> {
    const { data, error } = await this.client
      .from('ab_upgrade_checks')
      .select('*')
      .order('checked_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    throwIfError(error, 'getLatestUpgradeCheck');
    return (data as UpgradeCheckRecord | null) ?? null;
  }

  async createUpgradeCheck(
    input: Omit<UpgradeCheckRecord, 'id' | 'created_at'>
  ): Promise<UpgradeCheckRecord> {
    const { data, error } = await this.client
      .from('ab_upgrade_checks')
      .insert(input)
      .select('*')
      .single();
    throwIfError(error, 'createUpgradeCheck');
    return data as UpgradeCheckRecord;
  }

  async updateUpgradeCheck(
    checkId: string,
    patch: Partial<
      Pick<UpgradeCheckRecord, 'status' | 'summary' | 'report_post_id' | 'error_message'>
    >
  ): Promise<UpgradeCheckRecord> {
    const { data, error } = await this.client
      .from('ab_upgrade_checks')
      .update(patch)
      .eq('id', checkId)
      .select('*')
      .single();
    throwIfError(error, 'updateUpgradeCheck');
    return data as UpgradeCheckRecord;
  }

  /** ab_radar_items 이력 조회. 테이블 미적용(PGRST205/42P01) 환경에서는 빈 목록으로 폴백한다. */
  async listRadarItems(limit = 500): Promise<RadarItemRecord[]> {
    const { data, error } = await this.client
      .from('ab_radar_items')
      .select('*')
      .order('first_seen_at', { ascending: false })
      .limit(limit);
    if (error && isMissingRadarTableError(error)) return [];
    throwIfError(error, 'listRadarItems');
    return (data as RadarItemRecord[]) ?? [];
  }

  /** 수집 항목 이력 저장. 테이블 미적용(PGRST205/42P01) 환경에서는 조용히 건너뛴다(메모리·게시글 폴백). */
  async upsertRadarItems(items: UpsertRadarItemInput[]): Promise<void> {
    if (items.length === 0) return;
    const rows = items.map((item) => ({
      source: item.source,
      title: item.title,
      url: item.url,
      summary: item.summary,
      score: item.score,
      tags: item.tags ?? [],
      posted_post_id: item.posted_post_id ?? null,
    }));
    const { error } = await this.client
      .from('ab_radar_items')
      .upsert(rows, { onConflict: 'url', ignoreDuplicates: true });
    if (error && isMissingRadarTableError(error)) return;
    throwIfError(error, 'upsertRadarItems');
  }

  /** ab_error_incidents 이력 조회. 테이블 미적용(PGRST205/42P01) 환경에서는 빈 목록으로 폴백한다. */
  async listErrorIncidentRecords(limit = 500): Promise<ErrorIncidentRecord[]> {
    const { data, error } = await this.client
      .from('ab_error_incidents')
      .select('*')
      .order('last_seen_at', { ascending: false })
      .limit(limit);
    if (error && isMissingErrorMonitorTableError(error)) return [];
    throwIfError(error, 'listErrorIncidentRecords');
    return (data as ErrorIncidentRecord[]) ?? [];
  }

  /** 에러 알림 이력 저장. 테이블 미적용 환경에서는 조용히 건너뛴다(메모리·게시글 폴백). */
  async upsertErrorIncidentRecords(records: UpsertErrorIncidentInput[]): Promise<void> {
    if (records.length === 0) return;
    const now = new Date().toISOString();
    const rows = records.map((record) => ({
      ...record,
      updated_at: now,
    }));
    const { error } = await this.client
      .from('ab_error_incidents')
      .upsert(rows, { onConflict: 'group_key' });
    if (error && isMissingErrorMonitorTableError(error)) return;
    throwIfError(error, 'upsertErrorIncidentRecords');
  }

  /** 에러 모니터 마지막 스캔 워터마크 조회. 테이블 미적용 환경에서는 null로 폴백한다. */
  async getErrorMonitorState(): Promise<ErrorMonitorStateRecord | null> {
    const { data, error } = await this.client
      .from('ab_error_monitor_state')
      .select('*')
      .eq('id', 'default')
      .maybeSingle();
    if (error && isMissingErrorMonitorTableError(error)) return null;
    throwIfError(error, 'getErrorMonitorState');
    return (data as ErrorMonitorStateRecord | null) ?? null;
  }

  /** 에러 모니터 마지막 스캔 워터마크 저장. 테이블 미적용 환경에서는 조용히 건너뛴다. */
  async saveErrorMonitorState(input: {
    last_scan_at: string;
    last_error_log_at?: string | null;
  }): Promise<void> {
    const { error } = await this.client.from('ab_error_monitor_state').upsert(
      {
        id: 'default',
        last_scan_at: input.last_scan_at,
        last_error_log_at: input.last_error_log_at ?? null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'id' }
    );
    if (error && isMissingErrorMonitorTableError(error)) return;
    throwIfError(error, 'saveErrorMonitorState');
  }
}
