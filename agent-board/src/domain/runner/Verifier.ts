// Verifier.ts - 서브태스크 종료 직후 변경 파일·diffstat·검증 명령 결과를 수집하는 하네스 검증기
// 핵심 판정 로직은 순수 함수로 분리해 단위 테스트가 가능하도록 한다.

import { spawn } from 'node:child_process';
import type { TaskVerificationCommandResult, TaskVerificationEvidence } from '../types.ts';

export interface ShellCommandResult {
  exitCode: number | null;
  output: string;
  timedOut: boolean;
  durationMs: number;
}

export type ShellCommandRunner = (
  command: string,
  cwd: string,
  timeoutMs: number
) => Promise<ShellCommandResult>;

const OUTPUT_TAIL_LIMIT = 1000;
const DIFF_STAT_LIMIT = 2000;

/**
 * AGENT_BOARD_VERIFY_COMMANDS 환경변수(줄바꿈 또는 `;;` 구분)를 검증 명령 목록으로 파싱한다.
 * 미설정·공백이면 빈 배열(자동 검증 없음)을 돌려준다.
 */
export function parseVerifyCommands(raw: string | null | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(/\r?\n|;;/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#'));
}

/**
 * `git status --porcelain` 출력에서 변경 파일 경로 목록을 추출한다.
 * rename(`R  old -> new`)은 새 경로를 사용하고, 상태 코드(2글자)는 제거한다.
 */
export function parseGitStatusPorcelain(output: string): string[] {
  const files: string[] = [];
  for (const rawLine of output.split(/\r?\n/)) {
    if (rawLine.length < 4) continue;
    // porcelain v1: XY<space>PATH (untracked `?? path`)
    const pathPart = rawLine.slice(3).trim();
    if (!pathPart) continue;
    const arrow = pathPart.indexOf(' -> ');
    const resolved = arrow >= 0 ? pathPart.slice(arrow + 4).trim() : pathPart;
    const unquoted = resolved.replace(/^"(.*)"$/, '$1');
    if (unquoted) files.push(unquoted);
  }
  return files;
}

/** 수집된 검증 증거로 태스크 승격 결과(done/failed)와 사유를 판정한다. */
export function decideTaskVerificationOutcome(evidence: TaskVerificationEvidence): {
  status: 'done' | 'failed';
  reason: string;
} {
  if (evidence.worktreeDirUnresolved) {
    return {
      status: 'failed',
      reason:
        '워크트리 경로 확인 불가(worktree_dir_unresolved) — 루트 기준 거짓 PASS를 막기 위해 검증 실패로 처리했어요',
    };
  }
  if (evidence.outcome === 'failed') {
    const failedCommands = evidence.commands
      .filter((c) => !c.passed)
      .map((c) => (c.timedOut ? `${c.command} (시간 초과)` : c.command));
    return {
      status: 'failed',
      reason: `검증 명령 실패: ${failedCommands.join(', ') || '(알 수 없음)'}`,
    };
  }
  if (evidence.outcome === 'no_commands') {
    return {
      status: 'done',
      reason: '검증 명령 미설정 — 자동 검증 미실행(변경 파일·diffstat 증거만 수집)',
    };
  }
  if (!evidence.gitAvailable) {
    return {
      status: 'done',
      reason: '검증 명령 통과, 단 git 변경 증거 수집 불가',
    };
  }
  return { status: 'done', reason: '검증 명령 통과' };
}

/** 검증 증거를 사람·에이전트가 읽기 쉬운 짧은 요약으로 만든다. */
export function summarizeVerification(evidence: TaskVerificationEvidence): string {
  const lines: string[] = [];
  if (evidence.commands.length === 0) {
    lines.push('- 검증 명령: 미설정(자동 검증 미실행)');
  } else {
    const passed = evidence.commands.filter((c) => c.passed).length;
    lines.push(`- 검증 명령: ${passed}/${evidence.commands.length} 통과`);
    for (const c of evidence.commands) {
      const mark = c.passed ? 'PASS' : c.timedOut ? 'TIMEOUT' : 'FAIL';
      lines.push(`  - [${mark}] \`${c.command}\` (exit ${c.exitCode ?? 'null'})`);
    }
  }
  if (evidence.worktreeDirUnresolved) {
    lines.push('- 검증 경로: 워크트리 경로 확인 불가(worktree_dir_unresolved)');
  } else if (evidence.worktreeRemovedAfterMerge) {
    const merged = evidence.mergedHead ? ` (mergedHead: ${evidence.mergedHead})` : '';
    lines.push(`- 검증 경로: 워크트리가 머지 후 정리되어 워크스페이스 루트에서 검증${merged}`);
  } else if (evidence.worktreeDir) {
    lines.push(`- 검증 경로(워크트리): \`${evidence.worktreeDir}\``);
  }
  if (evidence.gitAvailable) {
    lines.push(
      `- 변경 파일: ${evidence.changedFiles.length}개${evidence.changedFiles.length > 0 ? ` (${evidence.changedFiles.slice(0, 8).join(', ')}${evidence.changedFiles.length > 8 ? ', …' : ''})` : ''}`
    );
    if (evidence.diffStat.trim()) {
      lines.push(`- diffstat:\n\`\`\`\n${evidence.diffStat.trim()}\n\`\`\``);
    }
  } else {
    lines.push('- 변경 파일: git 증거 수집 불가');
  }
  if (evidence.errors.length > 0) {
    lines.push(`- 수집 오류: ${evidence.errors.join(' / ')}`);
  }
  return lines.join('\n');
}

/** 태스크 result_summary에 남길 본문(에이전트 보고 + 검증 증거 요약)을 조합한다. */
export function buildTaskResultSummary(
  baseText: string,
  evidence: TaskVerificationEvidence | null
): string {
  const trimmedBase = baseText.trim();
  if (!evidence) return trimmedBase.slice(0, 2000);
  const summary = summarizeVerification(evidence);
  const combined = trimmedBase
    ? `${trimmedBase}\n\n### 하네스 검증 증거\n${summary}`
    : `### 하네스 검증 증거\n${summary}`;
  return combined.slice(0, 4000);
}

/** 기본 셸 명령 실행기 (타임아웃 시 프로세스 종료) */
export function runShellCommand(
  command: string,
  cwd: string,
  timeoutMs: number
): Promise<ShellCommandResult> {
  return new Promise((resolvePromise) => {
    const startedAt = Date.now();
    let output = '';
    let settled = false;
    const finish = (result: ShellCommandResult) => {
      if (settled) return;
      settled = true;
      resolvePromise(result);
    };

    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(command, {
        cwd,
        shell: true,
        windowsHide: true,
      });
    } catch (error) {
      finish({
        exitCode: null,
        output: `명령 실행 실패: ${error instanceof Error ? error.message : String(error)}`,
        timedOut: false,
        durationMs: Date.now() - startedAt,
      });
      return;
    }

    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        child.kill();
      } catch {
        // 이미 종료된 경우 무시
      }
    }, timeoutMs);

    const append = (chunk: unknown) => {
      output = `${output}${String(chunk)}`.slice(-OUTPUT_TAIL_LIMIT);
    };
    child.stdout?.on('data', append);
    child.stderr?.on('data', append);
    child.on('error', (error) => {
      clearTimeout(timer);
      finish({
        exitCode: null,
        output: `명령 실행 실패: ${error.message}`,
        timedOut,
        durationMs: Date.now() - startedAt,
      });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      finish({
        exitCode: code,
        output,
        timedOut,
        durationMs: Date.now() - startedAt,
      });
    });
  });
}

export interface CollectTaskVerificationOptions {
  workingDir: string;
  commands: string[];
  /** 격리 워크트리에서 실행된 경우 그 실제 경로(증거 메타데이터) */
  worktreeDir?: string | null;
  /** 워크트리 격리가 요청됐지만 경로를 확인하지 못한 경우 true — 거짓 PASS 방지 */
  worktreeDirUnresolved?: boolean;
  /** 서브에이전트가 워크트리를 main에 머지·정리해 워크스페이스 루트에서 검증하는 경우 true */
  worktreeRemovedAfterMerge?: boolean;
  /** 머지 반영 후 워크스페이스 루트 HEAD sha */
  mergedHead?: string | null;
  /** 실행 시작 시점의 워크스페이스 루트 HEAD sha */
  baseHead?: string | null;
  /** 검증 명령 1건당 타임아웃(ms, 기본 120초) */
  commandTimeoutMs?: number;
  runCommand?: ShellCommandRunner;
  now?: () => string;
}

/**
 * 서브태스크 종료 직후 워크스페이스에서 변경 파일 목록·diffstat을 수집하고
 * 설정된 검증 명령을 순차 실행해 증거 객체를 만든다. 수집 실패도 errors에 명시적으로 남긴다.
 */
export async function collectTaskVerification(
  options: CollectTaskVerificationOptions
): Promise<TaskVerificationEvidence> {
  const run = options.runCommand ?? runShellCommand;
  const now = options.now ?? (() => new Date().toISOString());
  const commandTimeoutMs = options.commandTimeoutMs ?? 120_000;
  const errors: string[] = [];
  let gitAvailable = false;
  let changedFiles: string[] = [];
  let diffStat = '';

  if (options.worktreeDirUnresolved) {
    // 워크트리 실제 경로를 모르면 루트 체크아웃을 기준으로 검증하면 안 된다(거짓 PASS 방지).
    const commands: TaskVerificationCommandResult[] = options.commands.map((command) => ({
      command,
      exitCode: null,
      passed: false,
      timedOut: false,
      durationMs: 0,
      outputTail:
        'worktree_dir_unresolved: 워크트리 경로를 확인하지 못해 검증 명령을 실행하지 않았어요.',
    }));
    return {
      version: 1,
      collectedAt: now(),
      workspaceDir: options.workingDir,
      ...(options.worktreeDir ? { worktreeDir: options.worktreeDir } : {}),
      worktreeDirUnresolved: true,
      gitAvailable: false,
      changedFiles: [],
      diffStat: '',
      commands,
      errors: [
        'worktree_dir_unresolved: 워크트리 격리가 요청됐지만 실제 경로를 확인하지 못해 검증 증거를 수집하지 못했어요.',
      ],
      outcome: 'failed',
    };
  }

  try {
    const statusRes = await run('git status --porcelain', options.workingDir, 15_000);
    if (statusRes.exitCode === 0) {
      gitAvailable = true;
      changedFiles = parseGitStatusPorcelain(statusRes.output);
      const diffRes = await run('git diff HEAD --stat', options.workingDir, 15_000);
      if (diffRes.exitCode === 0) {
        diffStat = diffRes.output.trim().slice(0, DIFF_STAT_LIMIT);
      } else {
        const fallbackRes = await run('git diff --stat', options.workingDir, 15_000);
        if (fallbackRes.exitCode === 0) {
          diffStat = fallbackRes.output.trim().slice(0, DIFF_STAT_LIMIT);
        } else {
          errors.push(
            `git diff --stat 실패(exit ${fallbackRes.exitCode ?? 'null'}): ${fallbackRes.output.trim().slice(0, 200)}`
          );
        }
      }
    } else {
      errors.push(
        `git status 실패(exit ${statusRes.exitCode ?? 'null'}): ${statusRes.output.trim().slice(0, 200)}`
      );
    }
  } catch (error) {
    errors.push(`git 증거 수집 예외: ${error instanceof Error ? error.message : String(error)}`);
  }

  const commands: TaskVerificationCommandResult[] = [];
  for (const command of options.commands) {
    try {
      const res = await run(command, options.workingDir, commandTimeoutMs);
      commands.push({
        command,
        exitCode: res.exitCode,
        passed: res.exitCode === 0 && !res.timedOut,
        timedOut: res.timedOut,
        durationMs: res.durationMs,
        outputTail: res.output.slice(-OUTPUT_TAIL_LIMIT),
      });
    } catch (error) {
      commands.push({
        command,
        exitCode: null,
        passed: false,
        timedOut: false,
        durationMs: 0,
        outputTail: `명령 실행 예외: ${error instanceof Error ? error.message : String(error)}`,
      });
    }
  }

  const outcome: TaskVerificationEvidence['outcome'] =
    commands.length === 0 ? 'no_commands' : commands.every((c) => c.passed) ? 'passed' : 'failed';

  return {
    version: 1,
    collectedAt: now(),
    workspaceDir: options.workingDir,
    ...(options.worktreeDir ? { worktreeDir: options.worktreeDir } : {}),
    ...(options.worktreeRemovedAfterMerge ? { worktreeRemovedAfterMerge: true } : {}),
    ...(options.mergedHead ? { mergedHead: options.mergedHead } : {}),
    ...(options.baseHead ? { baseHead: options.baseHead } : {}),
    gitAvailable,
    changedFiles,
    diffStat,
    commands,
    errors,
    outcome,
  };
}
