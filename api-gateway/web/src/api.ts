import type { HealthBody, JobCatalogEntry } from './types';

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

export interface ExecuteJobResult {
  status: number;
  body: unknown;
  durationMs: number;
}

/**
 * 잡 1개를 테스트 실행한다. HTTP 오류도 throw하지 않고 body째 반환해
 * 화면이 상태 코드와 에러 메시지를 그대로 보여줄 수 있게 한다.
 * 네트워크 실패/중단만 throw한다.
 */
export async function executeJob(
  jobId: string,
  input: Record<string, unknown>,
  token: string,
  signal?: AbortSignal
): Promise<ExecuteJobResult> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token.trim()) headers.Authorization = `Bearer ${token.trim()}`;
  const started = Date.now();
  const response = await fetch(`/jobs/${encodeURIComponent(jobId)}/execute`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ input }),
    signal,
  });
  const body: unknown = await response.json().catch(() => null);
  const envelopeDuration =
    body && typeof body === 'object' && 'durationMs' in body
      ? (body as { durationMs?: unknown }).durationMs
      : undefined;
  return {
    status: response.status,
    body,
    durationMs:
      typeof envelopeDuration === 'number' ? envelopeDuration : Date.now() - started,
  };
}
