// server.ts - Agent Board MCP 서버 (JSON-RPC 2.0 over stdio + 재사용 가능한 핸들러)

import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { assertSupabaseConfigured, loadDaemonEnv } from '../config/env.ts';
import { AgentFactory, normalizeSlug } from '../domain/agents/AgentFactory.ts';
import { ExternalSkillDiscovery } from '../domain/capabilities/ExternalSkillDiscovery.ts';
import { matchSkillsForRoleAndLanguages } from '../domain/capabilities/SkillScanner.ts';
import { SupabaseStore } from '../domain/db/SupabaseStore.ts';
import { collectDocumentSnapshots } from '../domain/documents/documentSnapshots.ts';
import { createLogger } from '../domain/logger.ts';
import {
  collectEnvSecretValues,
  maskSecrets,
  scanSkillSecurity,
} from '../domain/security/secretMasker.ts';
import type {
  AgentRoleType,
  BoardTask,
  CommentKind,
  ConcreteExecutionMode,
  ExecutionMode,
  IBoardStore,
  PermissionMode,
  PostDetailBundle,
  PostStatus,
  TaskStatus,
} from '../domain/types.ts';

export interface McpCallerContext {
  agentId: string | null;
  agentSlug: string;
  role: AgentRoleType;
  runId: string | null;
  agentBoardRoot: string;
  workspaceRoot?: string;
}

const mcpLogger = createLogger('mcp-server');

export interface McpToolDefinition {
  name: string;
  description: string;
  pmOnly?: boolean;
  inputSchema: Record<string, unknown>;
}

const TOOL_DEFINITIONS: McpToolDefinition[] = [
  {
    name: 'board_list_posts',
    description: '협업 게시판의 최근 게시글 목록을 조회합니다.',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string' },
        post_type: { type: 'string' },
        limit: { type: 'number' },
      },
    },
  },
  {
    name: 'board_read_post',
    description:
      '특정 게시글의 본문, 최근 댓글 스레드, 서브태스크, 최근 실행 이력, 첨부 미디어 메타데이터를 조회합니다. 기본적으로 토큰 절약을 위해 최근 댓글 15건·최근 실행 8건으로 요약 반환하며, 전체 이력이 꼭 필요할 때만 full=true를 지정하세요.',
    inputSchema: {
      type: 'object',
      required: ['post_id'],
      properties: {
        post_id: { type: 'string' },
        comment_limit: {
          type: 'number',
          description: '반환할 최근 댓글 수(기본 15, 최대 100)',
        },
        run_limit: {
          type: 'number',
          description: '반환할 최근 실행 이력 수(기본 8, 최대 30)',
        },
        full: {
          type: 'boolean',
          description: 'true면 댓글·실행 이력을 생략 없이 전체 반환합니다(토큰 사용량 큼).',
        },
      },
    },
  },
  {
    name: 'board_add_comment',
    description:
      '게시글에 진행 보고, 계획, 질문, 최종 결과 댓글을 작성합니다. 본문에 레포 문서 경로(예: `agent-board/supabase/schema.sql`)를 적으면 문서 뷰어용으로 자동 저장됩니다.',
    inputSchema: {
      type: 'object',
      required: ['post_id', 'body_md'],
      properties: {
        post_id: { type: 'string' },
        body_md: { type: 'string' },
        comment_kind: {
          type: 'string',
          enum: ['normal', 'plan', 'status_update', 'result', 'question', 'upgrade_summary'],
        },
        mentions: { type: 'array', items: { type: 'string' } },
      },
    },
  },
  {
    name: 'board_update_task',
    description:
      '서브태스크의 상태(todo/running/review/done/failed/blocked)와 결과 요약을 업데이트합니다. 변경 파일·검증 명령 결과 같은 검증 증거는 verification_json에 기록할 수 있으며, 데몬이 수집한 증거도 이 필드에 저장됩니다.',
    inputSchema: {
      type: 'object',
      required: ['task_id', 'status'],
      properties: {
        task_id: { type: 'string' },
        status: {
          type: 'string',
          enum: ['todo', 'running', 'review', 'done', 'failed', 'blocked'],
        },
        result_summary: { type: 'string' },
        worktree_branch: { type: 'string' },
        verification_json: {
          type: 'object',
          description:
            '검증 증거(예: { changedFiles, diffStat, commands: [{ command, passed, exitCode }] }). 저장 시 시크릿은 마스킹됩니다.',
        },
      },
    },
  },
  {
    name: 'board_update_post_status',
    description:
      '[PM 전용] 게시글 상태를 전환하고 필요 시 PR URL을 기록합니다. 에이전트 작업은 끝났지만 사람이 추가로 해야 할 일(SQL 실행, 서버 재기동 등)이 남아 있으면 done 대신 needs_human을 사용하고, 최종 result 댓글의 `## 사람이 해 주실 일` 섹션에 모든 태스크·댓글에서 취합해 중복 제거한 단일 체크리스트를 한 번만 남기세요.',
    pmOnly: true,
    inputSchema: {
      type: 'object',
      required: ['post_id', 'status'],
      properties: {
        post_id: { type: 'string' },
        status: {
          type: 'string',
          enum: [
            'inbox',
            'triaging',
            'in_progress',
            'review',
            'blocked',
            'needs_human',
            'done',
            'cancelled',
          ],
        },
        pr_url: { type: 'string' },
      },
    },
  },
  {
    name: 'board_create_tasks',
    description:
      '[PM 전용] 게시글의 작업을 실행 가능한 서브태스크 목록으로 분해해 등록합니다. 담당 서브에이전트를 지정하면 해당 에이전트의 실행 모드를 기본으로 사용합니다.',
    pmOnly: true,
    inputSchema: {
      type: 'object',
      required: ['post_id', 'tasks'],
      properties: {
        post_id: { type: 'string' },
        tasks: {
          type: 'array',
          items: {
            type: 'object',
            required: ['title'],
            properties: {
              title: { type: 'string' },
              description_md: { type: 'string' },
              assigned_agent_slug: { type: 'string' },
              execution_mode: {
                type: 'string',
                enum: ['claude_direct', 'opencode', 't3_code', 'auto'],
              },
            },
          },
        },
      },
    },
  },
  {
    name: 'agent_list_roster',
    description:
      '[PM 전용] 현재 등록된 PM 및 서브에이전트 로스터와 역할/언어/사용 횟수를 조회합니다.',
    pmOnly: true,
    inputSchema: {
      type: 'object',
      properties: {
        include_archived: { type: 'boolean' },
      },
    },
  },
  {
    name: 'skill_search_catalog',
    description:
      '[PM 전용] 역할(design/security/testing/debugging 등)과 언어(ts/js/css/python 등)에 맞는 검증된 스킬을 검색합니다.',
    pmOnly: true,
    inputSchema: {
      type: 'object',
      required: ['specialty_role'],
      properties: {
        specialty_role: { type: 'string' },
        languages: { type: 'array', items: { type: 'string' } },
        limit: { type: 'number' },
      },
    },
  },
  {
    name: 'mcp_list_catalog',
    description: '[PM 전용] 등록된 MCP 서버 목록과 로컬 헬스 상태를 조회합니다.',
    pmOnly: true,
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'agent_create_subagent',
    description:
      '[PM 전용] 역할·언어에 맞는 서브에이전트를 재사용 또는 신규 동적 생성하고 스킬·MCP를 자동 장착합니다.',
    pmOnly: true,
    inputSchema: {
      type: 'object',
      required: ['display_name', 'specialty_role', 'languages', 'description', 'system_prompt'],
      properties: {
        slug: { type: 'string' },
        display_name: { type: 'string' },
        specialty_role: { type: 'string' },
        languages: { type: 'array', items: { type: 'string' } },
        description: { type: 'string' },
        system_prompt: { type: 'string' },
        execution_mode: {
          type: 'string',
          enum: ['claude_direct', 'opencode', 't3_code', 'auto'],
        },
        model_id: { type: 'string' },
        permission_mode: { type: 'string', enum: ['read_only', 'workspace_write', 'full_tools'] },
        lifecycle: { type: 'string', enum: ['reusable', 'ephemeral'] },
        skill_slugs: { type: 'array', items: { type: 'string' } },
        mcp_slugs: { type: 'array', items: { type: 'string' } },
      },
    },
  },
  {
    name: 'skill_author_draft',
    description:
      '[PM 전용] 카탈로그에 없는 전문 스킬이 필요할 때 SKILL.md를 작성하고 보안 검증 후 등록합니다.',
    pmOnly: true,
    inputSchema: {
      type: 'object',
      required: ['slug', 'name', 'description', 'role_tags', 'language_tags', 'markdown_body'],
      properties: {
        slug: { type: 'string' },
        name: { type: 'string' },
        description: { type: 'string' },
        role_tags: { type: 'array', items: { type: 'string' } },
        language_tags: { type: 'array', items: { type: 'string' } },
        markdown_body: { type: 'string' },
      },
    },
  },
  {
    name: 'agent_dispatch_task',
    description: '[PM 전용] 특정 서브태스크를 지정된 서브에이전트에게 실행 큐로 즉시 배정합니다.',
    pmOnly: true,
    inputSchema: {
      type: 'object',
      required: ['task_id', 'agent_slug'],
      properties: {
        task_id: { type: 'string' },
        agent_slug: { type: 'string' },
        execution_mode: {
          type: 'string',
          enum: ['claude_direct', 'opencode', 't3_code', 'auto'],
        },
        instructions: { type: 'string' },
      },
    },
  },
  {
    name: 'skill_research_external',
    description:
      '[PM 전용] skills.sh·GitHub·웹 검색으로 최신 에이전트 스킬·워크플로우 사례를 조사하고, 보안 검증을 통과한 스킬을 카탈로그에 등록(install=true)할 수 있습니다.',
    pmOnly: true,
    inputSchema: {
      type: 'object',
      required: ['query'],
      properties: {
        query: { type: 'string' },
        limit: { type: 'number' },
        include_web: { type: 'boolean' },
        install: { type: 'boolean' },
      },
    },
  },
];

const POST_STATUS_VALUES: readonly PostStatus[] = [
  'inbox',
  'triaging',
  'in_progress',
  'review',
  'blocked',
  'needs_human',
  'done',
  'cancelled',
];

const DEFAULT_READ_POST_COMMENT_LIMIT = 15;
const DEFAULT_READ_POST_RUN_LIMIT = 8;
const COMPACT_COMMENT_BODY_LIMIT = 3_000;
const COMPACT_TASK_SUMMARY_LIMIT = 1_500;
const COMPACT_RUN_SUMMARY_LIMIT = 400;

function trimCompactText(text: string, limit: number): string {
  if (text.length <= limit) return text;
  return `${text.slice(0, limit)}... (생략됨, full=true로 전체 조회)`;
}

/**
 * 긴 게시글(댓글 수십 건·실행 수십 건)의 `board_read_post` 응답이 매 호출마다 수만 토큰을 소모하지 않도록
 * 최근 댓글·최근 실행 이력 위주로 경량화한다. `full: true`면 원본 전체를 그대로 반환한다.
 */
export function compactPostDetailBundle(
  detail: PostDetailBundle,
  options: { commentLimit?: number; runLimit?: number; full?: boolean } = {}
): PostDetailBundle & {
  total_comments: number;
  omitted_comments: number;
  total_runs: number;
  omitted_runs: number;
} {
  if (options.full === true) {
    return {
      ...detail,
      total_comments: detail.comments.length,
      omitted_comments: 0,
      total_runs: detail.runs.length,
      omitted_runs: 0,
    };
  }

  const commentLimit = Math.min(
    100,
    Math.max(1, Math.round(options.commentLimit ?? DEFAULT_READ_POST_COMMENT_LIMIT))
  );
  const runLimit = Math.min(
    30,
    Math.max(1, Math.round(options.runLimit ?? DEFAULT_READ_POST_RUN_LIMIT))
  );

  const slicedComments = detail.comments.slice(-commentLimit).map((c) => ({
    ...c,
    body_md: trimCompactText(c.body_md, COMPACT_COMMENT_BODY_LIMIT),
  }));
  const compactTasks = detail.tasks.map((t) => ({
    ...t,
    result_summary:
      typeof t.result_summary === 'string'
        ? trimCompactText(t.result_summary, COMPACT_TASK_SUMMARY_LIMIT)
        : t.result_summary,
  }));
  const slicedRuns = detail.runs.slice(0, runLimit).map((r) => ({
    ...r,
    summary:
      typeof r.summary === 'string'
        ? trimCompactText(r.summary, COMPACT_RUN_SUMMARY_LIMIT)
        : r.summary,
  }));

  return {
    post: detail.post,
    comments: slicedComments,
    tasks: compactTasks,
    runs: slicedRuns,
    attachments: detail.attachments,
    total_comments: detail.comments.length,
    omitted_comments: Math.max(0, detail.comments.length - slicedComments.length),
    total_runs: detail.runs.length,
    omitted_runs: Math.max(0, detail.runs.length - slicedRuns.length),
  };
}

/**
 * ab_posts.status check 제약에 아직 `needs_human`이 반영되지 않은(마이그레이션 미적용)
 * 환경에서 상태 저장이 실패한 오류인지 판별한다.
 */
export function isNeedsHumanStatusConstraintError(error: unknown): boolean {
  const message = (
    error instanceof Error ? error.message : String((error as { message?: unknown })?.message ?? '')
  ).toLowerCase();
  if (!message.includes('ab_posts_status_check')) return false;
  return message.includes('check constraint') || message.includes('violates');
}

export class BoardMcpHandler {
  private readonly factory: AgentFactory;
  private readonly discovery: ExternalSkillDiscovery;

  constructor(
    private readonly store: IBoardStore,
    private readonly caller: McpCallerContext,
    private readonly onDispatchSubtask?: (params: {
      taskId: string;
      agentId: string;
      executionMode?: ExecutionMode;
      instructions?: string;
    }) => Promise<{ queued: boolean; runId?: string }>,
    options: { discovery?: ExternalSkillDiscovery } = {}
  ) {
    this.factory = new AgentFactory(store);
    this.discovery = options.discovery ?? new ExternalSkillDiscovery();
  }

  /** 외부에서 안전한 스킬 후보를 찾아 카탈로그에 설치하고 slug 목록을 돌려준다. */
  private async autoInstallExternalSkills(query: string): Promise<string[]> {
    try {
      const candidates = await this.discovery.discover(query, { limit: 3 });
      const installed: string[] = [];
      for (const candidate of candidates) {
        if (!candidate.safe) continue;
        const input = this.discovery.toUpsertInput(
          candidate,
          join(this.caller.agentBoardRoot, 'skills')
        );
        const saved = await this.store.upsertSkill(input);
        installed.push(saved.slug);
      }
      return installed;
    } catch {
      return [];
    }
  }

  listTools(): McpToolDefinition[] {
    if (this.caller.role === 'pm') return TOOL_DEFINITIONS;
    return TOOL_DEFINITIONS.filter((tool) => !tool.pmOnly);
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<unknown> {
    const def = TOOL_DEFINITIONS.find((t) => t.name === name);
    if (!def) {
      throw new Error(`알 수 없는 MCP 도구입니다: ${name}`);
    }
    if (def.pmOnly && this.caller.role !== 'pm') {
      throw new Error(
        `권한 거부: '${name}' 도구는 PM 전용입니다 (현재 호출자: ${this.caller.role}).`
      );
    }

    switch (name) {
      case 'board_list_posts': {
        return this.store.listPosts({
          status: typeof args.status === 'string' ? (args.status as PostStatus) : undefined,
          limit: typeof args.limit === 'number' ? args.limit : 25,
        });
      }

      case 'board_read_post': {
        const postId = String(args.post_id ?? '');
        const detail = await this.store.getPostDetail(postId);
        if (!detail) throw new Error(`게시글을 찾을 수 없습니다: ${postId}`);
        return compactPostDetailBundle(detail, {
          commentLimit: typeof args.comment_limit === 'number' ? args.comment_limit : undefined,
          runLimit: typeof args.run_limit === 'number' ? args.run_limit : undefined,
          full: args.full === true,
        });
      }

      case 'board_add_comment': {
        const postId = String(args.post_id ?? '');
        const envSecrets = collectEnvSecretValues();
        const bodyMd = maskSecrets(String(args.body_md ?? ''), envSecrets);
        if (!postId || !bodyMd.trim()) throw new Error('post_id와 body_md가 필요합니다.');
        const comment = await this.store.addComment({
          post_id: postId,
          author_type: 'agent',
          author_name: this.caller.agentSlug,
          author_agent_id: this.caller.agentId,
          comment_kind: (typeof args.comment_kind === 'string'
            ? args.comment_kind
            : 'normal') as CommentKind,
          body_md: bodyMd,
          mentions: Array.isArray(args.mentions) ? args.mentions.map(String) : [],
          run_id: this.caller.runId,
        });

        try {
          const workspaceRoot =
            this.caller.workspaceRoot ?? resolve(this.caller.agentBoardRoot, '..');
          const documents = collectDocumentSnapshots({
            body_md: bodyMd,
            post_id: postId,
            comment_id: comment.id,
            workspaceRoot,
            agentBoardRoot: this.caller.agentBoardRoot,
            // 워크트리 격리 실행에서는 에이전트가 작업 중인 cwd의 최신 파일을 우선 스냅샷한다.
            extraRoots: [process.cwd()],
            extraSecrets: envSecrets,
          });
          if (documents.length > 0) {
            await this.store.addDocuments(documents);
          }
        } catch (error) {
          // 문서 스냅샷 저장 실패가 댓글 등록 자체를 실패시키면 안 된다.
          mcpLogger.warn('문서 스냅샷 자동 저장에 실패했습니다.', {
            postId,
            commentId: comment.id,
            error: error instanceof Error ? error.message : String(error),
          });
        }
        return comment;
      }

      case 'board_update_task': {
        const taskId = String(args.task_id ?? '');
        const status = String(args.status ?? 'running') as TaskStatus;
        const envSecrets = collectEnvSecretValues();
        let verificationJson: BoardTask['verification_json'] | undefined;
        if (
          args.verification_json &&
          typeof args.verification_json === 'object' &&
          !Array.isArray(args.verification_json)
        ) {
          try {
            verificationJson = JSON.parse(
              maskSecrets(JSON.stringify(args.verification_json), envSecrets)
            ) as BoardTask['verification_json'];
          } catch {
            verificationJson = undefined;
          }
        }
        return this.store.updateTask(taskId, {
          status,
          ...(typeof args.result_summary === 'string'
            ? { result_summary: maskSecrets(args.result_summary, envSecrets) }
            : {}),
          ...(typeof args.worktree_branch === 'string'
            ? { worktree_branch: args.worktree_branch }
            : {}),
          ...(verificationJson !== undefined ? { verification_json: verificationJson } : {}),
        });
      }

      case 'board_update_post_status': {
        const postId = String(args.post_id ?? '');
        const status = String(args.status ?? 'in_progress') as PostStatus;
        if (!POST_STATUS_VALUES.includes(status)) {
          throw new Error(
            `알 수 없는 게시글 상태입니다: ${status} (가능: ${POST_STATUS_VALUES.join(', ')})`
          );
        }
        try {
          return await this.store.updatePost(postId, {
            status,
            ...(typeof args.pr_url === 'string' ? { pr_url: args.pr_url } : {}),
          });
        } catch (err) {
          // 스키마 마이그레이션 전 환경에서도 에이전트가 done으로 안전하게 폴백할 수 있게 안내한다.
          if (status === 'needs_human' && isNeedsHumanStatusConstraintError(err)) {
            throw new Error(
              '아직 Supabase ab_posts에 needs_human 상태 마이그레이션이 적용되지 않았어요. agent-board/supabase/migrations/ 의 사람 할 일 상태 마이그레이션 SQL을 먼저 실행해 주세요. 그 전까지는 done으로 보고하고 댓글에 사람이 할 일을 남기세요.'
            );
          }
          throw err;
        }
      }

      case 'board_create_tasks': {
        const postId = String(args.post_id ?? '');
        const rawTasks = Array.isArray(args.tasks)
          ? (args.tasks as Array<Record<string, unknown>>)
          : [];
        const agents = await this.store.listAgents({ includeArchived: false });
        const bySlug = new Map(agents.map((a) => [a.slug, a]));

        const inputs = rawTasks.map((item, idx) => {
          const assignedSlug =
            typeof item.assigned_agent_slug === 'string' ? item.assigned_agent_slug : null;
          const assignedAgent = assignedSlug ? (bySlug.get(assignedSlug) ?? null) : null;
          if (assignedSlug && !assignedAgent) {
            throw new Error(
              `담당 서브에이전트를 찾을 수 없습니다: ${assignedSlug}. agent_list_roster로 먼저 확인해 주세요.`
            );
          }
          return {
            post_id: postId,
            title: String(item.title ?? `작업 ${idx + 1}`),
            description_md: typeof item.description_md === 'string' ? item.description_md : '',
            assigned_agent_id: assignedAgent?.id ?? null,
            execution_mode: (typeof item.execution_mode === 'string'
              ? item.execution_mode
              : (assignedAgent?.execution_mode ?? 'claude_direct')) as ExecutionMode,
            order_index: idx,
          };
        });
        return this.store.createTasks(inputs);
      }

      case 'agent_list_roster': {
        return this.store.listAgents({ includeArchived: Boolean(args.include_archived) });
      }

      case 'skill_search_catalog': {
        const role = String(args.specialty_role ?? 'general');
        const langs = Array.isArray(args.languages) ? args.languages.map(String) : [];
        const limit = typeof args.limit === 'number' ? args.limit : 8;
        const all = await this.store.listSkills({ enabledOnly: true });
        return matchSkillsForRoleAndLanguages(all, role, langs, limit);
      }

      case 'mcp_list_catalog': {
        return this.store.listMcpServers({ enabledOnly: false });
      }

      case 'agent_create_subagent': {
        const specialtyRole = String(args.specialty_role ?? 'general');
        const languages = Array.isArray(args.languages) ? args.languages.map(String) : [];
        const explicitSkillSlugs = Array.isArray(args.skill_slugs)
          ? args.skill_slugs.map(String)
          : undefined;

        // 로컬 카탈로그에 맞는 스킬이 없으면 외부(skills.sh·GitHub)에서 자동 발굴해 장착한다.
        let autoDiscoveredSkills: string[] = [];
        if (!explicitSkillSlugs?.length) {
          const localMatches = matchSkillsForRoleAndLanguages(
            await this.store.listSkills({ enabledOnly: true }),
            specialtyRole,
            languages,
            3
          );
          if (localMatches.length === 0) {
            autoDiscoveredSkills = await this.autoInstallExternalSkills(
              `${specialtyRole} ${languages.join(' ')}`.trim()
            );
          }
        }

        const { result, reused } = await this.factory.synthesizeSubagent(
          {
            slug: typeof args.slug === 'string' ? args.slug : undefined,
            display_name: String(args.display_name ?? ''),
            specialty_role: specialtyRole,
            languages,
            description: String(args.description ?? ''),
            system_prompt: String(args.system_prompt ?? ''),
            execution_mode:
              typeof args.execution_mode === 'string'
                ? (args.execution_mode as ExecutionMode)
                : undefined,
            model_id: typeof args.model_id === 'string' ? args.model_id : undefined,
            permission_mode:
              typeof args.permission_mode === 'string'
                ? (args.permission_mode as PermissionMode)
                : undefined,
            lifecycle:
              args.lifecycle === 'ephemeral' || args.lifecycle === 'reusable'
                ? args.lifecycle
                : 'reusable',
            // 자동 발굴된 외부(community) 스킬은 자동 장착하지 않는다.
            // PM이 필요하면 이후 명시적으로 skill_slugs에 지정해 장착한다.
            skill_slugs:
              explicitSkillSlugs && explicitSkillSlugs.length > 0 ? explicitSkillSlugs : undefined,
            mcp_slugs: Array.isArray(args.mcp_slugs) ? args.mcp_slugs.map(String) : undefined,
          },
          'pm'
        );
        return {
          reused,
          agent: result.agent,
          attached_skills: result.skills.map((s) => s.slug),
          attached_mcps: result.mcps.map((m) => m.slug),
          auto_discovered_external_skills: autoDiscoveredSkills,
        };
      }

      case 'skill_research_external': {
        const query = String(args.query ?? '');
        const limit = typeof args.limit === 'number' ? Math.min(10, Math.max(1, args.limit)) : 5;
        const includeWeb = args.include_web !== false;
        const install = args.install === true;

        const [candidates, webResults] = await Promise.all([
          this.discovery.discover(query, { limit }),
          includeWeb ? this.discovery.searchWeb(`${query} claude agent skill SKILL.md`) : [],
        ]);

        const installed: Array<{
          slug: string;
          trust_level: string;
          enabled: boolean;
          security_notes: string[] | null;
          source_uri: string;
        }> = [];
        if (install) {
          for (const candidate of candidates) {
            const input = this.discovery.toUpsertInput(
              candidate,
              join(this.caller.agentBoardRoot, 'skills')
            );
            const saved = await this.store.upsertSkill(input);
            installed.push({
              slug: saved.slug,
              trust_level: saved.trust_level,
              enabled: saved.enabled,
              security_notes: candidate.securityNotes,
              source_uri: candidate.sourceUrl,
            });
          }
        }

        return {
          query,
          candidates: candidates.map((c) => ({
            slug: c.slug,
            name: c.name,
            description: c.description,
            source_url: c.sourceUrl,
            role_tags: c.roleTags,
            language_tags: c.languageTags,
            safe: c.safe,
            security_notes: c.securityNotes,
            preview: c.markdown.slice(0, 1200),
          })),
          web_results: webResults,
          installed,
          hint: install
            ? '보안 검사를 통과한 후보를 카탈로그에 registry/community 등급으로 등록했어요.'
            : 'install=true로 다시 호출하면 안전한 후보를 카탈로그에 등록할 수 있어요.',
        };
      }

      case 'skill_author_draft': {
        const slug = normalizeSlug(String(args.slug ?? ''));
        const name = String(args.name ?? slug);
        const description = String(args.description ?? '');
        const roleTags = Array.isArray(args.role_tags) ? args.role_tags.map(String) : ['general'];
        const langTags = Array.isArray(args.language_tags) ? args.language_tags.map(String) : [];
        const body = String(args.markdown_body ?? '');

        const markdown = [
          '---',
          `name: ${slug}`,
          `description: ${description.replace(/\r?\n/g, ' ')}`,
          `roles: [${roleTags.join(', ')}]`,
          `languages: [${langTags.join(', ')}]`,
          '---',
          '',
          body,
        ].join('\n');

        const security = scanSkillSecurity(markdown);
        if (!security.safe) {
          throw new Error(`보안 정적 검사에서 차단되었어요: ${security.findings.join('; ')}`);
        }

        const targetDir = join(this.caller.agentBoardRoot, 'skills', 'generated', slug);
        mkdirSync(targetDir, { recursive: true });
        const filePath = resolve(targetDir, 'SKILL.md');
        writeFileSync(filePath, markdown, 'utf8');

        return this.store.upsertSkill({
          slug,
          name,
          description: description.slice(0, 500),
          role_tags: roleTags,
          language_tags: langTags,
          source_type: 'pm_authored',
          source_uri: null,
          local_path: filePath,
          version: '1.0.0',
          content_hash: null,
          content_preview: markdown.slice(0, 2000),
          trust_level: 'draft',
          security_notes: security.findings.length > 0 ? security.findings.join('\n') : null,
          enabled: true,
          last_checked_at: new Date().toISOString(),
        });
      }

      case 'agent_dispatch_task': {
        const taskId = String(args.task_id ?? '');
        const agentSlug = String(args.agent_slug ?? '');
        const task = await this.store.getTask(taskId);
        if (!task) throw new Error(`서브태스크를 찾을 수 없습니다: ${taskId}`);
        const agent = await this.store.getAgentBySlug(agentSlug);
        if (!agent) throw new Error(`에이전트를 찾을 수 없습니다: ${agentSlug}`);

        const execMode =
          typeof args.execution_mode === 'string'
            ? (args.execution_mode as ExecutionMode)
            : agent.execution_mode;

        await this.store.updateTask(taskId, {
          assigned_agent_id: agent.id,
          execution_mode: execMode,
          status: 'todo',
        });

        if (this.onDispatchSubtask) {
          return this.onDispatchSubtask({
            taskId,
            agentId: agent.id,
            executionMode: execMode,
            instructions: typeof args.instructions === 'string' ? args.instructions : undefined,
          });
        }

        // 별도 stdio MCP 프로세스로 실행된 경우 ab_runs에 queued 런을 생성해 데몬이 픽업하도록 한다.
        // 'auto'는 pickAdapter('auto')가 OpenCode 직통을 우선하므로 opencode로 구체화한다(CLI 부재 시 어댑터가 Claude로 폴백).
        const concreteMode: ConcreteExecutionMode =
          execMode === 't3_code'
            ? 't3_code'
            : execMode === 'opencode' || execMode === 'auto'
              ? 'opencode'
              : 'claude_direct';
        const run = await this.store.createRun({
          post_id: task.post_id,
          task_id: task.id,
          agent_id: agent.id,
          trigger_source: 'pm_dispatch',
          execution_mode: concreteMode,
          model_used: agent.model_id,
          status: 'queued',
        });
        return { queued: true, runId: run.id, agentSlug: agent.slug, taskId: task.id };
      }

      default:
        throw new Error(`지원하지 않는 도구입니다: ${name}`);
    }
  }

  /** JSON-RPC 2.0 MCP 요청 1건을 처리한다. */
  async handleRpc(request: {
    jsonrpc?: string;
    id?: string | number | null;
    method: string;
    params?: Record<string, unknown>;
  }): Promise<Record<string, unknown> | null> {
    const id = request.id ?? null;
    try {
      if (request.method === 'notifications/initialized') {
        return null;
      }
      if (request.method === 'initialize') {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: '2024-11-05',
            capabilities: { tools: {} },
            serverInfo: { name: 'agent-board-mcp', version: '0.1.0' },
          },
        };
      }
      if (request.method === 'tools/list') {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            tools: this.listTools().map(({ name, description, inputSchema }) => ({
              name,
              description,
              inputSchema,
            })),
          },
        };
      }
      if (request.method === 'tools/call') {
        const params = request.params ?? {};
        const toolName = String(params.name ?? '');
        const toolArgs = (params.arguments ?? {}) as Record<string, unknown>;
        const output = await this.callTool(toolName, toolArgs);
        // 모든 도구 응답 텍스트는 env 시크릿 값과 패턴 기준으로 마스킹해 내보낸다.
        const outputText = maskSecrets(JSON.stringify(output, null, 2), collectEnvSecretValues());
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: outputText }],
          },
        };
      }
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Method not found: ${request.method}` },
      };
    } catch (error) {
      return {
        jsonrpc: '2.0',
        id,
        error: {
          code: -32000,
          message: maskSecrets(
            error instanceof Error ? error.message : String(error),
            collectEnvSecretValues()
          ),
        },
      };
    }
  }
}

/** `bun src/mcp/server.ts`로 직접 기동된 경우 stdio JSON-RPC 루프를 실행한다. */
async function runStdioServer(): Promise<void> {
  const logger = createLogger('mcp-server');
  const env = loadDaemonEnv();
  assertSupabaseConfigured(env);

  const store = new SupabaseStore(env.supabaseUrl, env.supabaseServiceRoleKey);
  const callerRole: AgentRoleType =
    process.env.AGENT_BOARD_CALLER_ROLE === 'subagent' ? 'subagent' : 'pm';
  const callerSlug =
    process.env.AGENT_BOARD_CALLER_SLUG ?? (callerRole === 'pm' ? 'pm-chief' : 'subagent');
  let callerAgentId = process.env.AGENT_BOARD_CALLER_AGENT_ID ?? null;
  if (!callerAgentId) {
    const found = await store.getAgentBySlug(callerSlug);
    callerAgentId = found?.id ?? null;
  }

  const handler = new BoardMcpHandler(store, {
    agentId: callerAgentId,
    agentSlug: callerSlug,
    role: callerRole,
    runId: process.env.AGENT_BOARD_RUN_ID ?? null,
    agentBoardRoot: env.agentBoardRoot,
    workspaceRoot: env.workspaceRoot,
  });

  logger.info('Agent Board MCP stdio 서버 시작', { callerSlug, callerRole });

  let buffer = '';
  for await (const chunk of Bun.stdin.stream()) {
    buffer += new TextDecoder().decode(chunk);
    let idx = buffer.indexOf('\n');
    while (idx !== -1) {
      const line = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 1);
      if (line) {
        try {
          const req = JSON.parse(line) as {
            jsonrpc?: string;
            id?: string | number | null;
            method: string;
            params?: Record<string, unknown>;
          };
          const res = await handler.handleRpc(req);
          if (res !== null) {
            process.stdout.write(`${JSON.stringify(res)}\n`);
          }
        } catch (err) {
          logger.error('MCP JSON 파싱 실패', {
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
      idx = buffer.indexOf('\n');
    }
  }
}

if (import.meta.main) {
  runStdioServer().catch((err) => {
    process.stderr.write(
      `MCP 서버 종료 오류: ${err instanceof Error ? err.message : String(err)}\n`
    );
    process.exit(1);
  });
}
