// boardClient.ts - 브라우저용 Supabase 클라이언트 (anon key + Owner Auth + Realtime)

import { type Session, type SupabaseClient, createClient } from '@supabase/supabase-js';
import { replaceInlineAttachmentIds } from './attachmentEditor';
import { isEmailIdentifier } from './loginIdentifier';
import {
  normalizeOpenCodeFallbackModelId,
  normalizeOpenCodeModelId,
} from './opencodeModels';
import { parseSupabaseConfig } from './supabaseConfig';
import type {
  AgentProfile,
  AgentRun,
  BoardAttachment,
  BoardComment,
  BoardDocument,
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

const supabaseConfig = parseSupabaseConfig(
  import.meta.env.VITE_SUPABASE_URL as string | undefined,
  import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined
);

export const isSupabaseConfigured = Boolean(supabaseConfig);

export const supabase: SupabaseClient | null = supabaseConfig
  ? createClient(supabaseConfig.url, supabaseConfig.anonKey, {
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

function readLoginErrorPayload(data: unknown): string | null {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const value = (data as { error?: unknown }).error;
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed && trimmed.length <= 200 ? trimmed : null;
}

export async function signInWithPassword(identifier: string, password: string): Promise<void> {
  const client = requireClient();
  const trimmedIdentifier = identifier.trim();
  if (!trimmedIdentifier) throw new Error('아이디 또는 이메일을 입력해 주세요.');
  if (!password) throw new Error('비밀번호를 입력해 주세요.');

  // 이메일 형식이면 기존 Supabase 비밀번호 로그인을 그대로 사용한다.
  if (isEmailIdentifier(trimmedIdentifier)) {
    const { error } = await client.auth.signInWithPassword({
      email: trimmedIdentifier,
      password,
    });
    if (error) throw new Error('아이디와 비밀번호를 다시 확인해 주세요.');
    return;
  }

  // 아이디(이메일 별칭)는 서버리스 함수가 이메일로 해석해 Supabase 토큰을 발급한다.
  let response: Response;
  try {
    response = await fetch('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: trimmedIdentifier, password }),
    });
  } catch {
    throw new Error('로그인 서버에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.');
  }

  if (response.status === 404) {
    throw new Error('아이디 로그인은 배포 환경에서 사용할 수 있어요. 이메일로 로그인해 주세요.');
  }

  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    throw new Error(
      readLoginErrorPayload(payload) ?? '아이디와 비밀번호를 다시 확인해 주세요.'
    );
  }

  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('로그인 응답을 확인하지 못했어요. 다시 시도해 주세요.');
  }
  const tokens = payload as { access_token?: unknown; refresh_token?: unknown };
  if (typeof tokens.access_token !== 'string' || typeof tokens.refresh_token !== 'string') {
    throw new Error('로그인 응답을 확인하지 못했어요. 다시 시도해 주세요.');
  }

  const { error } = await client.auth.setSession({
    access_token: tokens.access_token,
    refresh_token: tokens.refresh_token,
  });
  if (error) {
    throw new Error('로그인 세션을 저장하지 못했어요. 다시 시도해 주세요.');
  }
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

/** 업로드 대기 중인 첨부 파일. localId는 본문 인라인 토큰(`[[attach:<localId>]]`)과 연결된다. */
export interface PendingUpload {
  localId: string;
  file: File;
}

export const MEDIA_BUCKET = 'agent-board-media';
export const MAX_ATTACHMENT_BYTES = 50 * 1024 * 1024;
export const MAX_ATTACHMENTS_PER_TARGET = 10;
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

/** 새 테이블(`ab_attachments`)이 아직 Supabase에 적용되지 않았을 때의 오류인지 판별한다. */
export function isMissingAttachmentTableError(error: {
  code?: string | null;
  message?: string | null;
}): boolean {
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

/** 새 테이블(`ab_documents`)이 아직 Supabase에 적용되지 않았을 때의 오류인지 판별한다. */
export function isMissingDocumentTableError(error: {
  code?: string | null;
  message?: string | null;
}): boolean {
  const code = (error.code ?? '').trim().toUpperCase();
  if (code === 'PGRST205' || code === '42P01') {
    return true;
  }
  const message = (error.message ?? '').toLowerCase();
  return (
    message.includes('could not find the table') ||
    (message.includes('relation') &&
      message.includes('ab_documents') &&
      message.includes('does not exist'))
  );
}

export function classifyAttachmentMime(mimeType: string): BoardAttachment['kind'] {
  if (mimeType.startsWith('image/')) return 'image';
  if (mimeType.startsWith('video/')) return 'video';
  if (mimeType.startsWith('audio/')) return 'audio';
  return 'file';
}

export function validateAttachmentFile(file: File): string | null {
  const mime = file.type.trim().toLowerCase();
  if (!ALLOWED_ATTACHMENT_MIME_TYPES.includes(mime)) {
    return `'${file.name}'은(는) 지원하지 않는 형식이에요. (이미지·영상·오디오만 첨부할 수 있어요)`;
  }
  if (file.size > MAX_ATTACHMENT_BYTES) {
    return `'${file.name}'이(가) ${Math.round(MAX_ATTACHMENT_BYTES / 1024 / 1024)}MB 한도를 넘어요.`;
  }
  return null;
}

/** 첨부 파일 목록 전체를 검증해 첫 번째 오류 메시지를 돌려준다. */
export function validateAttachmentFiles(files: File[]): string | null {
  if (files.length > MAX_ATTACHMENTS_PER_TARGET) {
    return `첨부는 한 번에 최대 ${MAX_ATTACHMENTS_PER_TARGET}개까지 올릴 수 있어요.`;
  }
  for (const file of files) {
    const problem = validateAttachmentFile(file);
    if (problem) return problem;
  }
  return null;
}

async function withSignedUrls(attachments: BoardAttachment[]): Promise<BoardAttachment[]> {
  const client = requireClient();
  const byBucket = new Map<string, BoardAttachment[]>();
  for (const attachment of attachments) {
    const bucket = attachment.storage_bucket || MEDIA_BUCKET;
    const list = byBucket.get(bucket) ?? [];
    list.push(attachment);
    byBucket.set(bucket, list);
  }
  const signed = new Map<string, string | null>();
  for (const [bucket, list] of byBucket) {
    try {
      const { data } = await client.storage
        .from(bucket)
        .createSignedUrls(
          list.map((a) => a.storage_path),
          3600
        );
      for (const item of data ?? []) {
        if (item.path) signed.set(`${bucket}:${item.path}`, item.signedUrl ?? null);
      }
    } catch {
      // 서명 URL 생성 실패 시에도 메타데이터는 보여 준다.
    }
  }
  return attachments.map((attachment) => {
    const bucket = attachment.storage_bucket || MEDIA_BUCKET;
    return { ...attachment, signed_url: signed.get(`${bucket}:${attachment.storage_path}`) ?? null };
  });
}

export async function uploadAttachments(
  postId: string,
  files: File[],
  commentId: string | null = null
): Promise<BoardAttachment[]> {
  if (files.length === 0) return [];
  // 게시글·댓글을 만들기 전에 모든 파일을 먼저 검증해 절반만 올라가는 상황을 막는다.
  const problem = validateAttachmentFiles(files);
  if (problem) throw new Error(problem);
  const client = requireClient();
  const created: BoardAttachment[] = [];
  for (const file of files) {
    const mime = file.type.trim().toLowerCase();
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-80) || 'file';
    const path = `${postId}/${commentId ?? 'post'}/${Date.now()}-${crypto.randomUUID().slice(0, 8)}-${safeName}`;
    const uploadRes = await client.storage.from(MEDIA_BUCKET).upload(path, file, {
      contentType: mime,
      upsert: false,
    });
    if (uploadRes.error) throw new Error(`'${file.name}' 업로드 실패: ${uploadRes.error.message}`);
    const insertRes = await client
      .from('ab_attachments')
      .insert({
        post_id: postId,
        comment_id: commentId,
        kind: classifyAttachmentMime(mime),
        file_name: file.name,
        mime_type: mime,
        size_bytes: file.size,
        storage_bucket: MEDIA_BUCKET,
        storage_path: path,
      })
      .select('*')
      .single();
    if (insertRes.error) {
      // 메타데이터 저장 실패 시 고아가 된 Storage 객체를 정리한다.
      await client.storage
        .from(MEDIA_BUCKET)
        .remove([path])
        .catch(() => undefined);
      if (isMissingAttachmentTableError(insertRes.error)) {
        throw new Error(
          '첨부 메타데이터 테이블(ab_attachments)이 아직 Supabase에 적용되지 않았어요. supabase/schema.sql을 실행해 주세요.'
        );
      }
      throw new Error(`'${file.name}' 첨부 저장 실패: ${insertRes.error.message}`);
    }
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
  documents: BoardDocument[];
}> {
  const client = requireClient();
  const [commentsRes, tasksRes, runsRes, attachmentsRes, documentsRes] = await Promise.all([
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
    client
      .from('ab_documents')
      .select('*')
      .eq('post_id', postId)
      .order('created_at', { ascending: true }),
  ]);

  if (commentsRes.error) throw new Error(commentsRes.error.message);
  if (tasksRes.error) throw new Error(tasksRes.error.message);
  if (runsRes.error) throw new Error(runsRes.error.message);
  // ab_attachments 테이블 미적용 환경에서도 게시글 상세가 열리도록 빈 첨부 목록으로 폴백한다.
  if (attachmentsRes.error && !isMissingAttachmentTableError(attachmentsRes.error)) {
    throw new Error(attachmentsRes.error.message);
  }
  // ab_documents 테이블 미적용 환경에서도 게시글 상세가 열리도록 빈 문서 목록으로 폴백한다.
  if (documentsRes.error && !isMissingDocumentTableError(documentsRes.error)) {
    throw new Error(documentsRes.error.message);
  }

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

  const rawAttachments = attachmentsRes.error
    ? []
    : ((attachmentsRes.data as BoardAttachment[]) ?? []);
  const attachments = rawAttachments.length > 0 ? await withSignedUrls(rawAttachments) : [];
  const documents = documentsRes.error
    ? []
    : ((documentsRes.data as BoardDocument[]) ?? []);

  return {
    comments: (commentsRes.data as BoardComment[]) ?? [],
    tasks: (tasksRes.data as BoardTask[]) ?? [],
    runs,
    events,
    attachments,
    documents,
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
  attachments?: PendingUpload[];
}): Promise<BoardPost> {
  const client = requireClient();
  const now = new Date().toISOString();
  const { files, attachments, ...postInput } = input;
  const pending: PendingUpload[] =
    attachments && attachments.length > 0
      ? attachments
      : (files ?? []).map((file, index) => ({ localId: `legacy-${index}`, file }));
  if (pending.length > 0) {
    const problem = validateAttachmentFiles(pending.map((p) => p.file));
    if (problem) throw new Error(problem);
  }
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
  let savedPost = data as BoardPost;
  if (pending.length > 0) {
    try {
      const uploaded = await uploadAttachments(
        savedPost.id,
        pending.map((p) => p.file)
      );
      const idMap: Record<string, string> = {};
      pending.forEach((p, index) => {
        const attachment = uploaded[index];
        if (attachment) idMap[p.localId] = attachment.id;
      });
      const finalBody = replaceInlineAttachmentIds(postInput.body_md, idMap);
      if (finalBody !== postInput.body_md) {
        const updateRes = await client
          .from('ab_posts')
          .update({ body_md: finalBody })
          .eq('id', savedPost.id)
          .select('*')
          .single();
        if (!updateRes.error && updateRes.data) {
          savedPost = updateRes.data as BoardPost;
        }
      }
    } catch (err) {
      // 첨부 업로드가 실패하면 게시글만 남지 않도록 되돌린다.
      await client
        .from('ab_posts')
        .delete()
        .eq('id', savedPost.id)
        .then(
          () => undefined,
          () => undefined
        );
      throw err;
    }
  }
  return savedPost;
}

/** ab_posts.status check 제약에 `needs_human`이 아직 반영되지 않은 환경의 저장 오류인지 판별한다. */
export function isNeedsHumanStatusConstraintError(error: {
  code?: string | null;
  message?: string | null;
}): boolean {
  const code = (error.code ?? '').trim().toUpperCase();
  const message = (error.message ?? '').toLowerCase();
  if (!message.includes('ab_posts_status_check')) return false;
  return code === '23514' || message.includes('check constraint') || message.includes('violates');
}

export async function updatePostStatus(postId: string, status: PostStatus): Promise<void> {
  const client = requireClient();
  const { error } = await client.from('ab_posts').update({ status }).eq('id', postId);
  if (error) {
    // 마이그레이션 전 환경에서도 화면이 죽지 않도록 안내 메시지로 바꿔 던진다.
    if (status === 'needs_human' && isNeedsHumanStatusConstraintError(error)) {
      throw new Error(
        '아직 Supabase에 사람 할 일 상태(needs_human) 마이그레이션이 적용되지 않았어요. agent-board/supabase/migrations 의 SQL을 실행한 뒤 다시 시도해 주세요.'
      );
    }
    throw new Error(error.message);
  }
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
  filesOrPending: File[] | PendingUpload[] = []
): Promise<BoardComment> {
  const client = requireClient();
  const now = new Date().toISOString();
  const pending: PendingUpload[] = filesOrPending.map((item, index) =>
    item instanceof File
      ? { localId: `legacy-${index}`, file: item }
      : (item as PendingUpload)
  );
  if (pending.length > 0) {
    const problem = validateAttachmentFiles(pending.map((p) => p.file));
    if (problem) throw new Error(problem);
  }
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
  let savedComment = data as BoardComment;

  if (pending.length > 0) {
    try {
      const uploaded = await uploadAttachments(
        postId,
        pending.map((p) => p.file),
        savedComment.id
      );
      const idMap: Record<string, string> = {};
      pending.forEach((p, index) => {
        const attachment = uploaded[index];
        if (attachment) idMap[p.localId] = attachment.id;
      });
      const finalBody = replaceInlineAttachmentIds(bodyMd, idMap);
      if (finalBody !== bodyMd) {
        const updateRes = await client
          .from('ab_comments')
          .update({ body_md: finalBody })
          .eq('id', savedComment.id)
          .select('*')
          .single();
        if (!updateRes.error && updateRes.data) {
          savedComment = updateRes.data as BoardComment;
        }
      }
    } catch (err) {
      // 첨부 업로드가 실패하면 댓글만 남지 않도록 되돌린다.
      await client
        .from('ab_comments')
        .delete()
        .eq('id', savedComment.id)
        .then(
          () => undefined,
          () => undefined
        );
      throw err;
    }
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
  const isOpenCode = agent.execution_mode === 'opencode';
  const safeModelId = isOpenCode
    ? normalizeOpenCodeModelId(agent.model_id)
    : agent.model_id.trim() && !agent.model_id.trim().toLowerCase().startsWith('opencode/')
      ? agent.model_id.trim()
      : 'deepseek-4.1';
  const safeFallbackModelId = isOpenCode
    ? normalizeOpenCodeFallbackModelId(agent.fallback_model_id)
    : agent.fallback_model_id?.trim() &&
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
    provider_route: isOpenCode ? 'opencode_direct' : 'ai_gateway',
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
