import type { ApiGatewayEnv } from '../../config/env.ts';
import { GatewayClient } from '../clients/GatewayClient.ts';
import { SupabaseClient } from '../clients/SupabaseClient.ts';
import type { JobDefinition } from '../types.ts';
import { type JobCatalogEntry, toCatalogEntry } from '../types.ts';
import { createLlmJobs } from './llmJobs.ts';
import { createSupabaseJob } from './supabaseJob.ts';

export interface RegistryDeps {
  env: ApiGatewayEnv;
  fetchImpl?: typeof fetch;
}

export class JobRegistry {
  private readonly jobs = new Map<string, JobDefinition>();

  constructor(jobs: JobDefinition[]) {
    for (const job of jobs) this.jobs.set(job.id, job);
  }

  get(id: string): JobDefinition | undefined {
    return this.jobs.get(id);
  }

  list(): JobDefinition[] {
    return [...this.jobs.values()];
  }

  catalog(): JobCatalogEntry[] {
    return this.list().map(toCatalogEntry);
  }

  get size(): number {
    return this.jobs.size;
  }
}

export function createJobRegistry(deps: RegistryDeps): JobRegistry {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const gateway = new GatewayClient({
    baseUrl: deps.env.upstreamGatewayUrl,
    secret: deps.env.upstreamGatewaySecret,
    fetchImpl,
  });
  const supabase = new SupabaseClient({ fetchImpl });
  return new JobRegistry([
    ...createLlmJobs(gateway, fetchImpl),
    createSupabaseJob(supabase, deps.env),
  ]);
}
