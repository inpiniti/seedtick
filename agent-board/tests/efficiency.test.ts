// efficiency.test.ts - 이벤트 기반 PM 깨움, 컨텍스트·스킬 비대화 방지, OpenCode 토큰/워크트리 가드 회귀 테스트

import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { loadDaemonEnv } from '../src/config/env.ts';
import { AgentFactory } from '../src/domain/agents/AgentFactory.ts';
import {
  MAX_SINGLE_SKILL_CHARS,
  MAX_TOTAL_SKILL_CHARS,
  buildEffectiveSystemPrompt,
} from '../src/domain/agents/ProfileMaterializer.ts';
import {
  isPmOnlySkill,
  matchSkillsForRoleAndLanguages,
  scanLocalSkills,
} from '../src/domain/capabilities/SkillScanner.ts';
import {
  type ExecutionAdapter,
  pruneStaleOpenCodeWorktrees,
} from '../src/domain/runner/ExecutionAdapter.ts';
import {
  DEFAULT_OPENCODE_MODEL,
  OpenCodeAdapter,
  OpenCodeKeyRotator,
  buildOpenCodeArgs,
} from '../src/domain/runner/OpenCodeAdapter.ts';
import { MAX_AUTO_REVIEW_RETRIES } from '../src/domain/runner/ReviewGate.ts';
import {
  PM_SESSION_RESET_TOKEN_THRESHOLD,
  RunnerDaemon,
} from '../src/domain/runner/RunnerDaemon.ts';
import type { AgentProfile, AgentWithCapabilities, SkillRecord } from '../src/domain/types.ts';
import { BoardMcpHandler, compactPostDetailBundle } from '../src/mcp/server.ts';
import { InMemoryBoardStore } from './InMemoryBoardStore.ts';

const AGENT_BOARD_ROOT = resolve(import.meta.dir, '..');
const WORKSPACE_ROOT = resolve(AGENT_BOARD_ROOT, '..');

async function seedEfficiencyStore(): Promise<{
  store: InMemoryBoardStore;
  pm: AgentProfile;
  worker: AgentProfile;
  reviewer: AgentProfile;
}> {
  const store = new InMemoryBoardStore();
  await store.upsertWorkspace({
    slug: 'seedtick',
    name: 'Seedtick Monorepo',
    root_path: WORKSPACE_ROOT,
  });
  const base = {
    languages: ['typescript'],
    description: '테스트',
    system_prompt: '테스트 프롬프트',
    execution_mode: 'claude_direct' as const,
    provider_route: 'ai_gateway' as const,
    model_id: 'sonnet',
    fallback_model_id: null,
    reasoning_effort: 'medium' as const,
    max_budget_usd: 5,
    max_turns: 20,
    allowed_tools: ['Read', 'Grep', 'Glob'],
    disallowed_tools: [],
    worktree_policy: 'inherit' as const,
    lifecycle: 'reusable' as const,
    status: 'active' as const,
    created_by: 'system' as const,
  };
  const pm = await store.upsertAgent({
    ...base,
    slug: 'pm-chief',
    display_name: 'PM 총괄',
    role_type: 'pm',
    specialty_role: 'orchestrator',
    permission_mode: 'workspace_write',
  });
  const worker = await store.upsertAgent({
    ...base,
    slug: 'ts-worker',
    display_name: 'TS 구현가',
    role_type: 'subagent',
    specialty_role: 'implementation',
    permission_mode: 'workspace_write',
  });
  const reviewer = await store.upsertAgent({
    ...base,
    slug: 'independent-reviewer',
    display_name: '독립 리뷰어',
    role_type: 'subagent',
    specialty_role: 'review',
    permission_mode: 'read_only',
  });
  return { store, pm, worker, reviewer };
}

describe('이벤트 기반 PM 자동 깨움 및 좀비 in_progress 방지', () => {
  const env = loadDaemonEnv({ PM_RADAR_ENABLED: 'false' }, AGENT_BOARD_ROOT);

  test('서브태스크가 완료(result 없음) 또는 실패하면 데몬이 PM을 자동 깨움 대상에 올린다', async () => {
    const { store, worker } = await seedEfficiencyStore();
    const okAdapter: ExecutionAdapter = {
      mode: 'claude_direct',
      isAvailable: async () => true,
      execute: async () => ({
        success: true,
        executionMode: 'claude_direct',
        modelUsed: 'sonnet',
        finalText: '구현 완료',
        inputTokens: 100,
        outputTokens: 50,
        costUsd: 0,
      }),
    };
    const failAdapter: ExecutionAdapter = {
      mode: 'claude_direct',
      isAvailable: async () => true,
      execute: async () => ({
        success: false,
        executionMode: 'claude_direct',
        modelUsed: 'sonnet',
        finalText: '',
        errorMessage: '최대 스텝 한도 도달',
        inputTokens: 100,
        outputTokens: 10,
        costUsd: 0,
      }),
    };

    // 1) 정상 완료 후 아직 PM의 result 댓글이 없는 경우 → PM 자동 깨움 대상 등록
    const donePost = await store.createPost({ title: '완료 깨움 테스트', body_md: '작업' });
    const dispatchedAt = new Date().toISOString();
    await store.updatePost(donePost.id, {
      status: 'in_progress',
      last_dispatched_at: dispatchedAt,
      last_human_activity_at: dispatchedAt,
    });
    const [doneTask] = await store.createTasks([
      { post_id: donePost.id, title: '구현', description_md: '수정', assigned_agent_id: worker.id },
    ]);
    if (!doneTask) throw new Error('태스크 생성 실패');
    const doneRun = await store.createRun({
      post_id: donePost.id,
      task_id: doneTask.id,
      agent_id: worker.id,
      trigger_source: 'pm_dispatch',
      execution_mode: 'claude_direct',
      status: 'queued',
    });

    const okDaemon = new RunnerDaemon(env, store, {
      claudeAdapter: okAdapter,
      ackFallbackDelayMs: 0,
      verifyCommands: [],
      verificationRunner: async () => ({ exitCode: 0, output: '', timedOut: false, durationMs: 1 }),
    });
    await okDaemon.executeQueuedSubtaskRun(doneRun);
    const pendingAfterDone = await store.listPendingDispatchPosts();
    expect(pendingAfterDone.some((p) => p.id === donePost.id)).toBe(true);

    // 2) 서브태스크가 실패한 경우(#25/#26/#27 유형) → in_progress 영구 방치 대신 PM 자동 깨움 대상 등록
    const failPost = await store.createPost({ title: '실패 깨움 테스트', body_md: '작업' });
    await store.updatePost(failPost.id, {
      status: 'in_progress',
      last_dispatched_at: dispatchedAt,
      last_human_activity_at: dispatchedAt,
    });
    const [failTask] = await store.createTasks([
      { post_id: failPost.id, title: '구현', description_md: '수정', assigned_agent_id: worker.id },
    ]);
    if (!failTask) throw new Error('태스크 생성 실패');
    const failRun = await store.createRun({
      post_id: failPost.id,
      task_id: failTask.id,
      agent_id: worker.id,
      trigger_source: 'pm_dispatch',
      execution_mode: 'claude_direct',
      status: 'queued',
    });

    const failDaemon = new RunnerDaemon(env, store, {
      claudeAdapter: failAdapter,
      ackFallbackDelayMs: 0,
    });
    await failDaemon.executeQueuedSubtaskRun(failRun);
    const pendingAfterFail = await store.listPendingDispatchPosts();
    expect(pendingAfterFail.some((p) => p.id === failPost.id)).toBe(true);
  });

  test('서브태스크 종료 시 자동 턴 한도에 도달했으면 in_progress에 방치하지 않고 blocked로 전환한다', async () => {
    const { store, worker } = await seedEfficiencyStore();
    await store.updateSystemSettings({ max_auto_turns_per_post: 2 });
    const post = await store.createPost({ title: '턴 한도 도달', body_md: '작업' });
    await store.updatePost(post.id, {
      status: 'in_progress',
      auto_turn_count: 2,
      last_dispatched_at: new Date().toISOString(),
    });
    const [task] = await store.createTasks([
      { post_id: post.id, title: '구현', description_md: '수정', assigned_agent_id: worker.id },
    ]);
    if (!task) throw new Error('태스크 생성 실패');
    const run = await store.createRun({
      post_id: post.id,
      task_id: task.id,
      agent_id: worker.id,
      trigger_source: 'pm_dispatch',
      execution_mode: 'claude_direct',
      status: 'queued',
    });

    const daemon = new RunnerDaemon(env, store, {
      claudeAdapter: {
        mode: 'claude_direct',
        isAvailable: async () => true,
        execute: async () => ({
          success: false,
          executionMode: 'claude_direct',
          modelUsed: 'sonnet',
          finalText: '',
          errorMessage: '실패',
          inputTokens: 10,
          outputTokens: 5,
          costUsd: 0,
        }),
      },
      ackFallbackDelayMs: 0,
    });
    await daemon.executeQueuedSubtaskRun(run);

    const detail = await store.getPostDetail(post.id);
    expect(detail?.post.status).toBe('blocked');
    expect(detail?.comments.some((c) => c.comment_kind === 'question')).toBe(true);
  });

  test('자동 독립 리뷰가 MAX_AUTO_REVIEW_RETRIES회 연속 실패하면 무한 핑퐁을 멈추고 blocked로 전환한다', async () => {
    const { store, worker, reviewer } = await seedEfficiencyStore();
    const post = await store.createPost({ title: '리뷰 핑퐁 상한', body_md: '작업' });
    await store.updatePost(post.id, { status: 'review' });
    const [writeTask, prevFailedReview, latestReview] = await store.createTasks([
      { post_id: post.id, title: '구현', description_md: '수정', assigned_agent_id: worker.id },
      {
        post_id: post.id,
        title: '1차 자동 검토',
        description_md: '리뷰',
        assigned_agent_id: reviewer.id,
      },
      {
        post_id: post.id,
        title: '2차 자동 검토',
        description_md: '리뷰',
        assigned_agent_id: reviewer.id,
      },
    ]);
    if (!writeTask || !prevFailedReview || !latestReview) throw new Error('태스크 생성 실패');
    await store.updateTask(writeTask.id, { status: 'done' });
    await store.updateTask(prevFailedReview.id, { status: 'failed', result_summary: '1차 지적' });

    const reviewRun = await store.createRun({
      post_id: post.id,
      task_id: latestReview.id,
      agent_id: reviewer.id,
      trigger_source: 'pm_dispatch',
      execution_mode: 'claude_direct',
      status: 'queued',
    });

    const daemon = new RunnerDaemon(env, store, {
      claudeAdapter: {
        mode: 'claude_direct',
        isAvailable: async () => true,
        execute: async (req) => {
          if (req.taskId) {
            await store.updateTask(req.taskId, { status: 'failed', result_summary: '2차 지적' });
          }
          return {
            success: true,
            executionMode: 'claude_direct',
            modelUsed: 'sonnet',
            finalText: '수정 필요',
            inputTokens: 10,
            outputTokens: 5,
            costUsd: 0,
          };
        },
      },
      ackFallbackDelayMs: 0,
    });
    await daemon.executeQueuedSubtaskRun(reviewRun);

    const detail = await store.getPostDetail(post.id);
    expect(MAX_AUTO_REVIEW_RETRIES).toBe(2);
    expect(detail?.post.status).toBe('blocked');
    expect(detail?.comments.some((c) => c.body_md.includes('연속 2회'))).toBe(true);
  });

  test('PM 실행의 입력 토큰이 임계치를 넘거나 done으로 끝나면 pm_session_id를 초기화한다', async () => {
    const { store, pm } = await seedEfficiencyStore();
    const post = await store.createPost({ title: '대용량 세션 리셋', body_md: '확인' });
    await store.updatePost(post.id, { pm_session_id: 'ses_old_huge' });

    const daemon = new RunnerDaemon(env, store, {
      claudeAdapter: {
        mode: 'claude_direct',
        isAvailable: async () => true,
        execute: async (req) => {
          if (req.postId) {
            await store.addComment({
              post_id: req.postId,
              author_type: 'agent',
              author_name: pm.slug,
              author_agent_id: pm.id,
              comment_kind: 'question',
              body_md: '추가 확인 부탁해요.',
            });
          }
          return {
            success: true,
            executionMode: 'claude_direct',
            sessionId: 'ses_bloat_next',
            modelUsed: 'sonnet',
            finalText: '확인',
            inputTokens: PM_SESSION_RESET_TOKEN_THRESHOLD + 1000,
            outputTokens: 500,
            costUsd: 0,
          };
        },
      },
      ackFallbackDelayMs: 0,
    });
    const refreshed = await store.getPostDetail(post.id);
    if (!refreshed) throw new Error('게시글 없음');
    await daemon.dispatchPostToPm(refreshed.post, 'post_created');

    const after = await store.getPostDetail(post.id);
    expect(after?.post.pm_session_id).toBeNull();
  });

  test('PM 배정 턴이 끝나기 직전에 서브태스크가 먼저 완료돼도 blocked로 덮지 않고 PM을 재개한다', async () => {
    const { store, pm, worker } = await seedEfficiencyStore();
    const post = await store.createPost({ title: '빠른 서브태스크 레이스', body_md: '확인' });
    const [task] = await store.createTasks([
      {
        post_id: post.id,
        title: '빠른 작업',
        description_md: '수정',
        assigned_agent_id: worker.id,
      },
    ]);
    if (!task) throw new Error('태스크 생성 실패');

    const holder: { daemon?: RunnerDaemon } = {};
    const raceAdapter: ExecutionAdapter = {
      mode: 'claude_direct',
      isAvailable: async () => true,
      execute: async (req) => {
        if (!req.taskId && req.postId) {
          await store.updatePost(req.postId, { status: 'in_progress' });
          await store.addComment({
            post_id: req.postId,
            author_type: 'agent',
            author_name: pm.slug,
            author_agent_id: pm.id,
            comment_kind: 'status_update',
            body_md: '서브태스크를 배정했어요.',
          });
          // PM이 종료되기 직전에 서브태스크 런이 먼저 완료되는 레이스 재현
          const subRun = await store.createRun({
            post_id: req.postId,
            task_id: task.id,
            agent_id: worker.id,
            trigger_source: 'pm_dispatch',
            execution_mode: 'claude_direct',
            status: 'queued',
          });
          await holder.daemon?.executeQueuedSubtaskRun(subRun);
        }
        return {
          success: true,
          executionMode: 'claude_direct',
          modelUsed: 'sonnet',
          finalText: '배정 완료',
          inputTokens: 100,
          outputTokens: 20,
          costUsd: 0,
        };
      },
    };
    holder.daemon = new RunnerDaemon(env, store, {
      claudeAdapter: raceAdapter,
      ackFallbackDelayMs: 0,
      verifyCommands: [],
      verificationRunner: async () => ({ exitCode: 0, output: '', timedOut: false, durationMs: 1 }),
    });

    const before = await store.getPostDetail(post.id);
    if (!before) throw new Error('게시글 없음');
    await holder.daemon.dispatchPostToPm(before.post, 'post_created');

    const after = await store.getPostDetail(post.id);
    expect(after?.post.status).toBe('in_progress');
    expect(after?.comments.some((c) => c.comment_kind === 'question')).toBe(false);
    const pending = await store.listPendingDispatchPosts();
    expect(pending.some((p) => p.id === post.id)).toBe(true);
  });
});

describe('서브에이전트 스킬 비대화 차단 및 board_read_post 경량화', () => {
  test('서브에이전트 자동 매칭에서 PM 전용 스킬과 무관한 역할 스킬이 제외된다', async () => {
    const { store } = await seedEfficiencyStore();
    for (const s of scanLocalSkills({
      agentBoardRoot: AGENT_BOARD_ROOT,
      workspaceRoot: WORKSPACE_ROOT,
      includeGlobalClaude: false,
    })) {
      await store.upsertSkill(s);
    }
    // 언어만 typescript로 겹치는 무관한 모바일 스킬을 추가해 오염 차단 여부를 검증한다.
    await store.upsertSkill({
      slug: 'expo-react-native-typescript',
      name: 'Expo React Native',
      description: 'React Native 모바일 가이드',
      role_tags: ['mobile'],
      language_tags: ['typescript'],
      source_type: 'repo_local',
      local_path: null,
      version: '1.0.0',
      content_hash: null,
      content_preview: 'Expo 가이드',
      trust_level: 'verified',
      enabled: true,
    });

    const allSkills = await store.listSkills({ enabledOnly: true });
    const pmSkill = allSkills.find((s) => s.slug === 'pm-orchestration');
    expect(pmSkill && isPmOnlySkill(pmSkill)).toBe(true);

    const reviewerMatches = matchSkillsForRoleAndLanguages(allSkills, 'review', ['typescript'], 5, {
      excludePmOnly: true,
    });
    const matchedSlugs = reviewerMatches.map((s) => s.slug);
    expect(matchedSlugs).not.toContain('pm-orchestration');
    expect(matchedSlugs).not.toContain('subagent-factory');
    expect(matchedSlugs).not.toContain('biweekly-upgrade-auditor');
    expect(matchedSlugs).not.toContain('expo-react-native-typescript');

    const factory = new AgentFactory(store);
    const created = await factory.synthesizeSubagent({
      slug: 'lean-backend-dev',
      display_name: '백엔드 개발자',
      specialty_role: 'backend',
      languages: ['typescript'],
      description: 'API 서버 구현',
      system_prompt: '백엔드 구현',
    });
    const attached = created.result.skills.map((s) => s.slug);
    expect(attached.length).toBeLessThanOrEqual(3);
    expect(attached).not.toContain('pm-orchestration');
    expect(attached).not.toContain('subagent-factory');
    expect(attached).not.toContain('expo-react-native-typescript');
  });

  test('ProfileMaterializer는 서브에이전트에서 기존 PM 전용 스킬을 걸러내고 총 스킬 주입 길이를 제한한다', async () => {
    const { worker } = await seedEfficiencyStore();
    const makeSkill = (
      slug: string,
      sourceType: SkillRecord['source_type'],
      body: string
    ): SkillRecord => ({
      id: `id-${slug}`,
      slug,
      name: slug,
      description: `${slug} 설명`,
      role_tags: sourceType === 'board_core' ? ['orchestrator', 'pm'] : ['backend'],
      language_tags: ['typescript'],
      source_type: sourceType,
      source_uri: null,
      local_path: `/fake/${slug}/SKILL.md`,
      version: '1.0.0',
      content_hash: null,
      content_preview: body,
      trust_level: 'verified',
      security_notes: null,
      enabled: true,
      last_checked_at: null,
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
    });

    const hugeBody = 'A'.repeat(MAX_SINGLE_SKILL_CHARS + 2000);
    const prompt = buildEffectiveSystemPrompt(
      {
        agent: worker,
        skills: [
          makeSkill('pm-orchestration', 'board_core', 'PM 전용 규칙 본문'),
          makeSkill('skill-a', 'repo_local', hugeBody),
          makeSkill('skill-b', 'repo_local', hugeBody),
          makeSkill('skill-c', 'repo_local', hugeBody),
          makeSkill('skill-d', 'repo_local', hugeBody),
        ],
        mcps: [],
      },
      { runId: 'run-1' }
    );

    expect(prompt).not.toContain('PM 전용 규칙 본문');
    expect(prompt).toContain('이하 생략');
    // 총 스킬 본문 주입량이 MAX_TOTAL_SKILL_CHARS + 헤더 여유 이내로 제한된다.
    expect(prompt.length).toBeLessThan(MAX_TOTAL_SKILL_CHARS + 2500);
  });

  test('board_read_post는 기본적으로 최근 댓글·실행만 경량 반환하고 full=true면 전체를 반환한다', async () => {
    const { store, pm } = await seedEfficiencyStore();
    const post = await store.createPost({ title: '긴 스레드', body_md: '본문' });
    for (let i = 0; i < 25; i += 1) {
      await store.addComment({
        post_id: post.id,
        author_type: 'agent',
        author_name: pm.slug,
        comment_kind: 'status_update',
        body_md: `댓글 #${i + 1} ${'x'.repeat(3500)}`,
      });
    }
    for (let i = 0; i < 12; i += 1) {
      const r = await store.createRun({
        post_id: post.id,
        agent_id: pm.id,
        trigger_source: 'post_created',
        execution_mode: 'opencode',
        status: 'completed',
      });
      await store.updateRun(r.id, { summary: `실행 요약 ${'y'.repeat(800)}` });
    }

    const detail = await store.getPostDetail(post.id);
    if (!detail) throw new Error('상세 없음');
    const compact = compactPostDetailBundle(detail);
    expect(compact.comments).toHaveLength(15);
    expect(compact.total_comments).toBe(25);
    expect(compact.omitted_comments).toBe(10);
    expect(compact.comments[0]?.body_md.length).toBeLessThan(3100);
    expect(compact.runs).toHaveLength(8);
    expect(compact.total_runs).toBe(12);
    expect(compact.omitted_runs).toBe(4);
    expect((compact.runs[0]?.summary ?? '').length).toBeLessThan(500);

    const handler = new BoardMcpHandler(store, {
      agentId: pm.id,
      agentSlug: pm.slug,
      role: 'pm',
      runId: null,
      agentBoardRoot: AGENT_BOARD_ROOT,
    });
    const fullResp = (await handler.callTool('board_read_post', {
      post_id: post.id,
      full: true,
    })) as ReturnType<typeof compactPostDetailBundle>;
    expect(fullResp.comments).toHaveLength(25);
    expect(fullResp.omitted_comments).toBe(0);
    expect(fullResp.runs).toHaveLength(12);
  });
});

describe('OpenCode --worktree=name, 토큰 상한 가드, 타임아웃 및 워크트리 정리', () => {
  test('buildOpenCodeArgs는 --worktree=<name> 결합 문법을 사용한다', () => {
    const args = buildOpenCodeArgs({
      agentSlug: 'worker',
      modelId: DEFAULT_OPENCODE_MODEL,
      worktreeName: 'ab-worker-123456',
    });
    expect(args).toContain('--worktree=ab-worker-123456');
    expect(args).not.toContain('ab-worker-123456');
  });

  test('loadDaemonEnv는 PM·서브태스크 타임아웃(기본 20분)과 토큰 상한(기본 40만)을 파싱한다', () => {
    const defaults = loadDaemonEnv({}, AGENT_BOARD_ROOT);
    expect(defaults.pmRunTimeoutMs).toBe(1_200_000);
    expect(defaults.subtaskRunTimeoutMs).toBe(1_200_000);
    expect(defaults.runMaxTokens).toBe(400_000);

    const withExplicitDefault = loadDaemonEnv(
      { DEFAULT_RUN_TIMEOUT_MS: '600000', RUN_MAX_TOKENS: '0' },
      AGENT_BOARD_ROOT
    );
    expect(withExplicitDefault.pmRunTimeoutMs).toBe(600_000);
    expect(withExplicitDefault.subtaskRunTimeoutMs).toBe(600_000);
    expect(withExplicitDefault.runMaxTokens).toBe(0);

    const custom = loadDaemonEnv(
      { PM_RUN_TIMEOUT_MS: '300000', SUBTASK_RUN_TIMEOUT_MS: '900000', RUN_MAX_TOKENS: '250000' },
      AGENT_BOARD_ROOT
    );
    expect(custom.pmRunTimeoutMs).toBe(300_000);
    expect(custom.subtaskRunTimeoutMs).toBe(900_000);
    expect(custom.runMaxTokens).toBe(250_000);
  });

  test('OpenCodeAdapter는 무료 모델이라도 단일 실행 토큰 상한을 초과하면 도구 루프를 중단한다', async () => {
    const root = mkdtempSync(join(tmpdir(), 'agent-board-oc-tokcap-'));
    try {
      const lines = [
        JSON.stringify({ type: 'step_start', sessionID: 'ses_tok' }),
        JSON.stringify({
          type: 'step_finish',
          sessionID: 'ses_tok',
          part: { reason: 'tool-calls', cost: 0, tokens: { input: 600, output: 100 } },
        }),
        JSON.stringify({
          type: 'step_finish',
          sessionID: 'ses_tok',
          part: { reason: 'tool-calls', cost: 0, tokens: { input: 500, output: 100 } },
        }),
      ];
      const scriptPath = join(root, 'fake-tok.mjs');
      const cmdPath = join(root, 'fake-tok.cmd');
      writeFileSync(
        scriptPath,
        `for (const line of ${JSON.stringify(lines)}) { process.stdout.write(line + "\\n"); }\n`,
        'utf8'
      );
      let bin = scriptPath;
      if (process.platform === 'win32') {
        writeFileSync(cmdPath, `@echo off\r\nbun "${scriptPath}"\r\n`, 'utf8');
        bin = cmdPath;
      }

      const keyRotator = new OpenCodeKeyRotator({
        supabaseUrl: 'https://example.supabase.co',
        serviceRoleKey: 'service-role',
        fetchImpl: (async () =>
          new Response(JSON.stringify([{ api_key: 'key-1' }]), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })) as unknown as typeof fetch,
      });
      const env = loadDaemonEnv({ OPENCODE_BIN: bin }, root);
      const adapter = new OpenCodeAdapter(env, { keyRotator });
      const bundle = {
        agent: {
          id: 'agent-1',
          slug: 'worker',
          display_name: 'Worker',
          role_type: 'subagent',
          specialty_role: 'implementation',
          languages: ['typescript'],
          description: 'Worker',
          system_prompt: 'Worker',
          execution_mode: 'opencode',
          provider_route: 'opencode_direct',
          model_id: DEFAULT_OPENCODE_MODEL,
          fallback_model_id: null,
          reasoning_effort: 'medium',
          max_budget_usd: 0,
          max_turns: 50,
          permission_mode: 'workspace_write',
          allowed_tools: ['read'],
          disallowed_tools: [],
          worktree_policy: 'inherit',
          lifecycle: 'reusable',
          status: 'active',
          created_by: 'system',
          version: 1,
          usage_count: 0,
          last_used_at: null,
          created_at: '2026-01-01T00:00:00.000Z',
          updated_at: '2026-01-01T00:00:00.000Z',
        },
        skills: [],
        mcps: [],
      } as unknown as AgentWithCapabilities;

      const res = await adapter.execute({
        runId: 'run-tok-cap',
        bundle,
        prompt: '작업',
        workingDir: root,
        timeoutMs: 10_000,
        idleTimeoutMs: 0,
        maxTokens: 1_000,
        onEvent: () => {},
      });
      expect(res.success).toBe(false);
      expect(res.errorMessage).toContain('단일 실행 토큰 상한');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test('pruneStaleOpenCodeWorktrees는 오래된 깨끗한 detached OpenCode 워크트리만 안전하게 정리한다', () => {
    const now = 100 * 60 * 60 * 1000;
    const dataDir = 'C:\\repo\\agent-board\\.agent-board\\opencode-data';
    const wtRoot = `${dataDir}\\opencode\\worktree\\9fe054`;
    const porcelain = [
      'worktree C:\\repo',
      'HEAD 1111',
      'branch refs/heads/main',
      '',
      `worktree ${wtRoot}\\old-clean`,
      'HEAD 2222',
      'detached',
      '',
      `worktree ${wtRoot}\\old-dirty`,
      'HEAD 3333',
      'detached',
      '',
      `worktree ${wtRoot}\\recent-clean`,
      'HEAD 4444',
      'detached',
      '',
      `worktree ${wtRoot}\\named-branch`,
      'HEAD 5555',
      'branch refs/heads/feat/keep',
    ].join('\n');

    const removedPaths: string[] = [];
    let pruned = false;
    const result = pruneStaleOpenCodeWorktrees('C:\\repo', dataDir, {
      maxAgeMs: 12 * 60 * 60 * 1000,
      now: () => now,
      listGitWorktrees: () => porcelain,
      getMtimeMs: (p) => (p.includes('recent-clean') ? now - 60_000 : now - 24 * 60 * 60 * 1000),
      getStatusPorcelain: (p) => (p.includes('old-dirty') ? ' M file.ts\n' : ''),
      removeWorktree: (_wd, wt) => {
        removedPaths.push(wt);
        return true;
      },
      pruneGitWorktrees: () => {
        pruned = true;
      },
    });

    expect(result.removed).toEqual([`${wtRoot}\\old-clean`]);
    expect(removedPaths).toEqual([`${wtRoot}\\old-clean`]);
    expect(result.skipped).toBe(3);
    expect(pruned).toBe(true);
  });
});
