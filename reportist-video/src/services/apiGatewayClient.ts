import type { GatewayConfig } from '../types/gateway.ts';

// AI 호출은 전부 api-gateway 잡 실행(POST /jobs/:id/execute)으로 보낸다.
// 클라이언트는 로컬에서 추출한 프레임/원문만 보내고, 프롬프트와 AI 게이트웨이 호출은 서버가 한다.
const configuredApiGatewayUrl = (import.meta.env.VITE_API_GATEWAY_URL as string | undefined)?.trim();
export const DEFAULT_API_GATEWAY_URL = configuredApiGatewayUrl
  ? configuredApiGatewayUrl.replace(/\/+$/, '')
  : 'https://younginpiniti-api-gateway.hf.space';

/**
 * api-gateway 실행 시크릿 (API_GATEWAY_SECRET와 같은 값).
 * 주의: VITE_ 접두사 값은 클라이언트 번들에 포함되므로 추출할 수 있다.
 * 코드에 하드코딩한 공용 시크릿은 두지 않으며, 배포 환경에서만 주입한다.
 * 로컬 개발(api-gateway 무인증 모드)에서는 비워 둬도 된다.
 */
export const DEFAULT_API_GATEWAY_SECRET =
  (import.meta.env.VITE_API_GATEWAY_SECRET as string | undefined)?.trim() || '';

export const DEFAULT_CONFIG: GatewayConfig = {
  baseUrl: DEFAULT_API_GATEWAY_URL,
  gatewaySecret: DEFAULT_API_GATEWAY_SECRET,
};

export class ApiGatewayExecuteError extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = 'ApiGatewayExecuteError';
    this.status = status;
    this.code = code;
  }
}

export interface ExecuteApiGatewayJobOptions {
  config?: GatewayConfig;
  signal?: AbortSignal;
  headers?: Record<string, string>;
  timeoutMs?: number;
}

function combineSignals(
  parent: AbortSignal | undefined,
  timeoutMs: number | undefined
): { signal: AbortSignal | undefined; clear: () => void } {
  if (!timeoutMs || timeoutMs <= 0) return { signal: parent, clear: () => {} };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('요청 시간이 초과했어요')), timeoutMs);
  if (parent) {
    if (parent.aborted) {
      controller.abort(parent.reason);
    } else {
      parent.addEventListener('abort', () => controller.abort(parent.reason), { once: true });
    }
  }
  return { signal: controller.signal, clear: () => clearTimeout(timer) };
}

/** api-gateway 잡 1개를 실행하고 envelope의 output만 돌려준다. */
export async function executeApiGatewayJob<T = unknown>(
  jobId: string,
  input: Record<string, unknown>,
  options: ExecuteApiGatewayJobOptions = {}
): Promise<T> {
  const config = options.config ?? DEFAULT_CONFIG;
  const { signal, clear } = combineSignals(options.signal, options.timeoutMs);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...options.headers,
  };
  if (config.gatewaySecret) {
    headers.Authorization = `Bearer ${config.gatewaySecret}`;
  }

  let response: Response;
  try {
    response = await fetch(
      `${config.baseUrl.replace(/\/+$/, '')}/jobs/${encodeURIComponent(jobId)}/execute`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({ input }),
        signal,
      }
    );
  } catch (err) {
    if (options.signal?.aborted) throw err;
    throw new ApiGatewayExecuteError(
      0,
      err instanceof Error ? err.message : 'API 게이트웨이에 연결하지 못했어요'
    );
  } finally {
    clear();
  }

  const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  const errorObj =
    body && typeof body === 'object' ? (body.error as Record<string, unknown> | undefined) : undefined;
  const message =
    typeof errorObj?.message === 'string'
      ? errorObj.message
      : `API 게이트웨이 요청에 실패했어요 (${response.status})`;
  const code = typeof errorObj?.code === 'string' ? errorObj.code : undefined;

  if (!response.ok || body?.ok === false) {
    throw new ApiGatewayExecuteError(response.status, message, code);
  }
  if (body && typeof body === 'object' && 'output' in body) {
    return body.output as T;
  }
  return body as T;
}
