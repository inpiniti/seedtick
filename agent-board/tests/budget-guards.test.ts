// budget-guards.test.ts - 예산·턴 상한, 권한 상한, T3 위임 대기 처리 단위/통합 테스트

import { describe, expect, test } from 'bun:test';
import { resolve } from 'node:path';
import { loadDaemonEnv } from '../src/config/env.ts';
import { enforcePermissionCeiling, normalizeToolName } from '../src/domain/agents/AgentFactory.ts';
import { buildClaudeArgs } from '../src/domain/runner/ClaudeDirectAdapter.ts';
import type {
  ExecutionAdapter,
  RunExecutionResult,
} from '../src/domain/runner/ExecutionAdapter.ts';
import {
  RunnerDaemon,
  evaluateBudgetGuard,
  formatUsd,
  startOfLocalDayIso,
} from '../src/domain/runner/RunnerDaemon.ts';
import { mapT3RuntimeMode } from '../src/domain/runner/T3CodeAdapter.ts';
import { InMemoryBoardStore } from './InMemoryBoardStore.ts';

const AGENT_BOARD_ROOT = resolve(import.meta.dir, '..');

async function seedGuardStore(): Promise<{ store: InMemoryBoardStore; pmId: string }> {
  const store = new InMemoryBoardStore();
  await store.upsertWorkspace({
    slug: 'seedtick',
    name: 'Seedtick Monorepo',
    root_path: AGENT_BOARD_ROOT,
  });
  const pm = await store.upsertAgent({
    slug: 'pm-chief',
    display_name: 'PM 총괄 컨트롤러',
    role_type: 'pm',
    specialty_role: 'orchestrator',
    languages: ['typescript'],
    description: '완전 자율 PM',
    system_prompt: 'PM 기본 프롬프트',
    execution_mode: 'claude_direct',
    provider_route: 'ai_gateway',
    model_id: 'sonnet',
    fallback_model_id: 'opus',
    reasoning_effort: 'high',
    max_budget_usd: 5,
    max_turns: 30,
    permission_mode: 'workspace_write',
    allowed_tools: ['Read', 'Grep', 'Glob', 'Edit', 'Write', 'Bash'],
    disallowed_tools: [],
    worktree_policy: 'inherit',
    lifecycle: 'permanent',
    status: 'active',
    created_by: 'system',
  });
  await store.createUpgradeCheck({
    trigger_type: 'manual',
    checked_at: new Date().toISOString(),
    next_check_at: new Date(Date.now() + 14 * 86400 * 1000).toISOString(),
    status: 'no_changes',
    summary: '초기화',
    findings_json: [],
    applied_changes_json: [],
    snapshot_id: null,
    report_post_id: null,
    error_message: null,
  });
  return { store, pmId: pm.id };
}

describe('권한 상한(Permission Ceiling) 및 도구명 정규화', () => {
  test('보안·감사·리뷰 역할은 permission_mode와 무관하게 read_only로 강제된다', () => {
    for (const role of ['Security', 'audit', 'Reviewer', 'code-review']) {
      for (const mode of ['workspace_write', 'full_tools'] as const) {
        const ceiling = enforcePermissionCeiling({
          specialtyRole: role,
          permissionMode: mode,
          allowedTools: ['Read', 'write', 'BASH', 'edit', 'Grep'],
        });
        expect(ceiling.permissionMode).toBe('read_only');
        expect(ceiling.allowedTools.map((t) => t.toLowerCase()).sort()).toEqual(['grep', 'read']);
        expect(ceiling.allowedTools).not.toContain('Write');
        expect(ceiling.allowedTools).not.toContain('Bash');
        expect(ceiling.disallowedTools).toEqual(
          expect.arrayContaining(['Edit', 'Write', 'Bash', 'MultiEdit'])
        );
        expect(ceiling.worktreePolicy).toBe('inherit');
      }
    }
  });

  test('일반 역할은 소문자 도구명을 표준 표기로 정규화하고 요청 권한을 유지한다', () => {
    const ceiling = enforcePermissionCeiling({
      specialtyRole: 'frontend-developer',
      permissionMode: 'workspace_write',
      allowedTools: ['read', 'bash', 'write', 'mcp__agent-board__add_comment'],
    });
    expect(ceiling.permissionMode).toBe('workspace_write');
    expect(ceiling.allowedTools).toEqual([
      'Read',
      'Bash',
      'Write',
      'mcp__agent-board__add_comment',
    ]);
    expect(normalizeToolName('  edit ')).toBe('Edit');
    expect(normalizeToolName('MCP__x__y')).toBe('MCP__x__y');
    expect(normalizeToolName('')).toBe('');
  });
});

describe('Claude/OpenCode/T3 상한 및 권한 매핑', () => {
  test('buildClaudeArgs는 예산·턴 상한을 인자로 전달하고 0/null이면 생략한다', () => {
    const base = {
      prompt: 'hello',
      agentsJsonPath: 'agents.json',
      mcpConfigPath: 'mcp.json',
      agentSlug: 'pm-chief',
      modelId: 'sonnet',
      fallbackModelId: null,
      reasoningEffort: 'high',
      permissionMode: 'workspace_write' as const,
      allowedTools: ['Read'],
      disallowedTools: [],
    };
    const withLimits = buildClaudeArgs({ ...base, maxBudgetUsd: 5, maxTurns: 30 });
    expect(withLimits).toContain('--max-budget-usd');
    expect(withLimits[withLimits.indexOf('--max-budget-usd') + 1]).toBe('5');
    expect(withLimits).toContain('--max-turns');
    expect(withLimits[withLimits.indexOf('--max-turns') + 1]).toBe('30');

    const withoutLimits = buildClaudeArgs({ ...base, maxBudgetUsd: null, maxTurns: null });
    expect(withoutLimits).not.toContain('--max-budget-usd');
    expect(withoutLimits).not.toContain('--max-turns');
  });

  test('T3 runtimeMode는 에이전트 권한 모드에 따라 보수적으로 매핑된다', () => {
    expect(mapT3RuntimeMode('read_only')).toBe('approval-required');
    expect(mapT3RuntimeMode('workspace_write')).toBe('auto-accept-edits');
    expect(mapT3RuntimeMode('full_tools')).toBe('full-access');
    expect(mapT3RuntimeMode(undefined)).toBe('auto-accept-edits');
  });
});

describe('예산 가드 판정', () => {
  test('null/0 설정은 제한 없음으로 통과시킨다', () => {
    expect(
      evaluateBudgetGuard({
        settings: { daily_budget_usd: null, post_budget_usd: null, max_subtask_runs_per_post: 0 },
        dailyCostUsd: 999,
        postCostUsd: 999,
        subtaskRunCount: 999,
      })
    ).toBeNull();
  });

  test('일일·게시글 예산 및 서브태스크 실행 횟수 상한을 각각 판정한다', () => {
    const settings = { daily_budget_usd: 5, post_budget_usd: 2, max_subtask_runs_per_post: 3 };
    expect(
      evaluateBudgetGuard({ settings, dailyCostUsd: 5.2, postCostUsd: 0, subtaskRunCount: 0 })?.kind
    ).toBe('daily_budget');
    expect(
      evaluateBudgetGuard({ settings, dailyCostUsd: 1, postCostUsd: 2.5, subtaskRunCount: 0 })?.kind
    ).toBe('post_budget');
    expect(
      evaluateBudgetGuard({ settings, dailyCostUsd: 1, postCostUsd: 0.5, subtaskRunCount: 3 })?.kind
    ).toBe('subtask_limit');
    expect(
      evaluateBudgetGuard({ settings, dailyCostUsd: 1, postCostUsd: 0.5, subtaskRunCount: 2 })
    ).toBeNull();
  });

  test('금액 표기와 당일 시작 시각을 계산한다', () => {
    expect(formatUsd(0)).toBe('$0');
    expect(formatUsd(1.25)).toBe('$1.25');
    expect(formatUsd(0.0001234)).toBe('$0.0001');
    const start = new Date(startOfLocalDayIso(new Date('2026-12-30T15:00:00')));
    expect(start.getHours()).toBe(0);
    expect(start.getMinutes()).toBe(0);
  });
});

describe('RunnerDaemon 예산 차단 및 T3 위임 대기', () => {
  test('일일 예산 초과 시 PM 자동 디스패치를 막고 게시글에 안내 댓글을 남긴다', async () => {
    const { store, pmId } = await seedGuardStore();
    await store.updateSystemSettings({ daily_budget_usd: 1 });
    const existing = await store.createPost({ title: '기존 비용 글', body_md: '비용 누적용' });
    await store.createRun({
      post_id: existing.id,
      agent_id: pmId,
      runner_key: 'local-desktop-main',
      trigger_source: 'post_created',
      execution_mode: 'claude_direct',
      status: 'completed',
    });
    const created = store.runs.values().next().value;
    if (created) created.cost_usd = 1.5;

    let executed = 0;
    const fakeAdapter: ExecutionAdapter = {
      mode: 'claude_direct',
      isAvailable: async () => true,
      execute: async (): Promise<RunExecutionResult> => {
        executed += 1;
        return {
          success: true,
          executionMode: 'claude_direct',
          finalText: '실행됨',
          inputTokens: 0,
          outputTokens: 0,
          costUsd: 0,
        };
      },
    };
    const env = loadDaemonEnv({ PM_RADAR_ENABLED: 'false' }, AGENT_BOARD_ROOT);
    const daemon = new RunnerDaemon(env, store, { claudeAdapter: fakeAdapter });

    const post = await store.createPost({ title: '예산 차단 글', body_md: '실행되면 안 됨' });
    await daemon.tick();
    await new Promise((r) => setTimeout(r, 30));

    expect(executed).toBe(0);
    const detail = await store.getPostDetail(post.id);
    expect(detail?.comments.some((c) => c.body_md.includes('일일 예산 상한'))).toBe(true);
    expect(detail?.runs.length).toBe(0);
  });

  test('T3처럼 위임 접수만 반환한 런은 완료로 승격하지 않고 비용 미집계를 남긴다', async () => {
    const { store } = await seedGuardStore();
    const pendingAdapter: ExecutionAdapter = {
      mode: 'claude_direct',
      isAvailable: async () => true,
      execute: async (): Promise<RunExecutionResult> => ({
        success: true,
        pending: true,
        usageTracked: false,
        executionMode: 't3_code',
        t3ThreadId: 'thr-123',
        modelUsed: 'sonnet',
        finalText: 'T3 Code 스레드(thr-123)에 작업을 위임했어요.',
        inputTokens: 0,
        outputTokens: 0,
        costUsd: 0,
      }),
    };
    const env = loadDaemonEnv({}, AGENT_BOARD_ROOT);
    const daemon = new RunnerDaemon(env, store, { claudeAdapter: pendingAdapter });

    const post = await store.createPost({ title: 'T3 위임 글', body_md: '위임 테스트' });
    const detailBefore = await store.getPostDetail(post.id);
    expect(detailBefore).not.toBeNull();
    if (!detailBefore) return;
    const run = await daemon.dispatchPostToPm(detailBefore.post, 'post_created');
    expect(run).not.toBeNull();
    if (!run) return;

    const detail = await store.getPostDetail(post.id);
    expect(detail?.post.status).not.toBe('done');
    expect(detail?.post.t3_thread_id).toBe('thr-123');
    const latestRun = detail?.runs.find((r) => r.id === run.id);
    expect(latestRun?.status).toBe('running');
    expect(latestRun?.finished_at).toBeNull();
    expect(latestRun?.summary).toContain('위임 접수(완료 대기)');
    expect(latestRun?.summary).toContain('토큰·비용 미집계');
    const hasDelegationNote = detail?.comments.some(
      (c) => c.comment_kind === 'status_update' && c.body_md.includes('thr-123')
    );
    expect(hasDelegationNote).toBe(true);
  });
});
