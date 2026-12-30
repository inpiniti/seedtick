// ClaudeDirectAdapter.ts - Claude Code CLI 직접 실행 어댑터 (reportist-ai-gateway 라우팅 + stream-json 파싱)

import type { DaemonEnv } from '../../config/env.ts';
import { materializeAgentRunBundle } from '../agents/ProfileMaterializer.ts';
import { buildChildProcessEnv } from '../security/childEnv.ts';
import { maskSecrets } from '../security/secretMasker.ts';
import type { PermissionMode } from '../types.ts';
import { withExecutedWorkingDir } from './ExecutionAdapter.ts';
import type {
  ExecutionAdapter,
  RunExecutionRequest,
  RunExecutionResult,
} from './ExecutionAdapter.ts';

interface StreamEventParsed {
  eventType: 'system' | 'assistant' | 'tool_use' | 'tool_result' | 'status' | 'error';
  message: string;
  sessionId?: string;
  model?: string;
  inputTokens?: number;
  outputTokens?: number;
  costUsd?: number;
  finalText?: string;
  errorDetail?: string;
  raw?: Record<string, unknown>;
}

/** Claude Code `--output-format stream-json` NDJSON 1줄을 구조화 이벤트로 해석한다. */
export function parseClaudeStreamLine(line: string): StreamEventParsed | null {
  const trimmed = line.trim();
  if (!trimmed) return null;

  let obj: Record<string, unknown>;
  try {
    obj = JSON.parse(trimmed) as Record<string, unknown>;
  } catch {
    return {
      eventType: 'assistant',
      message: trimmed.slice(0, 1000),
    };
  }

  const type = typeof obj.type === 'string' ? obj.type : '';
  const sessionId = typeof obj.session_id === 'string' ? obj.session_id : undefined;

  if (type === 'stream_event') {
    // 부분 스트림 델타는 로그 과밀 및 DB 지연을 막기 위해 기록하지 않는다.
    return null;
  }

  if (type === 'system') {
    const model = typeof obj.model === 'string' ? obj.model : undefined;
    const subtype = typeof obj.subtype === 'string' ? obj.subtype : '';

    if (subtype === 'init') {
      const mcpServers = Array.isArray(obj.mcp_servers)
        ? (obj.mcp_servers as Array<{ name?: string; status?: string }>).map((m) => ({
            name: m.name,
            status: m.status,
          }))
        : undefined;
      return {
        eventType: 'system',
        message: `Claude 세션 시작${model ? ` (${model})` : ''}`,
        sessionId,
        model,
        raw: { subtype, model, mcp_servers: mcpServers },
      };
    }

    if (subtype === 'status') {
      const status = typeof obj.status === 'string' ? obj.status : '';
      if (status === 'compacting') {
        return {
          eventType: 'status',
          message: '대화 컨텍스트를 압축하고 있어요...',
          sessionId,
        };
      }
      return null;
    }

    if (subtype === 'api_retry') {
      return {
        eventType: 'status',
        message: '모델 응답이 지연되어 자동 재시도하고 있어요...',
        sessionId,
      };
    }

    // thinking_tokens 등 초당 수회 발생하는 내부 텔레메트리는 필터링한다.
    return null;
  }

  if (type === 'assistant') {
    const message = obj.message as
      | {
          content?: Array<{ type?: string; text?: string; name?: string; input?: unknown }>;
          model?: string;
        }
      | undefined;
    const blocks = Array.isArray(message?.content) ? message.content : [];
    const texts: string[] = [];
    const toolNames: string[] = [];

    for (const block of blocks) {
      if (block.type === 'text' && typeof block.text === 'string' && block.text.trim()) {
        texts.push(block.text.trim());
      } else if (block.type === 'tool_use' && typeof block.name === 'string') {
        toolNames.push(block.name);
      }
    }

    if (toolNames.length > 0) {
      return {
        eventType: 'tool_use',
        message: `도구 호출: ${toolNames.join(', ')}`,
        sessionId,
        model: message?.model,
        raw: { tools: toolNames },
      };
    }

    if (texts.length > 0) {
      const joined = texts.join('\n');
      return {
        eventType: 'assistant',
        message: joined.slice(0, 2000),
        sessionId,
        model: message?.model,
        finalText: joined,
      };
    }
    return null;
  }

  if (type === 'user') {
    const message = obj.message as
      | { content?: Array<{ type?: string; is_error?: boolean }> }
      | undefined;
    const blocks = Array.isArray(message?.content) ? message.content : [];
    const hasToolResult = blocks.some((b) => b.type === 'tool_result');
    if (hasToolResult) {
      const hasError = blocks.some((b) => b.is_error);
      return {
        eventType: hasError ? 'error' : 'tool_result',
        message: hasError ? '도구 실행 중 오류가 보고되었어요.' : '도구 실행 결과를 수신했어요.',
        sessionId,
      };
    }
    return null;
  }

  if (type === 'result') {
    const usage = obj.usage as { input_tokens?: number; output_tokens?: number } | undefined;
    const costUsd = typeof obj.total_cost_usd === 'number' ? obj.total_cost_usd : undefined;
    const resultText = typeof obj.result === 'string' ? obj.result : undefined;
    const subtype = typeof obj.subtype === 'string' ? obj.subtype : '';
    const errors = Array.isArray(obj.errors)
      ? obj.errors.filter(
          (item): item is string => typeof item === 'string' && item.trim().length > 0
        )
      : [];
    const isError = obj.is_error === true || subtype.startsWith('error');
    const errorDetail = isError
      ? resultText?.trim() ||
        errors.join(' / ') ||
        (subtype && subtype !== 'success' ? subtype : '알 수 없는 오류')
      : undefined;
    return {
      eventType: isError ? 'error' : 'status',
      message: isError ? `실행 실패: ${errorDetail}` : '실행이 정상적으로 완료되었어요.',
      sessionId,
      inputTokens: usage?.input_tokens ?? 0,
      outputTokens: usage?.output_tokens ?? 0,
      costUsd: costUsd ?? 0,
      finalText: resultText,
      errorDetail,
      raw: isError ? { subtype, errors } : undefined,
    };
  }

  return null;
}

function mapClaudePermissionMode(mode?: PermissionMode): string {
  if (mode === 'read_only') return 'dontAsk';
  if (mode === 'full_tools') return 'bypassPermissions';
  return 'acceptEdits';
}

/**
 * Claude Code CLI는 항상 도구 호출(tools)을 포함해 요청하므로 텍스트 전용 opencode-shim(opencode/*)
 * 모델은 사용할 수 없다. opencode/*가 지정된 경우 도구 호출 지원 모델 별칭으로 안전하게 교정한다.
 */
export function normalizeToolCapableModelId(
  modelId: string | null | undefined,
  defaultModel: string | null = 'deepseek-4.1'
): string | null {
  const trimmed = (modelId ?? '').trim();
  if (!trimmed) return defaultModel;
  if (trimmed.toLowerCase().startsWith('opencode/')) return defaultModel;
  return trimmed;
}

/**
 * Claude `--resume`에 넘길 수 있는 세션 ID만 남긴다.
 * OpenCode의 `ses_*` 세션 ID가 섞이면 Claude CLI가 세션을 찾지 못하므로 새 세션으로 시작한다.
 */
export function normalizeClaudeResumeSessionId(
  sessionId: string | null | undefined
): string | null {
  const trimmed = (sessionId ?? '').trim();
  if (!trimmed || /^ses/i.test(trimmed)) return null;
  return trimmed;
}

/** 에이전트 프로필에 맞는 Claude Code CLI 인자 배열을 조립한다. */
export function buildClaudeArgs(params: {
  prompt: string;
  agentsJsonPath: string;
  mcpConfigPath: string;
  agentSlug: string;
  modelId: string;
  fallbackModelId: string | null;
  reasoningEffort: string;
  maxBudgetUsd?: number | null;
  maxTurns?: number | null;
  permissionMode?: PermissionMode;
  allowedTools: string[];
  disallowedTools: string[];
  resumeSessionId?: string | null;
  worktreeName?: string | null;
}): string[] {
  const args: string[] = [
    '-p',
    params.prompt,
    '--output-format',
    'stream-json',
    '--verbose',
    '--permission-mode',
    mapClaudePermissionMode(params.permissionMode),
    '--forward-subagent-text',
    '--agents',
    params.agentsJsonPath,
    '--agent',
    params.agentSlug,
    '--mcp-config',
    params.mcpConfigPath,
    '--model',
    params.modelId,
    '--effort',
    params.reasoningEffort,
  ];

  if (typeof params.maxBudgetUsd === 'number' && params.maxBudgetUsd > 0) {
    args.push('--max-budget-usd', String(params.maxBudgetUsd));
  }
  if (typeof params.maxTurns === 'number' && params.maxTurns > 0) {
    args.push('--max-turns', String(Math.round(params.maxTurns)));
  }

  if (params.fallbackModelId?.trim()) {
    args.push('--fallback-model', params.fallbackModelId.trim());
  }
  if (params.allowedTools.length > 0) {
    args.push('--allowedTools', params.allowedTools.join(','));
  }
  if (params.disallowedTools.length > 0) {
    args.push('--disallowedTools', params.disallowedTools.join(','));
  }
  const resumeSessionId = normalizeClaudeResumeSessionId(params.resumeSessionId);
  if (resumeSessionId) {
    args.push('--resume', resumeSessionId);
  }
  if (params.worktreeName?.trim()) {
    args.push('--worktree', params.worktreeName.trim());
  }

  return args;
}

/** 모든 Claude Code 실행을 무조건 reportist-ai-gateway로만 라우팅하는 자식 환경변수를 조립한다. */
export function buildGatewayChildEnv(
  env: Pick<DaemonEnv, 'aiGatewayUrl' | 'aiGatewaySecret'>,
  baseEnv: Record<string, string | undefined> = process.env
): Record<string, string | undefined> {
  if (!env.aiGatewayUrl.trim()) {
    throw new Error(
      'AI_GATEWAY_URL이 설정되지 않아 실행할 수 없습니다. Agent Board는 항상 reportist-ai-gateway를 통해서만 실행됩니다.'
    );
  }
  // process.env를 통째로 상속하지 않고 allowlist만 넘긴다(SUPABASE_SERVICE_ROLE_KEY 등 차단).
  const extras: Record<string, string | undefined> = {
    ANTHROPIC_BASE_URL: env.aiGatewayUrl.trim().replace(/\/+$/, ''),
    // 직접 Anthropic 키가 섞여 게이트웨이를 우회하거나 인증 충돌이 나지 않도록 비운다.
    ANTHROPIC_API_KEY: undefined,
  };
  if (env.aiGatewaySecret.trim()) {
    extras.ANTHROPIC_AUTH_TOKEN = env.aiGatewaySecret.trim();
  }
  return buildChildProcessEnv(baseEnv, extras);
}

export type RunTimeoutReason = 'idle' | 'hard';

export interface RunTimeoutGuard {
  /** 원본 stdout/stderr 활동이 감지될 때마다 호출해 무응답 타이머를 초기화한다. */
  touch(): void;
  clear(): void;
  readonly reason: RunTimeoutReason | null;
}

/**
 * 이중 타임아웃 감시기:
 * - hardTimeoutMs: 활동 여부와 무관한 전체 최대 실행 시간 상한
 * - idleTimeoutMs: 원본 스트림 출력(touch)이 지정 시간 동안 전혀 없을 때만 무응답으로 중단
 */
export function createRunTimeoutGuard(params: {
  hardTimeoutMs: number;
  idleTimeoutMs?: number;
  onTimeout: (reason: RunTimeoutReason) => void;
}): RunTimeoutGuard {
  let reason: RunTimeoutReason | null = null;
  let cleared = false;
  let hardTimer: ReturnType<typeof setTimeout> | null = null;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;

  const clearTimers = (): void => {
    if (hardTimer) {
      clearTimeout(hardTimer);
      hardTimer = null;
    }
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
  };

  const trigger = (kind: RunTimeoutReason): void => {
    if (cleared || reason !== null) return;
    reason = kind;
    clearTimers();
    params.onTimeout(kind);
  };

  const scheduleIdle = (): void => {
    if (cleared || reason !== null) return;
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
    if (typeof params.idleTimeoutMs === 'number' && params.idleTimeoutMs > 0) {
      idleTimer = setTimeout(() => trigger('idle'), params.idleTimeoutMs);
    }
  };

  if (params.hardTimeoutMs > 0) {
    hardTimer = setTimeout(() => trigger('hard'), params.hardTimeoutMs);
  }
  scheduleIdle();

  return {
    touch(): void {
      scheduleIdle();
    },
    clear(): void {
      cleared = true;
      clearTimers();
    },
    get reason(): RunTimeoutReason | null {
      return reason;
    },
  };
}

/** Windows에서는 자식 프로세스(bun·vite·bash 등)가 좀비로 남지 않도록 프로세스 트리까지 종료한다. */
export function terminateProcessTree(proc: { pid?: number; kill: () => void }): void {
  if (process.platform === 'win32' && typeof proc.pid === 'number' && proc.pid > 0) {
    try {
      Bun.spawn(['taskkill', '/PID', String(proc.pid), '/T', '/F'], {
        stdout: 'ignore',
        stderr: 'ignore',
      });
    } catch {
      // taskkill 실패 시 아래 기본 kill로 폴백한다.
    }
  }
  try {
    proc.kill();
  } catch {
    // 이미 종료된 프로세스 무시
  }
}

export class ClaudeDirectAdapter implements ExecutionAdapter {
  readonly mode = 'claude_direct' as const;

  constructor(private readonly env: DaemonEnv) {}

  async isAvailable(): Promise<boolean> {
    try {
      const proc = Bun.spawn([this.env.claudeBin, '--version'], {
        stdout: 'pipe',
        stderr: 'pipe',
      });
      const exitCode = await proc.exited;
      return exitCode === 0;
    } catch {
      return false;
    }
  }

  async getVersion(): Promise<string | null> {
    try {
      const proc = Bun.spawn([this.env.claudeBin, '--version'], {
        stdout: 'pipe',
        stderr: 'pipe',
      });
      const out = await new Response(proc.stdout).text();
      const exitCode = await proc.exited;
      return exitCode === 0 ? out.trim() : null;
    } catch {
      return null;
    }
  }

  private shouldUseWorktree(request: RunExecutionRequest): boolean {
    const { agent } = request.bundle;
    return (
      Boolean(request.worktreeName) &&
      (agent.worktree_policy === 'always_worktree' ||
        (agent.worktree_policy === 'isolate_on_write' && agent.permission_mode !== 'read_only'))
    );
  }

  async execute(request: RunExecutionRequest): Promise<RunExecutionResult> {
    const { agent } = request.bundle;
    const materialized = materializeAgentRunBundle({
      agentBoardRoot: this.env.agentBoardRoot,
      runId: request.runId,
      bundle: request.bundle,
      callerRole: agent.role_type,
      postId: request.postId,
      taskId: request.taskId,
      env: process.env,
    });

    try {
      const result = await this.executeMaterialized(request, materialized);
      return withExecutedWorkingDir(result, {
        workingDir: request.workingDir,
        worktreeName: request.worktreeName,
        shouldWorktree: this.shouldUseWorktree(request),
      });
    } finally {
      // 성공·실패·예외 경로 모두에서 평문 MCP 설정이 남지 않도록 즉시 삭제한다.
      materialized.cleanup();
    }
  }

  private async executeMaterialized(
    request: RunExecutionRequest,
    materialized: ReturnType<typeof materializeAgentRunBundle>
  ): Promise<RunExecutionResult> {
    const { agent } = request.bundle;
    const extraSecrets = [
      this.env.supabaseServiceRoleKey,
      this.env.aiGatewaySecret,
      this.env.apiToken,
    ].filter(Boolean);

    const shouldWorktree = this.shouldUseWorktree(request);

    const effectiveModelId =
      normalizeToolCapableModelId(agent.model_id, 'deepseek-4.1') ?? 'sonnet';
    const effectiveFallbackModelId = normalizeToolCapableModelId(agent.fallback_model_id, null);

    const args = buildClaudeArgs({
      prompt: request.prompt,
      agentsJsonPath: materialized.agentsJsonPath,
      mcpConfigPath: materialized.mcpConfigPath,
      agentSlug: materialized.agentSlug,
      modelId: effectiveModelId,
      fallbackModelId: effectiveFallbackModelId,
      reasoningEffort: agent.reasoning_effort,
      // 에이전트 프로필의 예산·턴 상한을 Claude CLI 실행 인자로 그대로 전달한다.
      maxBudgetUsd: agent.max_budget_usd > 0 ? agent.max_budget_usd : null,
      maxTurns: agent.max_turns > 0 ? agent.max_turns : null,
      permissionMode: agent.permission_mode,
      allowedTools: materialized.effectiveAllowedTools,
      disallowedTools: agent.disallowed_tools,
      resumeSessionId: normalizeClaudeResumeSessionId(request.resumeSessionId),
      worktreeName: shouldWorktree ? request.worktreeName : null,
    });

    const childEnv = buildGatewayChildEnv(this.env, process.env);

    let sessionId: string | null = normalizeClaudeResumeSessionId(request.resumeSessionId);
    let modelUsed: string | null = effectiveModelId;
    let finalText = '';
    let resultError: string | null = null;
    let inputTokens = 0;
    let outputTokens = 0;
    let costUsd = 0;
    let timeoutGuard: RunTimeoutGuard | null = null;
    let onAbort: (() => void) | null = null;

    try {
      const proc = Bun.spawn([this.env.claudeBin, ...args], {
        cwd: request.workingDir,
        env: childEnv,
        stdout: 'pipe',
        stderr: 'pipe',
      });

      const killProc = (): void => {
        terminateProcessTree(proc);
      };

      const guard = createRunTimeoutGuard({
        hardTimeoutMs: request.timeoutMs,
        idleTimeoutMs: request.idleTimeoutMs,
        onTimeout: () => {
          killProc();
        },
      });
      timeoutGuard = guard;

      onAbort = (): void => {
        killProc();
      };
      request.signal?.addEventListener('abort', onAbort, { once: true });

      const stderrPromise = (async (): Promise<string> => {
        const chunks: string[] = [];
        const errReader = proc.stderr.getReader();
        const errDecoder = new TextDecoder();
        try {
          while (true) {
            const { value, done } = await errReader.read();
            if (done) break;
            if (value.byteLength > 0) {
              guard.touch();
              chunks.push(errDecoder.decode(value, { stream: true }));
            }
          }
          const tail = errDecoder.decode();
          if (tail) chunks.push(tail);
        } catch {
          // 강제 종료 시 stderr 스트림 중단 무시
        }
        return chunks.join('');
      })();

      const reader = proc.stdout.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      // DB 로그 저장 지연이 Claude stdout 파이프를 막지 않도록 비동기 직렬 큐로 기록한다.
      let eventQueue: Promise<void> = Promise.resolve();
      const enqueueEvent = (ev: {
        eventType: StreamEventParsed['eventType'];
        message: string;
        payload?: Record<string, unknown>;
      }): void => {
        eventQueue = eventQueue
          .then(() => request.onEvent(ev))
          .catch(() => {
            // 일시적 로그 전송 오류는 본 실행을 중단시키지 않는다.
          });
      };

      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          if (value.byteLength > 0) {
            // 필터링 전 원본 스트림 바이트 수신 시점에 무응답 타이머를 리셋해 오탐을 방지한다.
            guard.touch();
          }
          buffer += decoder.decode(value, { stream: true });
          let newlineIdx = buffer.indexOf('\n');
          while (newlineIdx !== -1) {
            const line = buffer.slice(0, newlineIdx);
            buffer = buffer.slice(newlineIdx + 1);
            const parsed = parseClaudeStreamLine(line);
            if (parsed) {
              if (parsed.sessionId) sessionId = parsed.sessionId;
              if (parsed.model) modelUsed = parsed.model;
              if (parsed.inputTokens !== undefined) inputTokens = parsed.inputTokens;
              if (parsed.outputTokens !== undefined) outputTokens = parsed.outputTokens;
              if (parsed.costUsd !== undefined) costUsd = parsed.costUsd;
              if (parsed.finalText) finalText = parsed.finalText;
              if (parsed.errorDetail) resultError = parsed.errorDetail;

              enqueueEvent({
                eventType: parsed.eventType,
                message: maskSecrets(parsed.message, extraSecrets),
                payload: parsed.raw,
              });
            }
            newlineIdx = buffer.indexOf('\n');
          }
        }
      } catch {
        // 강제 종료 시 stdout 스트림 중단 무시
      }

      if (buffer.trim()) {
        const parsed = parseClaudeStreamLine(buffer);
        if (parsed) {
          if (parsed.finalText) finalText = parsed.finalText;
          if (parsed.errorDetail) resultError = parsed.errorDetail;
          enqueueEvent({
            eventType: parsed.eventType,
            message: maskSecrets(parsed.message, extraSecrets),
          });
        }
      }

      const [exitCode, stderrText] = await Promise.all([proc.exited, stderrPromise, eventQueue]);
      const timeoutReason = guard.reason;
      guard.clear();
      request.signal?.removeEventListener('abort', onAbort);
      onAbort = null;

      if (timeoutReason) {
        const timeoutMsg =
          timeoutReason === 'idle'
            ? `무응답 제한 시간(${Math.round((request.idleTimeoutMs ?? 0) / 1000)}초 동안 출력 없음)을 초과해 중단했어요.`
            : `전체 실행 제한 시간(${Math.round(request.timeoutMs / 1000)}초)을 초과해 중단했어요.`;
        return {
          success: false,
          executionMode: 'claude_direct',
          sessionId,
          modelUsed,
          finalText: maskSecrets(finalText, extraSecrets),
          inputTokens,
          outputTokens,
          costUsd,
          errorMessage: timeoutMsg,
        };
      }

      if (request.signal?.aborted) {
        return {
          success: false,
          executionMode: 'claude_direct',
          sessionId,
          modelUsed,
          finalText: maskSecrets(finalText, extraSecrets),
          inputTokens,
          outputTokens,
          costUsd,
          errorMessage: '사용자 요청 또는 일시정지로 실행을 취소했어요.',
        };
      }

      if (exitCode !== 0 || resultError) {
        const filteredStderr = stderrText
          .split(/\r?\n/)
          .filter((line) => line.trim() && !line.includes('[claude-code:unrecognized_model]'))
          .join('\n')
          .trim();
        const combinedErr =
          resultError || filteredStderr || stderrText.trim() || `exit code ${exitCode}`;
        const cleanedErr = maskSecrets(combinedErr, extraSecrets);
        return {
          success: false,
          executionMode: 'claude_direct',
          sessionId,
          modelUsed,
          finalText: maskSecrets(finalText, extraSecrets),
          inputTokens,
          outputTokens,
          costUsd,
          errorMessage: cleanedErr.slice(0, 1500),
        };
      }

      return {
        success: true,
        executionMode: 'claude_direct',
        sessionId,
        modelUsed,
        finalText: maskSecrets(finalText, extraSecrets),
        inputTokens,
        outputTokens,
        costUsd,
      };
    } finally {
      timeoutGuard?.clear();
      if (onAbort) {
        request.signal?.removeEventListener('abort', onAbort);
      }
    }
  }
}
