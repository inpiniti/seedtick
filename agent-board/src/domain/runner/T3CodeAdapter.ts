// T3CodeAdapter.ts - T3 Code ACP MCP 브릿지를 통한 스레드 생성·전송 실행 어댑터

import type { DaemonEnv } from '../../config/env.ts';
import { maskSecrets } from '../security/secretMasker.ts';
import type {
  ExecutionAdapter,
  RunExecutionRequest,
  RunExecutionResult,
} from './ExecutionAdapter.ts';

interface T3BridgeResponse {
  threadId?: string;
  id?: string;
  link?: string;
  error?: string;
  [key: string]: unknown;
}

/** 비-ASCII 문자를 안전한 JSON \uXXXX 이스케이프로 직렬화한다 (Windows stdin 파이프 호환). */
export function toAsciiSafeJson(payload: unknown): string {
  return JSON.stringify(payload).replace(/[\u0080-\uffff]/g, (ch) => {
    return `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`;
  });
}

export class T3CodeAdapter implements ExecutionAdapter {
  readonly mode = 't3_code' as const;

  constructor(private readonly env: DaemonEnv) {}

  async isAvailable(): Promise<boolean> {
    return Boolean(this.env.t3AcpMcpCall);
  }

  private async callT3Mcp(
    toolName: string,
    payload: Record<string, unknown>
  ): Promise<T3BridgeResponse> {
    if (!this.env.t3AcpMcpCall) {
      throw new Error('T3_ACP_MCP_CALL 브릿지가 설정되지 않았습니다.');
    }
    const encoded = toAsciiSafeJson(payload);
    const proc = Bun.spawn([this.env.t3AcpMcpCall, toolName, '-'], {
      stdin: new Blob([encoded]),
      stdout: 'pipe',
      stderr: 'pipe',
    });
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);

    if (exitCode !== 0) {
      throw new Error(stderr.trim() || `T3 MCP(${toolName}) 종료 코드 ${exitCode}`);
    }
    try {
      return JSON.parse(stdout) as T3BridgeResponse;
    } catch {
      return { raw: stdout.trim() };
    }
  }

  async execute(request: RunExecutionRequest): Promise<RunExecutionResult> {
    const extraSecrets = [this.env.supabaseServiceRoleKey, this.env.aiGatewaySecret].filter(
      Boolean
    );
    const { agent } = request.bundle;

    if (!(await this.isAvailable())) {
      return {
        success: false,
        executionMode: 't3_code',
        finalText: '',
        inputTokens: 0,
        outputTokens: 0,
        costUsd: 0,
        errorMessage:
          'T3 Code 브릿지(T3_ACP_MCP_CALL)가 현재 프로세스에 연결되지 않았습니다. claude_direct 폴백 또는 T3 Code 환경에서 데몬을 실행해 주세요.',
      };
    }

    try {
      await request.onEvent({
        eventType: 'system',
        message: `T3 Code 스레드 실행 요청 (${agent.display_name})`,
      });

      const title = `[Agent Board] ${agent.display_name}${request.postId ? ` · ${request.postId.slice(0, 8)}` : ''}`;
      const res = await this.callT3Mcp('create_threads', {
        threads: [
          {
            title,
            prompt: request.prompt,
            runtimeMode: 'auto-accept-edits',
            ...(this.env.t3ProjectId ? { target: { projectId: this.env.t3ProjectId } } : {}),
          },
        ],
      });

      const threads = Array.isArray(res.threads)
        ? (res.threads as Array<{ id?: string; threadId?: string; link?: string }>)
        : [];
      const first = threads[0];
      const threadId = first?.threadId ?? first?.id ?? res.threadId ?? res.id ?? null;

      await request.onEvent({
        eventType: 'status',
        message: threadId
          ? `T3 Code 스레드(${threadId})에 작업을 전달했어요.`
          : 'T3 Code에 스레드 요청을 전달했어요.',
        payload: { threadId },
      });

      return {
        success: true,
        executionMode: 't3_code',
        t3ThreadId: threadId,
        modelUsed: agent.model_id,
        finalText: maskSecrets(
          threadId
            ? `T3 Code 스레드(${threadId})에서 작업을 시작했어요.`
            : 'T3 Code 스레드에 작업을 위임했어요.',
          extraSecrets
        ),
        inputTokens: 0,
        outputTokens: 0,
        costUsd: 0,
      };
    } catch (error) {
      const msg = maskSecrets(error instanceof Error ? error.message : String(error), extraSecrets);
      await request.onEvent({
        eventType: 'error',
        message: `T3 Code 어댑터 호출 실패: ${msg}`,
      });
      return {
        success: false,
        executionMode: 't3_code',
        finalText: '',
        inputTokens: 0,
        outputTokens: 0,
        costUsd: 0,
        errorMessage: msg,
      };
    }
  }
}
