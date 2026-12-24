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
