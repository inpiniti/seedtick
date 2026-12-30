// verifier.test.ts - 하네스 검증 증거 수집(Verifier), 독립 리뷰 게이트(ReviewGate), 데몬 승격/리뷰 흐름 테스트

import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadDaemonEnv } from '../src/config/env.ts';
import { SupabaseStore } from '../src/domain/db/SupabaseStore.ts';
import {
  type ExecutionAdapter,
  resolveWorktreeDir,
  withExecutedWorkingDir,
} from '../src/domain/runner/ExecutionAdapter.ts';
import { decideAutoCompletion } from '../src/domain/runner/ReviewGate.ts';
import {
  RunnerDaemon,
  buildPmPrompt,
  buildSubtaskPrompt,
} from '../src/domain/runner/RunnerDaemon.ts';
import {
  type ShellCommandResult,
  buildTaskResultSummary,
  collectTaskVerification,
  decideTaskVerificationOutcome,
  parseGitStatusPorcelain,
  parseVerifyCommands,
  summarizeVerification,
} from '../src/domain/runner/Verifier.ts';
import type { AgentProfile, BoardTask, TaskVerificationEvidence } from '../src/domain/types.ts';
import { BoardMcpHandler } from '../src/mcp/server.ts';
import { summarizeTaskVerification } from '../web/src/verificationSummary.ts';
import { InMemoryBoardStore } from './InMemoryBoardStore.ts';

const AGENT_BOARD_ROOT = resolve(import.meta.dir, '..');
const WORKSPACE_ROOT = resolve(AGENT_BOARD_ROOT, '..');

function okResult(overrides: Partial<ShellCommandResult> = {}): ShellCommandResult {
  return { exitCode: 0, output: '', timedOut: false, durationMs: 1, ...overrides };
}

function stubRunner(
  handlers: Record<string, ShellCommandResult | (() => ShellCommandResult)>,
  fallback: ShellCommandResult = okResult()
): (command: string) => Promise<ShellCommandResult> {
  return async (command: string) => {
    const handler = handlers[command];
    if (typeof handler === 'function') return handler();
    return handler ?? fallback;
  };
}

function makeEvidence(overrides: Partial<TaskVerificationEvidence> = {}): TaskVerificationEvidence {
  return {
    version: 1,
    collectedAt: '2026-01-01T00:00:00.000Z',
    workspaceDir: 'seedtick',
    gitAvailable: true,
    changedFiles: [],
    diffStat: '',
    commands: [],
    errors: [],
    outcome: 'no_commands',
    ...overrides,
  };
}

async function seedBoardStore(): Promise<{
  store: InMemoryBoardStore;
  pm: AgentProfile;
  writer: AgentProfile;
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
    description: '테스트용',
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
  const writer = await store.upsertAgent({
    ...base,
    slug: 'ts-writer',
    display_name: 'TS 개발자',
    role_type: 'subagent',
    specialty_role: 'implementation',
    permission_mode: 'workspace_write',
  });
  const reviewer = await store.upsertAgent({
    ...base,
    slug: 'code-reviewer',
    display_name: '독립 리뷰어',
    role_type: 'subagent',
    specialty_role: 'review',
    permission_mode: 'read_only',
  });
  return { store, pm, writer, reviewer };
}

const successAdapter: ExecutionAdapter = {
  mode: 'claude_direct',
  isAvailable: async () => true,
  execute: async () => ({
    success: true,
    executionMode: 'claude_direct',
    modelUsed: 'sonnet',
    finalText: '서브태스크 작업을 마쳤어요.',
    inputTokens: 5,
    outputTokens: 5,
    costUsd: 0.001,
  }),
};

describe('Verifier 순수 함수 (검증 명령 파싱·git 증거·판정)', () => {
  test('parseVerifyCommands는 줄바꿈/;; 구분과 주석·공백을 정리한다', () => {
    expect(parseVerifyCommands(undefined)).toEqual([]);
    expect(parseVerifyCommands('   ')).toEqual([]);
    expect(parseVerifyCommands('bun run typecheck\nbun test')).toEqual([
      'bun run typecheck',
      'bun test',
    ]);
    expect(parseVerifyCommands('bun run typecheck && bun test ;; bun run lint')).toEqual([
      'bun run typecheck && bun test',
      'bun run lint',
    ]);
    expect(parseVerifyCommands('# 주석\n\nbun test')).toEqual(['bun test']);
  });

  test('parseGitStatusPorcelain은 수정·미추적·rename 경로를 추출한다', () => {
    const output = [
      ' M agent-board/src/a.ts',
      '?? agent-board/new.ts',
      'R  old.ts -> new.ts',
      '',
    ].join('\n');
    expect(parseGitStatusPorcelain(output)).toEqual([
      'agent-board/src/a.ts',
      'agent-board/new.ts',
      'new.ts',
    ]);
  });

  test('collectTaskVerification은 변경 파일·diffstat·명령 결과를 수집하고 통과를 판정한다', async () => {
    const evidence = await collectTaskVerification({
      workingDir: 'seedtick',
      commands: ['bun run typecheck', 'bun test'],
      runCommand: stubRunner({
        'git status --porcelain': okResult({ output: ' M a.ts\n?? b.ts\n' }),
        'git diff HEAD --stat': okResult({ output: ' 2 files changed, 3 insertions(+)' }),
        'bun run typecheck': okResult({ output: 'ok' }),
        'bun test': okResult({ output: '3 pass' }),
      }),
    });
    expect(evidence.gitAvailable).toBe(true);
    expect(evidence.changedFiles).toEqual(['a.ts', 'b.ts']);
    expect(evidence.diffStat).toContain('2 files changed');
    expect(evidence.commands).toHaveLength(2);
    expect(evidence.outcome).toBe('passed');
    expect(decideTaskVerificationOutcome(evidence)).toEqual({
      status: 'done',
      reason: '검증 명령 통과',
    });
  });

  test('검증 명령이 하나라도 실패하면 failed로 판정하고 사유에 명령을 남긴다', async () => {
    const evidence = await collectTaskVerification({
      workingDir: 'seedtick',
      commands: ['bun run typecheck', 'bun test'],
      runCommand: stubRunner({
        'git status --porcelain': okResult({ output: '' }),
        'git diff HEAD --stat': okResult({ output: '' }),
        'bun run typecheck': okResult({ output: 'type ok' }),
        'bun test': okResult({ exitCode: 1, output: '1 fail' }),
      }),
    });
    expect(evidence.outcome).toBe('failed');
    const decision = decideTaskVerificationOutcome(evidence);
    expect(decision.status).toBe('failed');
    expect(decision.reason).toContain('bun test');
    expect(evidence.commands[1]?.passed).toBe(false);
  });

  test('검증 명령 미설정 시 조용히 통과하지 않고 no_commands 사유를 남긴다', async () => {
    const evidence = await collectTaskVerification({
      workingDir: 'seedtick',
      commands: [],
      runCommand: stubRunner({
        'git status --porcelain': okResult({ output: '' }),
        'git diff HEAD --stat': okResult({ output: '' }),
      }),
    });
    expect(evidence.outcome).toBe('no_commands');
    const decision = decideTaskVerificationOutcome(evidence);
    expect(decision.status).toBe('done');
    expect(decision.reason).toContain('검증 명령 미설정');
    expect(summarizeVerification(evidence)).toContain('검증 명령: 미설정');
  });

  test('git 증거 수집이 불가능해도 오류를 명시적으로 기록한다', async () => {
    const evidence = await collectTaskVerification({
      workingDir: 'seedtick',
      commands: ['bun test'],
      runCommand: stubRunner({
        'git status --porcelain': okResult({ exitCode: 128, output: 'not a git repository' }),
        'bun test': okResult({ output: 'pass' }),
      }),
    });
    expect(evidence.gitAvailable).toBe(false);
    expect(evidence.errors.length).toBeGreaterThan(0);
    expect(evidence.outcome).toBe('passed');
    const decision = decideTaskVerificationOutcome(evidence);
    expect(decision.status).toBe('done');
    expect(decision.reason).toContain('git 변경 증거 수집 불가');
    expect(summarizeVerification(evidence)).toContain('git 증거 수집 불가');
  });

  test('명령 실행기가 예외를 던지면 해당 명령을 실패로 기록한다', async () => {
    const evidence = await collectTaskVerification({
      workingDir: 'seedtick',
      commands: ['bun test'],
      runCommand: async (command: string) => {
        if (command === 'bun test') throw new Error('spawn 실패');
        return okResult({ output: '' });
      },
    });
    expect(evidence.outcome).toBe('failed');
    expect(evidence.commands[0]?.passed).toBe(false);
    expect(evidence.commands[0]?.outputTail).toContain('spawn 실패');
  });

  test('buildTaskResultSummary는 본문과 검증 증거 요약을 함께 남긴다', () => {
    const evidence = makeEvidence({
      outcome: 'failed',
      commands: [
        {
          command: 'bun test',
          exitCode: 1,
          passed: false,
          timedOut: false,
          durationMs: 5,
          outputTail: 'fail',
        },
      ],
    });
    const summary = buildTaskResultSummary('작업 완료', evidence);
    expect(summary).toContain('작업 완료');
    expect(summary).toContain('하네스 검증 증거');
    expect(summary).toContain('[FAIL]');
    expect(buildTaskResultSummary('', null)).toBe('');
  });

  test('웹 UI용 summarizeTaskVerification은 배지 요약을 만든다', () => {
    expect(summarizeTaskVerification(null)).toBeNull();
    const passed = summarizeTaskVerification(
      makeEvidence({
        outcome: 'passed',
        changedFiles: ['a.ts', 'b.ts'],
        commands: [
          {
            command: 'bun test',
            exitCode: 0,
            passed: true,
            timedOut: false,
            durationMs: 1,
            outputTail: '',
          },
        ],
      })
    );
    expect(passed).toEqual({ label: '검증 1/1 통과 · 변경 파일 2개', tone: 'passed' });
    const unset = summarizeTaskVerification(makeEvidence({ outcome: 'no_commands' }));
    expect(unset?.label).toContain('검증 명령 미설정');
    expect(unset?.tone).toBe('unverified');
  });
});

describe('ReviewGate 자동 완료/리뷰 전환 판정', () => {
  const agent = (permission_mode: AgentProfile['permission_mode'], specialty_role: string) =>
    ({ permission_mode, specialty_role, slug: specialty_role }) as AgentProfile;
  const task = (overrides: Partial<BoardTask>): BoardTask => ({
    id: 't1',
    post_id: 'p1',
    parent_task_id: null,
    title: '작업',
    description_md: '',
    status: 'done',
    assigned_agent_id: 'a1',
    depends_on: [],
    execution_mode: 'claude_direct',
    worktree_branch: null,
    t3_thread_id: null,
    result_summary: null,
    verification_json: null,
    order_index: 0,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    ...overrides,
  });

  test('코드 변경 태스크가 없으면 기존처럼 done', () => {
    const agents = new Map([['a1', agent('read_only', 'analysis')]]);
    const decision = decideAutoCompletion({
      postStatus: 'in_progress',
      tasks: [task({})],
      agentById: agents,
      lastClosingKind: 'result',
    });
    expect(decision.action).toBe('done');
  });

  test('write 권한 태스크가 완료되고 리뷰 태스크가 없으면 review로 전환한다', () => {
    const agents = new Map([['a1', agent('workspace_write', 'implementation')]]);
    const decision = decideAutoCompletion({
      postStatus: 'in_progress',
      tasks: [task({})],
      agentById: agents,
      lastClosingKind: 'result',
    });
    expect(decision.action).toBe('review');
  });

  test('read_only reviewer의 리뷰 태스크가 done이면 done', () => {
    const agents = new Map<string, AgentProfile>([
      ['a1', agent('workspace_write', 'implementation')],
      ['a2', agent('read_only', 'review')],
    ]);
    const decision = decideAutoCompletion({
      postStatus: 'in_progress',
      tasks: [task({}), task({ id: 't2', assigned_agent_id: 'a2', title: '독립 리뷰' })],
      agentById: agents,
      lastClosingKind: 'result',
    });
    expect(decision.action).toBe('done');
  });

  test('read_only 분석 태스크는 리뷰 태스크로 인정하지 않는다', () => {
    const agents = new Map<string, AgentProfile>([
      ['a1', agent('workspace_write', 'implementation')],
      ['a2', agent('read_only', 'analysis')],
    ]);
    const decision = decideAutoCompletion({
      postStatus: 'in_progress',
      tasks: [task({}), task({ id: 't2', assigned_agent_id: 'a2', title: '로그 조사' })],
      agentById: agents,
      lastClosingKind: 'result',
    });
    expect(decision.action).toBe('review');
  });

  test('담당 에이전트를 알 수 없는 태스크는 보수적으로 코드 변경 태스크로 취급한다', () => {
    expect(
      decideAutoCompletion({
        postStatus: 'in_progress',
        tasks: [task({ assigned_agent_id: 'unknown-agent' })],
        agentById: new Map(),
        lastClosingKind: 'result',
      }).action
    ).toBe('review');
  });

  test('이미 review 상태인데 유효한 리뷰 태스크가 없으면 조용히 done으로 닫지 않고 needs_human으로 남긴다', () => {
    const agents = new Map([['a1', agent('workspace_write', 'implementation')]]);
    const decision = decideAutoCompletion({
      postStatus: 'review',
      tasks: [task({})],
      agentById: agents,
      lastClosingKind: 'result',
    });
    expect(decision.action).toBe('needs_human');
    expect(decision.reason).toContain('독립 리뷰');
  });

  test('마지막 종결 댓글이 result가 아니면 대기한다', () => {
    const agents = new Map([['a1', agent('workspace_write', 'implementation')]]);
    expect(
      decideAutoCompletion({
        postStatus: 'in_progress',
        tasks: [task({})],
        agentById: agents,
        lastClosingKind: 'question',
      }).action
    ).toBe('wait');
  });

  test('쓰기 태스크 완료 전에 만들어진 리뷰 태스크나 같은 에이전트가 수행한 리뷰는 인정하지 않는다', () => {
    const agents = new Map<string, AgentProfile>([
      ['a1', agent('workspace_write', 'implementation')],
      ['a2', agent('read_only', 'review')],
    ]);
    // 쓰기 태스크가 02:00에 완료됐는데 리뷰 태스크는 01:00에 생성·완료됨 → 무효
    const staleReview = task({
      id: 't2',
      assigned_agent_id: 'a2',
      title: '독립 리뷰',
      created_at: '2026-01-01T01:00:00.000Z',
      updated_at: '2026-01-01T01:00:00.000Z',
    });
    const writeTask = task({
      updated_at: '2026-01-01T02:00:00.000Z',
      created_at: '2026-01-01T00:00:00.000Z',
    });
    expect(
      decideAutoCompletion({
        postStatus: 'review',
        tasks: [writeTask, staleReview],
        agentById: agents,
        lastClosingKind: 'result',
      }).action
    ).toBe('needs_human');

    // 쓰기 담당 에이전트가 직접 수행한 "리뷰" 태스크도 독립성이 없어 무효
    const selfReview = task({
      id: 't3',
      assigned_agent_id: 'a1',
      title: '셀프 리뷰',
      created_at: '2026-01-01T03:00:00.000Z',
      updated_at: '2026-01-01T03:00:00.000Z',
    });
    expect(
      decideAutoCompletion({
        postStatus: 'review',
        tasks: [writeTask, selfReview],
        agentById: agents,
        lastClosingKind: 'result',
      }).action
    ).toBe('needs_human');
  });
});

describe('RunnerDaemon 하네스 검증 증거 + 리뷰 게이트 통합', () => {
  const env = loadDaemonEnv({}, AGENT_BOARD_ROOT);

  test('검증 명령 실패 시 태스크를 failed로 강등하고 증거를 기록한다', async () => {
    const { store, writer } = await seedBoardStore();
    const daemon = new RunnerDaemon(env, store, {
      claudeAdapter: successAdapter,
      ackFallbackDelayMs: 0,
      verifyCommands: ['bun run typecheck', 'bun test'],
      verificationRunner: stubRunner({
        'git status --porcelain': okResult({ output: ' M src/a.ts\n' }),
        'git diff HEAD --stat': okResult({ output: ' 1 file changed, 1 insertion(+)' }),
        'bun run typecheck': okResult({ output: 'ok' }),
        'bun test': okResult({ exitCode: 1, output: '1 fail' }),
      }),
    });

    const post = await store.createPost({ title: '검증 실패', body_md: '확인' });
    await store.updatePost(post.id, { status: 'in_progress' });
    const [task] = await store.createTasks([
      {
        post_id: post.id,
        title: '구현 태스크',
        description_md: '작업',
        assigned_agent_id: writer.id,
      },
    ]);
    if (!task) throw new Error('태스크 생성 실패');
    await store.addComment({
      post_id: post.id,
      author_type: 'agent',
      author_name: writer.slug,
      comment_kind: 'result',
      body_md: '작업을 마쳤어요.',
    });
    const run = await store.createRun({
      post_id: post.id,
      task_id: task.id,
      agent_id: writer.id,
      trigger_source: 'pm_dispatch',
      execution_mode: 'claude_direct',
      status: 'queued',
    });
    await daemon.executeQueuedSubtaskRun(run);

    const detail = await store.getPostDetail(post.id);
    const savedTask = detail?.tasks[0];
    expect(savedTask?.status).toBe('failed');
    expect(savedTask?.verification_json?.outcome).toBe('failed');
    expect(savedTask?.verification_json?.changedFiles).toEqual(['src/a.ts']);
    expect(savedTask?.verification_json?.commands).toHaveLength(2);
    expect(savedTask?.result_summary).toContain('하네스 검증 증거');
    expect(savedTask?.result_summary).toContain('[FAIL] `bun test`');
    // 검증 실패 태스크가 있으므로 게시글은 자동 완료되지 않는다.
    expect(detail?.post.status).toBe('in_progress');
  });

  test('검증 명령 통과 시 done으로 승격하고 증거를 저장한다(코드 변경 태스크 없음)', async () => {
    const { store, writer, reviewer } = await seedBoardStore();
    const daemon = new RunnerDaemon(env, store, {
      claudeAdapter: successAdapter,
      ackFallbackDelayMs: 0,
      verifyCommands: ['bun test'],
      verificationRunner: stubRunner({
        'git status --porcelain': okResult({ output: '?? new.ts\n' }),
        'git diff HEAD --stat': okResult({ output: ' 1 file changed' }),
        'bun test': okResult({ output: '3 pass' }),
      }),
    });

    const post = await store.createPost({ title: '검증 통과', body_md: '확인' });
    await store.updatePost(post.id, { status: 'in_progress' });
    // read_only 에이전트 담당(코드 변경 판정 대상 아님) 태스크
    const [task] = await store.createTasks([
      {
        post_id: post.id,
        title: '분석 태스크',
        description_md: '조사',
        assigned_agent_id: reviewer.id,
      },
    ]);
    if (!task) throw new Error('태스크 생성 실패');
    await store.addComment({
      post_id: post.id,
      author_type: 'agent',
      author_name: writer.slug,
      comment_kind: 'result',
      body_md: '조사를 마쳤어요.',
    });
    const run = await store.createRun({
      post_id: post.id,
      task_id: task.id,
      agent_id: writer.id,
      trigger_source: 'pm_dispatch',
      execution_mode: 'claude_direct',
      status: 'queued',
    });
    await daemon.executeQueuedSubtaskRun(run);

    const detail = await store.getPostDetail(post.id);
    expect(detail?.tasks[0]?.status).toBe('done');
    expect(detail?.tasks[0]?.verification_json?.outcome).toBe('passed');
    expect(detail?.tasks[0]?.verification_json?.changedFiles).toEqual(['new.ts']);
    expect(detail?.post.status).toBe('done');
  });

  test('검증 명령이 미설정이면 done 사유 요약에 미실행을 명시한다', async () => {
    const { store, writer } = await seedBoardStore();
    const daemon = new RunnerDaemon(env, store, {
      claudeAdapter: successAdapter,
      ackFallbackDelayMs: 0,
      verifyCommands: [],
      verificationRunner: stubRunner({
        'git status --porcelain': okResult({ output: '' }),
        'git diff HEAD --stat': okResult({ output: '' }),
      }),
    });

    const post = await store.createPost({ title: '검증 미설정', body_md: '확인' });
    await store.updatePost(post.id, { status: 'in_progress' });
    const [task] = await store.createTasks([
      { post_id: post.id, title: '분석 태스크', description_md: '조사' },
    ]);
    if (!task) throw new Error('태스크 생성 실패');
    await store.addComment({
      post_id: post.id,
      author_type: 'agent',
      author_name: writer.slug,
      comment_kind: 'result',
      body_md: '완료',
    });
    const run = await store.createRun({
      post_id: post.id,
      task_id: task.id,
      agent_id: writer.id,
      trigger_source: 'pm_dispatch',
      execution_mode: 'claude_direct',
      status: 'queued',
    });
    await daemon.executeQueuedSubtaskRun(run);

    const detail = await store.getPostDetail(post.id);
    expect(detail?.tasks[0]?.status).toBe('done');
    expect(detail?.tasks[0]?.verification_json?.outcome).toBe('no_commands');
    expect(detail?.tasks[0]?.result_summary).toContain('검증 명령: 미설정');
    expect(detail?.tasks[0]?.result_summary).toContain('자동 검증 미실행');
  });

  test('코드 변경 태스크가 모두 완료되면 게시글을 곧바로 done이 아니라 review로 둔다', async () => {
    const { store, writer } = await seedBoardStore();
    const daemon = new RunnerDaemon(env, store, {
      claudeAdapter: successAdapter,
      ackFallbackDelayMs: 0,
      verifyCommands: [],
      verificationRunner: stubRunner({
        'git status --porcelain': okResult({ output: ' M src/a.ts\n' }),
        'git diff HEAD --stat': okResult({ output: ' 1 file changed' }),
      }),
    });

    const post = await store.createPost({ title: '리뷰 게이트', body_md: '확인' });
    await store.updatePost(post.id, { status: 'in_progress' });
    const [task] = await store.createTasks([
      {
        post_id: post.id,
        title: '구현 태스크',
        description_md: '코드 수정',
        assigned_agent_id: writer.id,
      },
    ]);
    if (!task) throw new Error('태스크 생성 실패');
    await store.addComment({
      post_id: post.id,
      author_type: 'agent',
      author_name: writer.slug,
      comment_kind: 'result',
      body_md: '구현 완료',
    });
    const run = await store.createRun({
      post_id: post.id,
      task_id: task.id,
      agent_id: writer.id,
      trigger_source: 'pm_dispatch',
      execution_mode: 'claude_direct',
      status: 'queued',
    });
    await daemon.executeQueuedSubtaskRun(run);

    const detail = await store.getPostDetail(post.id);
    expect(detail?.tasks[0]?.status).toBe('done');
    expect(detail?.post.status).toBe('review');
    const lastComment = detail?.comments[detail.comments.length - 1];
    expect(lastComment?.comment_kind).toBe('status_update');
    expect(lastComment?.body_md).toContain('독립 리뷰 게이트');
  });

  test('독립 리뷰 태스크까지 done이면 게시글을 done으로 전환한다', async () => {
    const { store, writer, reviewer } = await seedBoardStore();
    const daemon = new RunnerDaemon(env, store, {
      claudeAdapter: successAdapter,
      ackFallbackDelayMs: 0,
      verifyCommands: [],
      verificationRunner: stubRunner({
        'git status --porcelain': okResult({ output: '' }),
        'git diff HEAD --stat': okResult({ output: '' }),
      }),
    });

    const post = await store.createPost({ title: '리뷰 완료', body_md: '확인' });
    await store.updatePost(post.id, { status: 'in_progress' });
    const [writeTask] = await store.createTasks([
      {
        post_id: post.id,
        title: '구현 태스크',
        description_md: '코드 수정',
        assigned_agent_id: writer.id,
      },
    ]);
    if (!writeTask) throw new Error('태스크 생성 실패');
    await store.updateTask(writeTask.id, { status: 'done' });
    // 독립 리뷰 태스크는 쓰기 태스크 완료 이후에 생성한다.
    const [reviewTask] = await store.createTasks([
      {
        post_id: post.id,
        title: '독립 리뷰',
        description_md: '변경 diff 리뷰',
        assigned_agent_id: reviewer.id,
      },
    ]);
    if (!reviewTask) throw new Error('리뷰 태스크 생성 실패');
    await store.addComment({
      post_id: post.id,
      author_type: 'agent',
      author_name: reviewer.slug,
      comment_kind: 'result',
      body_md: '리뷰를 통과했어요.',
    });
    const run = await store.createRun({
      post_id: post.id,
      task_id: reviewTask.id,
      agent_id: reviewer.id,
      trigger_source: 'pm_dispatch',
      execution_mode: 'claude_direct',
      status: 'queued',
    });
    await daemon.executeQueuedSubtaskRun(run);

    const detail = await store.getPostDetail(post.id);
    expect(detail?.tasks.every((t) => t.status === 'done')).toBe(true);
    expect(detail?.post.status).toBe('done');
  });

  test('review 상태에서 PM이 리뷰 태스크 없이 결과 보고로 종료해도 조용히 done으로 닫지 않고 needs_human으로 남긴다', async () => {
    const { store, pm, writer } = await seedBoardStore();
    const pmAdapter: ExecutionAdapter = {
      mode: 'claude_direct',
      isAvailable: async () => true,
      execute: async (req) => {
        if (req.postId) {
          await store.addComment({
            post_id: req.postId,
            author_type: 'agent',
            author_name: pm.slug,
            author_agent_id: pm.id,
            comment_kind: 'result',
            body_md: '리뷰 없이 최종 보고합니다.',
          });
        }
        return {
          success: true,
          executionMode: 'claude_direct',
          modelUsed: 'sonnet',
          finalText: '최종 보고',
          inputTokens: 1,
          outputTokens: 1,
          costUsd: 0,
        };
      },
    };
    const daemon = new RunnerDaemon(env, store, {
      claudeAdapter: pmAdapter,
      ackFallbackDelayMs: 0,
      verifyCommands: [],
      verificationRunner: stubRunner({}),
    });

    const post = await store.createPost({ title: '리뷰 폴백', body_md: '확인' });
    await store.updatePost(post.id, { status: 'review' });
    const [task] = await store.createTasks([
      {
        post_id: post.id,
        title: '구현 태스크',
        description_md: '코드 수정',
        assigned_agent_id: writer.id,
      },
    ]);
    if (!task) throw new Error('태스크 생성 실패');
    await store.updateTask(task.id, { status: 'done' });

    const refreshed = await store.getPostDetail(post.id);
    if (!refreshed) throw new Error('게시글 상세 없음');
    await daemon.dispatchPostToPm(refreshed.post, 'command');
    const detail = await store.getPostDetail(post.id);
    expect(detail?.post.status).toBe('needs_human');
    const lastComment = detail?.comments[detail.comments.length - 1];
    expect(lastComment?.comment_kind).toBe('question');
    expect(lastComment?.body_md).toContain('독립 리뷰');
  });
});

describe('프롬프트·스키마·MCP 검증 증거 노출', () => {
  test('PM/서브태스크 프롬프트에 검증 증거와 독립 리뷰 게이트 규칙이 포함된다', async () => {
    const { store } = await seedBoardStore();
    const post = await store.createPost({ title: '프롬프트 확인', body_md: '본문' });
    const [task] = await store.createTasks([
      { post_id: post.id, title: '태스크', description_md: '지시' },
    ]);
    if (!task) throw new Error('태스크 생성 실패');
    const detail = await store.getPostDetail(post.id);
    if (!detail) throw new Error('상세 없음');
    const pmAgent = await store.getAgentBySlug('pm-chief');
    if (!pmAgent) throw new Error('PM 없음');

    const pmPrompt = buildPmPrompt(detail);
    expect(pmPrompt).toContain('검증 증거 기반 완료');
    expect(pmPrompt).toContain('독립 리뷰 게이트');
    expect(pmPrompt).toContain('verification_json');

    const subtaskPrompt = buildSubtaskPrompt(detail, task.id, pmAgent);
    expect(subtaskPrompt).toContain('verification_json');
    expect(subtaskPrompt).toContain('AGENT_BOARD_VERIFY_COMMANDS');
  });

  test('스키마·마이그레이션 SQL에 verification_json 컬럼이 반영되어 있다', () => {
    const schema = readFileSync(resolve(AGENT_BOARD_ROOT, 'supabase/schema.sql'), 'utf8');
    expect(schema).toContain('verification_json jsonb');
    const migration = readFileSync(
      resolve(AGENT_BOARD_ROOT, 'supabase/migrations/20261230_add_task_verification.sql'),
      'utf8'
    );
    expect(migration).toContain('verification_json jsonb');
    expect(migration.toLowerCase()).toContain('if not exists');
  });

  test('loadDaemonEnv는 AGENT_BOARD_VERIFY_COMMANDS를 파싱한다', () => {
    const env = loadDaemonEnv(
      { AGENT_BOARD_VERIFY_COMMANDS: 'bun run typecheck\nbun test' },
      AGENT_BOARD_ROOT
    );
    expect(env.verifyCommands).toEqual(['bun run typecheck', 'bun test']);
    expect(loadDaemonEnv({}, AGENT_BOARD_ROOT).verifyCommands).toEqual([]);
  });

  test('SupabaseStore updateTask는 verification_json 컬럼 미적용(PGRST204/42703) 시 증거 없이 폴백한다', async () => {
    let attempts = 0;
    const seenBodies: Array<Record<string, unknown>> = [];
    const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const method = (init?.method ?? 'GET').toUpperCase();
      if (method === 'PATCH' && url.includes('/rest/v1/ab_tasks')) {
        attempts += 1;
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        seenBodies.push(body);
        if ('verification_json' in body) {
          return new Response(
            JSON.stringify({
              code: 'PGRST204',
              message:
                "Could not find the 'verification_json' column of 'ab_tasks' in the schema cache",
            }),
            { status: 400, headers: { 'content-type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            id: 'task-1',
            post_id: 'post-1',
            title: '태스크',
            description_md: '',
            status: 'done',
            assigned_agent_id: null,
            depends_on: [],
            execution_mode: 'claude_direct',
            worktree_branch: null,
            t3_thread_id: null,
            result_summary: '완료',
            order_index: 0,
            created_at: '2026-01-01T00:00:00.000Z',
            updated_at: '2026-01-01T00:00:00.000Z',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify(null), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as unknown as typeof fetch;

    const store = new SupabaseStore('https://demo.supabase.co', 'test-key', {
      fetchImpl: fakeFetch,
    });
    const updated = await store.updateTask('task-1', {
      status: 'done',
      result_summary: '완료',
      verification_json: makeEvidence({ outcome: 'passed' }),
    });
    expect(attempts).toBe(2);
    expect(seenBodies[0]).toHaveProperty('verification_json');
    expect(seenBodies[1]).not.toHaveProperty('verification_json');
    expect(updated.status).toBe('done');
    expect(updated.verification_json).toBeNull();
  });

  test('MCP board_update_task는 verification_json을 저장·마스킹하고 board_read_post 응답에 노출한다', async () => {
    const { store, writer } = await seedBoardStore();
    const post = await store.createPost({ title: 'MCP 증거', body_md: '본문' });
    const [task] = await store.createTasks([
      { post_id: post.id, title: '태스크', description_md: '지시' },
    ]);
    if (!task) throw new Error('태스크 생성 실패');

    const handler = new BoardMcpHandler(store, {
      agentId: writer.id,
      agentSlug: writer.slug,
      role: 'subagent',
      runId: null,
      agentBoardRoot: AGENT_BOARD_ROOT,
      workspaceRoot: WORKSPACE_ROOT,
    });

    const syntheticKey = ['sk', 'ant', 'secretvalue12345678901234'].join('-');
    await handler.callTool('board_update_task', {
      task_id: task.id,
      status: 'done',
      result_summary: '완료',
      verification_json: {
        outcome: 'passed',
        changedFiles: ['src/a.ts'],
        commands: [{ command: 'bun test', passed: true, exitCode: 0 }],
        errors: [],
        note: `token=${syntheticKey}`,
      },
    });

    const detail = (await handler.callTool('board_read_post', {
      post_id: post.id,
    })) as { tasks: BoardTask[] };
    const saved = detail.tasks[0];
    expect(saved?.verification_json).toBeTruthy();
    expect(saved?.verification_json?.outcome).toBe('passed');
    expect(JSON.stringify(saved?.verification_json)).not.toContain(syntheticKey);
  });
});

describe('P1-1 워크트리 실행 디렉터리 해석 및 검증 증거', () => {
  const env = loadDaemonEnv({}, AGENT_BOARD_ROOT);
  const baseResult = {
    success: true,
    executionMode: 'claude_direct' as const,
    modelUsed: 'sonnet',
    finalText: '',
    inputTokens: 0,
    outputTokens: 0,
    costUsd: 0,
  };

  test('resolveWorktreeDir는 git worktree 목록·규약 경로에서 워크트리를 찾고 없으면 null을 돌려준다', () => {
    const porcelain = [
      'worktree C:\\repo\\main',
      'HEAD abc123',
      '',
      'worktree C:\\repo\\.claude\\worktrees\\ab-impl-123456',
      'HEAD def456',
    ].join('\n');
    const fromGit = resolveWorktreeDir('C:\\repo\\main', 'ab-impl-123456', {
      listGitWorktrees: () => porcelain,
      exists: (p) => p.toLowerCase().replace(/\\/g, '/').endsWith('ab-impl-123456'),
    });
    expect(fromGit?.replace(/\\/g, '/').toLowerCase()).toContain('ab-impl-123456');

    const fallback = resolveWorktreeDir('/repo', 'wt-dir', {
      listGitWorktrees: () => null,
      exists: (p) => p.replace(/\\/g, '/').endsWith('/.claude/worktrees/wt-dir'),
    });
    expect(fallback?.replace(/\\/g, '/')).toContain('/.claude/worktrees/wt-dir');

    expect(resolveWorktreeDir('/repo', 'wt')).toBeNull();
    expect(
      resolveWorktreeDir('/repo', 'missing', {
        listGitWorktrees: () => null,
        exists: () => false,
      })
    ).toBeNull();
  });

  test('withExecutedWorkingDir는 격리 실행의 워크트리 경로를 싣고, 해석 실패 시 worktreeDirUnresolved를 세운다', () => {
    const noWorktree = withExecutedWorkingDir(baseResult, {
      workingDir: '/repo',
      worktreeName: 'wt',
      shouldWorktree: false,
    });
    expect(noWorktree.worktreeDirUnresolved).toBeUndefined();
    expect(noWorktree.executedWorkingDir?.replace(/\\/g, '/')).toContain('repo');

    const unresolved = withExecutedWorkingDir(baseResult, {
      workingDir: '/repo',
      worktreeName: 'wt',
      shouldWorktree: true,
      resolveOptions: { listGitWorktrees: () => null, exists: () => false },
    });
    expect(unresolved.worktreeDirUnresolved).toBe(true);

    const resolved = withExecutedWorkingDir(baseResult, {
      workingDir: '/repo',
      worktreeName: 'wt',
      shouldWorktree: true,
      resolveOptions: {
        listGitWorktrees: () => null,
        exists: (p) => p.replace(/\\/g, '/').endsWith('/.claude/worktrees/wt'),
      },
    });
    expect(resolved.worktreeDirUnresolved).toBeUndefined();
    expect(resolved.executedWorkingDir?.replace(/\\/g, '/')).toContain('/.claude/worktrees/wt');
  });

  test('collectTaskVerification은 worktreeDirUnresolved면 검증 명령을 실행하지 않고 실패로 판정한다', async () => {
    let invoked = false;
    const evidence = await collectTaskVerification({
      workingDir: '/repo',
      commands: ['bun test'],
      worktreeDirUnresolved: true,
      runCommand: async () => {
        invoked = true;
        return okResult();
      },
    });
    expect(invoked).toBe(false);
    expect(evidence.outcome).toBe('failed');
    expect(evidence.worktreeDirUnresolved).toBe(true);
    expect(evidence.errors.join(' ')).toContain('worktree_dir_unresolved');
    expect(decideTaskVerificationOutcome(evidence).status).toBe('failed');
    const badge = summarizeTaskVerification(evidence);
    expect(badge?.tone).toBe('failed');
    expect(badge?.label).toContain('검증 0/1 통과');
  });

  test('RunnerDaemon은 어댑터가 보고한 executedWorkingDir에서 검증 증거를 수집한다', async () => {
    const { store, writer } = await seedBoardStore();
    const worktreeDir = resolve('C:\\worktrees\\ab-impl-123456');
    const adapter: ExecutionAdapter = {
      mode: 'claude_direct',
      isAvailable: async () => true,
      execute: async () => ({ ...baseResult, executedWorkingDir: worktreeDir }),
    };
    const daemon = new RunnerDaemon(env, store, {
      claudeAdapter: adapter,
      ackFallbackDelayMs: 0,
      verifyCommands: ['bun test'],
      verificationRunner: stubRunner({
        'git status --porcelain': okResult({ output: ' M src/wt.ts\n' }),
        'git diff HEAD --stat': okResult({ output: ' 1 file changed' }),
        'bun test': okResult({ output: '3 pass' }),
      }),
    });

    const post = await store.createPost({ title: '워크트리 증거 수집', body_md: '확인' });
    await store.updatePost(post.id, { status: 'in_progress' });
    const [task] = await store.createTasks([
      {
        post_id: post.id,
        title: '구현 태스크',
        description_md: '코드 수정',
        assigned_agent_id: writer.id,
      },
    ]);
    if (!task) throw new Error('태스크 생성 실패');
    const run = await store.createRun({
      post_id: post.id,
      task_id: task.id,
      agent_id: writer.id,
      trigger_source: 'pm_dispatch',
      execution_mode: 'claude_direct',
      status: 'queued',
    });
    await daemon.executeQueuedSubtaskRun(run);

    const detail = await store.getPostDetail(post.id);
    const evidence = detail?.tasks[0]?.verification_json;
    expect(detail?.tasks[0]?.status).toBe('done');
    expect(evidence?.outcome).toBe('passed');
    expect(evidence?.workspaceDir).toBe(worktreeDir);
    expect(evidence?.worktreeDir).toBe(worktreeDir);
    expect(evidence?.changedFiles).toEqual(['src/wt.ts']);
  });

  test('RunnerDaemon은 worktreeDirUnresolved 결과를 거짓 PASS 없이 failed로 강등한다', async () => {
    const { store, writer } = await seedBoardStore();
    const adapter: ExecutionAdapter = {
      mode: 'claude_direct',
      isAvailable: async () => true,
      execute: async () => ({ ...baseResult, worktreeDirUnresolved: true }),
    };
    let verifyCalls = 0;
    const daemon = new RunnerDaemon(env, store, {
      claudeAdapter: adapter,
      ackFallbackDelayMs: 0,
      verifyCommands: ['bun test'],
      verificationRunner: async () => {
        verifyCalls += 1;
        return okResult();
      },
    });

    const post = await store.createPost({ title: '워크트리 미해석', body_md: '확인' });
    await store.updatePost(post.id, { status: 'in_progress' });
    const [task] = await store.createTasks([
      {
        post_id: post.id,
        title: '구현 태스크',
        description_md: '코드 수정',
        assigned_agent_id: writer.id,
      },
    ]);
    if (!task) throw new Error('태스크 생성 실패');
    const run = await store.createRun({
      post_id: post.id,
      task_id: task.id,
      agent_id: writer.id,
      trigger_source: 'pm_dispatch',
      execution_mode: 'claude_direct',
      status: 'queued',
    });
    await daemon.executeQueuedSubtaskRun(run);

    const detail = await store.getPostDetail(post.id);
    const savedTask = detail?.tasks[0];
    expect(savedTask?.status).toBe('failed');
    expect(savedTask?.verification_json?.outcome).toBe('failed');
    expect(savedTask?.verification_json?.worktreeDirUnresolved).toBe(true);
    expect(savedTask?.result_summary).toContain('워크트리 경로 확인 불가');
    expect(verifyCalls).toBe(0);
    expect(detail?.post.status).toBe('in_progress');
  });
});
