import type { GatewayModel, JobCatalogEntry } from './types';

export interface HealthBody {
  ok: boolean;
  service: string;
  jobs: number;
  upstreamConfigured: boolean;
  supabaseConfigured: boolean;
  timestamp: string;
}

export class JobExecuteError extends Error {
  readonly status: number;
  readonly body: unknown;

  constructor(status: number, body: unknown) {
    super(`job execution failed (${status})`);
    this.name = 'JobExecuteError';
    this.status = status;
    this.body = body;
  }
}

export async function fetchHealth(signal?: AbortSignal): Promise<HealthBody> {
  const response = await fetch('/health', { signal });
  if (!response.ok) throw new Error(`health failed (${response.status})`);
  return (await response.json()) as HealthBody;
}

export async function fetchCatalog(signal?: AbortSignal): Promise<JobCatalogEntry[]> {
  const response = await fetch('/jobs', { signal });
  if (!response.ok) throw new Error(`catalog failed (${response.status})`);
  const body = (await response.json()) as { data: JobCatalogEntry[] };
  return body.data;
}

/** 게이트웨이 모델 목록을 api-gateway 서버 프록시(GET /models)에서 가져온다. 전 제공사를 병합한다. */
export async function fetchModels(signal?: AbortSignal): Promise<GatewayModel[]> {
  const response = await fetch('/models?provider=all', { signal });
  if (!response.ok) throw new Error(`models failed (${response.status})`);
  const body = (await response.json()) as { data?: GatewayModel[] } | GatewayModel[];
  const data = Array.isArray(body) ? body : body.data;
  if (!Array.isArray(data)) throw new Error('models response has no data list');
  return data.filter(
    (model): model is GatewayModel =>
      typeof model === 'object' &&
      model !== null &&
      typeof (model as GatewayModel).id === 'string'
  );
}

/** 잡 1개를 서버에서 실행하고 envelope의 output만 돌려준다. */
export async function executeJob(
  jobId: string,
  input: Record<string, unknown>,
  token: string,
  signal?: AbortSignal
): Promise<unknown> {
  const response = await fetch(`/jobs/${encodeURIComponent(jobId)}/execute`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ input }),
    signal,
  });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new JobExecuteError(response.status, body);
  if (body && typeof body === 'object' && 'output' in body) {
    return (body as { output: unknown }).output;
  }
  return body;
}

export function describeExecuteError(error: unknown): string {
  if (error instanceof JobExecuteError) {
    const body = error.body;
    if (body && typeof body === 'object') {
      const err = (body as { error?: { message?: string; code?: string } }).error;
      if (err?.message) return `${err.code ? `[${err.code}] ` : ''}${err.message}`;
    }
    return JSON.stringify(body);
  }
  return error instanceof Error ? error.message : String(error);
}
