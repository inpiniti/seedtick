import type { ApiGatewayEnv } from '../../config/env.ts';
import { GatewayClient } from '../clients/GatewayClient.ts';
import { SupabaseClient } from '../clients/SupabaseClient.ts';
import { type GatewayModel, normalizeGatewayModels } from '../modelCatalog.ts';
import type { JobDefinition } from '../types.ts';
import { type JobCatalogEntry, toCatalogEntry } from '../types.ts';
import { createLlmJobs } from './llmJobs.ts';
import { createOpenbbJobs } from './openbbJobs.ts';
import { createSupabaseJob } from './supabaseJob.ts';
import { createStockJobs } from './stockJobs.ts';
import { createVideoJobs } from './videoJobs.ts';
import { createYoutubeJobs } from './youtubeJobs.ts';

export interface RegistryDeps {
  env: ApiGatewayEnv;
  fetchImpl?: typeof fetch;
}

export class JobRegistry {
  private readonly jobs = new Map<string, JobDefinition>();
  private readonly gateway: GatewayClient | undefined;

  constructor(jobs: JobDefinition[], gateway?: GatewayClient) {
    for (const job of jobs) this.jobs.set(job.id, job);
    this.gateway = gateway;
  }

  /** 업스트림 게이트웨이 모델 목록(GET /v1/models)을 정규화해 반환한다. */
  async listModels(signal?: AbortSignal): Promise<GatewayModel[]> {
    if (!this.gateway) return [];
    const raw = await this.gateway.getJson('/v1/models', {}, signal);
    return normalizeGatewayModels(raw);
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
  return new JobRegistry(
    [
      ...createLlmJobs(gateway, fetchImpl),
      ...createVideoJobs(gateway),
      ...createStockJobs(deps.env, fetchImpl),
      ...createOpenbbJobs(deps.env, fetchImpl),
      createSupabaseJob(supabase, deps.env),
      ...createYoutubeJobs(fetchImpl, { gateway, supabase, env: deps.env }),
    ],
    gateway
  );
}
