// boardClient.ts - 브라우저용 Supabase 클라이언트 (anon key + Owner Auth + Realtime)

import { type Session, type SupabaseClient, createClient } from '@supabase/supabase-js';
import type {
  AgentProfile,
  AgentRun,
  BoardAttachment,
  BoardComment,
  BoardPost,
  BoardStateSnapshot,
  BoardTask,
  GatewayModel,
  McpServerRecord,
  PostStatus,
  PostType,
  Priority,
  RunEvent,
  RunnerRecord,
  SkillRecord,
  SystemSettings,
  UpgradeCheckRecord,
} from './types';

const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() ?? '';
const SUPABASE_ANON_KEY = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() ?? '';

export const isSupabaseConfigured = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { persistSession: true, autoRefreshToken: true },
    })
  : null;

function requireClient(): SupabaseClient {
  if (!supabase) {
    throw new Error('Supabase 환경변수가 설정되지 않았어요.');
  }
  return supabase;
}

export async function getSession(): Promise<Session | null> {
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  return data.session;
}

export async function signInWithPassword(email: string, password: string): Promise<void> {
  const client = requireClient();
  const { error } = await client.auth.signInWithPassword({ email, password });
  if (error) throw new Error(error.message);
}

export async function signOut(): Promise<void> {
  if (!supabase) return;
  await supabase.auth.signOut();
}

export async function fetchBoardSnapshot(): Promise<BoardStateSnapshot> {
  const client = requireClient();

  const [
    settingsRes,
    runnersRes,
    modelsRes,
    agentsRes,
    agentSkillsRes,
    agentMcpsRes,
    skillsRes,
    mcpsRes,
    postsRes,
    upgradesRes,
  ] = await Promise.all([
    client.from('ab_system_settings').select('*').eq('id', 'default').single(),
    client.from('ab_runners').select('*').order('last_heartbeat_at', { ascending: false }),
    client.from('ab_gateway_models').select('*').order('available', { ascending: false }),
    client
      .from('ab_agents')
      .select('*')
      .order('role_type', { ascending: true })
      .order('usage_count', { ascending: false }),
    client.from('ab_agent_skills').select('agent_id, skill_id'),
    client.from('ab_agent_mcps').select('agent_id, mcp_server_id'),
    client.from('ab_skills').select('*').order('slug', { ascending: true }),
    client.from('ab_mcp_servers').select('*').order('slug', { ascending: true }),
    client.from('ab_posts').select('*').order('updated_at', { ascending: false }).limit(80),
    client.from('ab_upgrade_checks').select('*').order('checked_at', { ascending: false }).limit(20),
  ]);

  for (const res of [
    settingsRes,
    runnersRes,
    modelsRes,
    agentsRes,
    agentSkillsRes,
    agentMcpsRes,
    skillsRes,
    mcpsRes,
    postsRes,
    upgradesRes,
  ]) {
    if (res.error) throw new Error(res.error.message);
  }

  const agentSkillMap: Record<string, string[]> = {};
  for (const row of (agentSkillsRes.data as Array<{ agent_id: string; skill_id: string }>) ?? []) {
    const arr = agentSkillMap[row.agent_id] ?? [];
    arr.push(row.skill_id);
    agentSkillMap[row.agent_id] = arr;
  }

  const agentMcpMap: Record<string, string[]> = {};
  for (const row of (agentMcpsRes.data as Array<{ agent_id: string; mcp_server_id: string }>) ?? []) {
    const arr = agentMcpMap[row.agent_id] ?? [];
    arr.push(row.mcp_server_id);
    agentMcpMap[row.agent_id] = arr;
  }

  return {
    settings: settingsRes.data as SystemSettings,
    runners: (runnersRes.data as RunnerRecord[]) ?? [],
    gatewayModels: (modelsRes.data as GatewayModel[]) ?? [],
    agents: (agentsRes.data as AgentProfile[]) ?? [],
    agentSkillMap,
    agentMcpMap,
    skills: (skillsRes.data as SkillRecord[]) ?? [],
    mcps: (mcpsRes.data as McpServerRecord[]) ?? [],
    posts: (postsRes.data as BoardPost[]) ?? [],
    upgradeChecks: (upgradesRes.data as UpgradeCheckRecord[]) ?? [],
  };
}

export const MEDIA_BUCKET = 'agent-board-media';
export const MAX_ATTACHMENT_BYTES = 50 * 1024 * 1024;
export const ALLOWED_ATTACHMENT_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'audio/mpeg',
  'audio/wav',
  'audio/mp4',
  'audio/ogg',
  'audio/webm',
  'audio/flac',
];

export function classifyAttachmentMime(mimeType: string): BoardAttachment['kind'] {
  if (mimeType.startsWith('image/')) return 'image';
  if (mimeType.startsWith('video/')) return 'video';
  if (mimeType.startsWith('audio/')) return 'audio';
  return 'file';
}

export function validateAttachmentFile(file: File): string | null {
  if (!ALLOWED_ATTACHMENT_MIME_TYPES.includes(file.type)) {
    return `'${file.name}'은(는) 지원하지 않는 형식이에요. (이미지·영상·오디오만 첨부할 수 있어요)`;
  }
  if (file.size > MAX_ATTACHMENT_BYTES) {
    return `'${file.name}'이(가) ${Math.round(MAX_ATTACHMENT_BYTES / 1024 / 1024)}MB 한도를 넘어요.`;
  }
  return null;
}

async function withSignedUrls(attachments: BoardAttachment[]): Promise<BoardAttachment[]> {
  const client = requireClient();
  return Promise.all(
    attachments.map(async (attachment) => {
      const { data } = await client.storage
        .from(attachment.storage_bucket || MEDIA_BUCKET)
        .createSignedUrl(attachment.storage_path, 3600);
      return { ...attachment, signed_url: data?.signedUrl ?? null };
    })
  );
}

export async function uploadAttachments(
  postId: string,
  files: File[],
  commentId: string | null = null
): Promise<BoardAttachment[]> {
  const client = requireClient();
  const created: BoardAttachment[] = [];
  for (const file of files) {
    const problem = validateAttachmentFile(file);
    if (problem) throw new Error(problem);
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-80) || 'file';
    const path = `${postId}/${commentId ?? 'post'}/${Date.now()}-${crypto.randomUUID().slice(0, 8)}-${safeName}`;
    const uploadRes = await client.storage.from(MEDIA_BUCKET).upload(path, file, {
      contentType: file.type,
      upsert: false,
    });
    if (uploadRes.error) throw new Error(`'${file.name}' 업로드 실패: ${uploadRes.error.message}`);
    const insertRes = await client
      .from('ab_attachments')
      .insert({
        post_id: postId,
        comment_id: commentId,
        kind: classifyAttachmentMime(file.type),
        file_name: file.name,
        mime_type: file.type,
        size_bytes: file.size,
        storage_bucket: MEDIA_BUCKET,
        storage_path: path,
      })
      .select('*')
      .single();
    if (insertRes.error) throw new Error(insertRes.error.message);
    created.push(insertRes.data as BoardAttachment);
  }
  return created;
}

export async function fetchPostDetails(postId: string): Promise<{
  comments: BoardComment[];
  tasks: BoardTask[];
  runs: AgentRun[];
  events: RunEvent[];
  attachments: BoardAttachment[];
}> {
  const client = requireClient();
  const [commentsRes, tasksRes, runsRes, attachmentsRes] = await Promise.all([
    client
      .from('ab_comments')
      .select('*')
      .eq('post_id', postId)
      .order('created_at', { ascending: true }),
    client
      .from('ab_tasks')
      .select('*')
      .eq('post_id', postId)
      .order('order_index', { ascending: true }),
    client
      .from('ab_runs')
      .select('*')
      .eq('post_id', postId)
      .order('created_at', { ascending: false })
      .limit(15),
    client
      .from('ab_attachments')
      .select('*')
      .eq('post_id', postId)
      .order('created_at', { ascending: true }),
  ]);

  if (commentsRes.error) throw new Error(commentsRes.error.message);
  if (tasksRes.error) throw new Error(tasksRes.error.message);
  if (runsRes.error) throw new Error(runsRes.error.message);
  if (attachmentsRes.error) throw new Error(attachmentsRes.error.message);

  const runs = (runsRes.data as AgentRun[]) ?? [];
  const latestRun = runs.find((r) => r.status === 'running') ?? runs[0];

  let events: RunEvent[] = [];
  if (latestRun) {
    const evRes = await client
      .from('ab_run_events')
      .select('*')
      .eq('run_id', latestRun.id)
      .order('id', { ascending: false })
      .limit(120);
    if (evRes.error) throw new Error(evRes.error.message);
    events = ((evRes.data as RunEvent[]) ?? []).reverse();
  }

  const rawAttachments = (attachmentsRes.data as BoardAttachment[]) ?? [];
  let attachments: BoardAttachment[] = [];
  try {
    attachments = await withSignedUrls(rawAttachments);
  } catch {
    attachments = rawAttachments;
  }

  return {
    comments: (commentsRes.data as BoardComment[]) ?? [],
    tasks: (tasksRes.data as BoardTask[]) ?? [],
    runs,
    events,
    attachments,
  };
}

export async function createBoardPost(input: {
  title: string;
  body_md: string;
  post_type: PostType;
  priority: Priority;
  tags: string[];
  auto_dispatch_pm: boolean;
  files?: File[];
}): Promise<BoardPost> {
  const client = requireClient();
  const now = new Date().toISOString();
  const { files, ...postInput } = input;
  const { data, error } = await client
    .from('ab_posts')
    .insert({
      ...postInput,
      status: 'inbox',
      author_type: 'human',
      author_name: '나',
      last_human_activity_at: now,
      last_dispatched_at: null,
    })
    .select('*')
    .single();
  if (error) throw new Error(error.message);
  if (files && files.length > 0) {
    await uploadAttachments((data as BoardPost).id, files);
  }
  return data as BoardPost;
}

export async function updatePostStatus(postId: string, status: PostStatus): Promise<void> {
  const client = requireClient();
  const { error } = await client.from('ab_posts').update({ status }).eq('id', postId);
  if (error) throw new Error(error.message);
}

export async function updatePostAutoDispatch(postId: string, autoDispatch: boolean): Promise<void> {
  const client = requireClient();
  const patch: Record<string, unknown> = { auto_dispatch_pm: autoDispatch };
  if (autoDispatch) {
    patch.last_human_activity_at = new Date().toISOString();
    patch.auto_turn_count = 0;
  }
  const { error } = await client.from('ab_posts').update(patch).eq('id', postId);
  if (error) throw new Error(error.message);
}

export async function addHumanComment(
  postId: string,
  bodyMd: string,
  mentions: string[],
  files: File[] = []
): Promise<BoardComment> {
  const client = requireClient();
  const now = new Date().toISOString();
  const { data, error } = await client
    .from('ab_comments')
    .insert({
      post_id: postId,
      author_type: 'human',
      author_name: '나',
      comment_kind: 'normal',
      body_md: bodyMd,
      mentions,
    })
    .select('*')
    .single();
  if (error) throw new Error(error.message);

  if (files.length > 0) {
    await uploadAttachments(postId, files, (data as BoardComment).id);
  }

  // 인간 댓글 작성 시 last_human_activity_at 갱신 + 자동 실행 보장 + 연속 자동 턴 카운트 초기화
  await client
    .from('ab_posts')
    .update({ last_human_activity_at: now, auto_dispatch_pm: true, auto_turn_count: 0 })
    .eq('id', postId);
  return data as BoardComment;
}

export async function updateSystemSettings(
  patch: Partial<Omit<SystemSettings, 'id' | 'updated_at'>>
): Promise<void> {
  const client = requireClient();
  const { error } = await client.from('ab_system_settings').update(patch).eq('id', 'default');
  if (error) throw new Error(error.message);
}

export async function saveAgentProfile(
  agent: Omit<AgentProfile, 'id' | 'created_at' | 'updated_at' | 'usage_count' | 'last_used_at' | 'version'> & {
    id?: string;
    version?: number;
  },
  skillIds: string[],
  mcpIds: string[]
): Promise<AgentProfile> {
  const client = requireClient();
  const safeModelId =
    agent.model_id.trim() && !agent.model_id.trim().toLowerCase().startsWith('opencode/')
      ? agent.model_id.trim()
      : 'deepseek-4.1';
  const safeFallbackModelId =
    agent.fallback_model_id?.trim() &&
    !agent.fallback_model_id.trim().toLowerCase().startsWith('opencode/')
      ? agent.fallback_model_id.trim()
      : null;
  const payload = {
    slug: agent.slug,
    display_name: agent.display_name,
    role_type: agent.role_type,
    specialty_role: agent.specialty_role,
    languages: agent.languages,
    description: agent.description,
    system_prompt: agent.system_prompt,
    execution_mode: agent.execution_mode,
    provider_route: 'ai_gateway',
    model_id: safeModelId,
    fallback_model_id: safeFallbackModelId,
    reasoning_effort: agent.reasoning_effort,
    max_budget_usd: agent.max_budget_usd,
    max_turns: agent.max_turns,
    permission_mode: agent.permission_mode,
    allowed_tools: agent.allowed_tools,
    disallowed_tools: agent.disallowed_tools,
    worktree_policy: agent.worktree_policy,
    lifecycle: agent.lifecycle,
    status: agent.status,
    created_by: agent.created_by,
    ...(agent.version ? { version: agent.version + 1 } : {}),
  };

  const upsertRes = agent.id
    ? await client.from('ab_agents').update(payload).eq('id', agent.id).select('*').single()
    : await client.from('ab_agents').insert(payload).select('*').single();
  if (upsertRes.error) throw new Error(upsertRes.error.message);
  const saved = upsertRes.data as AgentProfile;

  await client.from('ab_agent_skills').delete().eq('agent_id', saved.id);
  if (skillIds.length > 0) {
    const res = await client.from('ab_agent_skills').insert(
      [...new Set(skillIds)].map((skill_id) => ({
        agent_id: saved.id,
        skill_id,
        auto_attached: false,
      }))
    );
    if (res.error) throw new Error(res.error.message);
  }

  await client.from('ab_agent_mcps').delete().eq('agent_id', saved.id);
  if (mcpIds.length > 0) {
    const res = await client.from('ab_agent_mcps').insert(
      [...new Set(mcpIds)].map((mcp_server_id) => ({
        agent_id: saved.id,
        mcp_server_id,
      }))
    );
    if (res.error) throw new Error(res.error.message);
  }

  return saved;
}

export async function toggleSkillEnabled(skillId: string, enabled: boolean): Promise<void> {
  const client = requireClient();
  const { error } = await client.from('ab_skills').update({ enabled }).eq('id', skillId);
  if (error) throw new Error(error.message);
}

export async function upsertMcpServer(input: {
  slug: string;
  name: string;
  description: string;
  transport: 'stdio' | 'http' | 'sse';
  command_or_url: string;
  args_json: string[];
  required_env_keys: string[];
  scope_tags: string[];
}): Promise<void> {
  const client = requireClient();
  const { error } = await client.from('ab_mcp_servers').upsert(
    {
      ...input,
      version: '1.0.0',
      trust_level: 'community',
      health_status: 'unknown',
      enabled: true,
    },
    { onConflict: 'slug' }
  );
  if (error) throw new Error(error.message);
}

export async function enqueueRunnerCommand(
  commandType:
    | 'dispatch_post'
    | 'run_upgrade_check'
    | 'rollback_snapshot'
    | 'sync_capabilities'
    | 'test_agent'
    | 'cancel_run',
  payload: Record<string, unknown> = {}
): Promise<void> {
  const client = requireClient();
  const { error } = await client.from('ab_commands').insert({
    command_type: commandType,
    payload_json: payload,
    status: 'pending',
    requested_by: 'owner',
  });
  if (error) throw new Error(error.message);
}

export function subscribeRealtime(onChange: () => void): () => void {
  if (!supabase) return () => {};
  const tables = [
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
    'ab_upgrade_checks',
    'ab_attachments',
  ];
  let channel = supabase.channel('agent-board-web-live');
  for (const table of tables) {
    channel = channel.on('postgres_changes', { event: '*', schema: 'public', table }, () => {
      onChange();
    });
  }
  channel.subscribe();

  return () => {
    void supabase?.removeChannel(channel);
  };
}
