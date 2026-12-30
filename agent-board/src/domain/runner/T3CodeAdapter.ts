// T3CodeAdapter.ts - T3 Code ACP MCP 브릿지를 통한 스레드 생성·전송 실행 어댑터

import type { DaemonEnv } from '../../config/env.ts';
import { maskSecrets } from '../security/secretMasker.ts';
import type { PermissionMode } from '../types.ts';
import type {
  ExecutionAdapter,
  RunExecutionRequest,
  RunExecutionResult,
} from './ExecutionAdapter.ts';

/** T3 Code ACP 브릿지가 지원하는 런타임 모드 목록 */
export const T3_RUNTIME_MODES = [
  'approval-required',
  'auto-accept-edits',
  'auto',
  'full-access',
] as const;
export type T3RuntimeMode = (typeof T3_RUNTIME_MODES)[number];

/**
 * 에이전트 권한 모드를 T3 Code runtimeMode로 매핑한다.
 * T3에는 read-only 전용 모드가 없어 가장 보수적인 approval-required(편집 시 승인 필요)로 매핑하고,
 * workspace_write는 auto-accept-edits, full_tools는 full-access로 허용한다.
 */
export function mapT3RuntimeMode(mode?: PermissionMode): T3RuntimeMode {
  if (mode === 'read_only') return 'approval-required';
  if (mode === 'full_tools') return 'full-access';
  return 'auto-accept-edits';
}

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
            runtimeMode: mapT3RuntimeMode(agent.permission_mode),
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
        // 스레드 생성은 작업 위임 접수일 뿐 완료가 아니므로 데몬이 즉시 done으로 승격하지 않게 표시한다.
        pending: true,
        // 토큰·비용은 T3 Code 내부에서 발생하므로 게시판의 0은 '0원'이 아니라 '미집계'이다.
        usageTracked: false,
        executionMode: 't3_code',
        t3ThreadId: threadId,
        modelUsed: agent.model_id,
        finalText: maskSecrets(
          threadId
            ? `T3 Code 스레드(${threadId})에 작업을 위임했어요. 완료 여부와 비용은 T3 Code에서 확인해 주세요.`
            : 'T3 Code 스레드에 작업을 위임했어요. 완료 여부와 비용은 T3 Code에서 확인해 주세요.',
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
