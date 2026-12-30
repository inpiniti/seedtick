// ExecutionAdapter.ts - Claude Code 직접 실행 & T3 Code 연동 공통 어댑터 계약

import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import type { AgentWithCapabilities, ConcreteExecutionMode, RunEventType } from '../types.ts';

export interface RunExecutionRequest {
  runId: string;
  bundle: AgentWithCapabilities;
  prompt: string;
  workingDir: string;
  postId?: string | null;
  taskId?: string | null;
  resumeSessionId?: string | null;
  worktreeName?: string | null;
  /** 전체 실행 최대 상한(ms) */
  timeoutMs: number;
  /** 스트림 출력이 전혀 없을 때 무응답으로 중단하는 기준(ms, 0 또는 미지정 시 비활성) */
  idleTimeoutMs?: number;
  signal?: AbortSignal;
  onEvent: (event: {
    eventType: RunEventType;
    message: string;
    payload?: Record<string, unknown>;
  }) => Promise<void> | void;
}

export interface RunExecutionResult {
  success: boolean;
  executionMode: ConcreteExecutionMode;
  sessionId?: string | null;
  t3ThreadId?: string | null;
  modelUsed?: string | null;
  finalText: string;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  errorMessage?: string | null;
  /** 요청 접수만 되고 실제 작업 완료는 외부(예: T3 Code 스레드)에서 확인해야 함 */
  pending?: boolean;
  /** 토큰·비용이 이 실행 결과에 집계되지 않았는지 여부(false면 UI/보고에서 0원으로 오인하지 않게 표시) */
  usageTracked?: boolean;
  /** 어댑터가 실제로 작업을 수행한 디렉터리(워크트리 격리 시 워크트리 경로, 아니면 요청 workingDir) */
  executedWorkingDir?: string | null;
  /** 워크트리 격리가 요청됐지만 실제 워크트리 경로를 확인하지 못한 경우 true (거짓 PASS 방지) */
  worktreeDirUnresolved?: boolean;
}

export interface ExecutionAdapter {
  readonly mode: ConcreteExecutionMode;
  isAvailable(): Promise<boolean>;
  execute(request: RunExecutionRequest): Promise<RunExecutionResult>;
}

export interface ResolveWorktreeDirOptions {
  /** OpenCode XDG_DATA_HOME 등 워크트리를 저장할 수 있는 데이터 루트 목록 */
  dataDirs?: string[];
  /** 테스트 주입용: `git worktree list --porcelain` 결과 */
  listGitWorktrees?: (workingDir: string) => string | null;
  /** 테스트 주입용 존재 확인 */
  exists?: (path: string) => boolean;
  /** 테스트 주입용 디렉터리 나열 */
  readDir?: (path: string) => string[];
}

function defaultListGitWorktrees(workingDir: string): string | null {
  try {
    const res = spawnSync('git', ['-C', workingDir, 'worktree', 'list', '--porcelain'], {
      encoding: 'utf8',
      timeout: 5_000,
      windowsHide: true,
    });
    if (res.status !== 0) return null;
    return res.stdout ?? null;
  } catch {
    return null;
  }
}

/**
 * `--worktree <name>`으로 CLI가 만든 실제 워크트리 경로를 해석한다.
 * 1) `git worktree list --porcelain`에서 경로 basename이 worktreeName과 일치하는 항목
 * 2) 알려진 규약 경로(Claude: `<workingDir>/.claude/worktrees/<name>`,
 *    OpenCode: `<dataDir>/opencode/worktree/<projectId>/<name>`)
 * 찾지 못하면 null을 반환해 호출 측이 거짓 PASS 대신 미해석으로 처리하게 한다.
 */
export function resolveWorktreeDir(
  workingDir: string,
  worktreeName: string | null | undefined,
  options: ResolveWorktreeDirOptions = {}
): string | null {
  const name = worktreeName?.trim();
  if (!name) return null;
  const exists = options.exists ?? existsSync;
  const readDir =
    options.readDir ??
    ((path: string): string[] => {
      try {
        return readdirSync(path);
      } catch {
        return [];
      }
    });
  const normalizedName = name.replace(/\\/g, '/').split('/').filter(Boolean).pop() ?? name;

  const list = (options.listGitWorktrees ?? defaultListGitWorktrees)(workingDir);
  if (list) {
    for (const line of list.split(/\r?\n/)) {
      const match = line.match(/^worktree\s+(.+)$/);
      if (!match?.[1]) continue;
      const candidate = match[1].trim();
      if (basename(candidate).toLowerCase() === normalizedName.toLowerCase() && exists(candidate)) {
        return resolve(candidate);
      }
    }
  }

  const directCandidates = [join(workingDir, '.claude', 'worktrees', name)];
  for (const dataDir of options.dataDirs ?? []) {
    const base = join(dataDir, 'opencode', 'worktree');
    for (const projectDir of readDir(base)) {
      directCandidates.push(join(base, projectDir, name));
    }
  }
  for (const candidate of directCandidates) {
    if (exists(candidate)) return resolve(candidate);
  }
  return null;
}

/**
 * 어댑터 실행 결과에 실제 작업 디렉터리를 채운다.
 * 워크트리 격리가 요청됐는데 경로를 해석하지 못하면 `worktreeDirUnresolved`를 세워
 * 검증기가 루트 체크아웃을 기준으로 거짓 PASS하는 일을 막는다.
 */
export function withExecutedWorkingDir(
  result: RunExecutionResult,
  params: {
    workingDir: string;
    worktreeName?: string | null;
    shouldWorktree: boolean;
    dataDirs?: string[];
    resolveOptions?: ResolveWorktreeDirOptions;
  }
): RunExecutionResult {
  if (!params.shouldWorktree) {
    return { ...result, executedWorkingDir: resolve(params.workingDir) };
  }
  const name = params.worktreeName?.trim();
  if (!name) return { ...result, worktreeDirUnresolved: true };
  const resolved = resolveWorktreeDir(
    params.workingDir,
    name,
    params.resolveOptions ?? { dataDirs: params.dataDirs }
  );
  if (!resolved) {
    return {
      ...result,
      executedWorkingDir: params.workingDir,
      worktreeDirUnresolved: true,
    };
  }
  return { ...result, executedWorkingDir: resolved };
}
