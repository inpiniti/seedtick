import type { ApiGatewayEnv } from '../../config/env.ts';
import { GatewayClient } from '../clients/GatewayClient.ts';
import { SupabaseClient } from '../clients/SupabaseClient.ts';
import { type GatewayModel, normalizeGatewayModels } from '../modelCatalog.ts';
import { PROVIDER_IDS, type LlmProviderId } from '../providers.ts';
import type { JobDefinition } from '../types.ts';
import { type JobCatalogEntry, toCatalogEntry } from '../types.ts';
import { createLlmJobs } from './llmJobs.ts';
import { createSupabaseJob } from './supabaseJob.ts';
import { createYoutubeJobs } from './youtubeJobs.ts';

export interface RegistryDeps {
  env: ApiGatewayEnv;
  fetchImpl?: typeof fetch;
}

export class JobRegistry {
  private readonly jobs = new Map<string, JobDefinition>();
  private readonly clients: Record<LlmProviderId, GatewayClient> | undefined;

  constructor(
    jobs: JobDefinition[],
    clients?: Record<LlmProviderId, GatewayClient>
  ) {
    for (const job of jobs) this.jobs.set(job.id, job);
    this.clients = clients;
  }

  /** 제공사별 모델 목록(GET /v1/models)을 정규화해 반환한다. 'all'은 전 제공사를 병합한다. */
  async listModels(
    provider: LlmProviderId | 'all' = 'reportist',
    signal?: AbortSignal
  ): Promise<GatewayModel[]> {
    if (!this.clients) return [];
    const fetchFor = async (id: LlmProviderId): Promise<GatewayModel[]> => {
      const raw = await this.clients?.[id].getJson('/v1/models', {}, signal);
      return normalizeGatewayModels(raw, id);
    };
    if (provider === 'all') {
      const settled = await Promise.allSettled(PROVIDER_IDS.map(fetchFor));
      const merged: GatewayModel[] = [];
      let firstError: unknown;
      for (const result of settled) {
        if (result.status === 'fulfilled') merged.push(...result.value);
        else firstError ??= result.reason;
      }
      if (merged.length === 0 && firstError) throw firstError;
      return merged;
    }
    return fetchFor(provider);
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
  const clients: Record<LlmProviderId, GatewayClient> = {
    reportist: new GatewayClient({
      baseUrl: deps.env.upstreamGatewayUrl,
      secret: deps.env.upstreamGatewaySecret,
      fetchImpl,
    }),
    orcarouter: new GatewayClient({
      baseUrl: deps.env.orcarouterUrl,
      secret: deps.env.orcarouterApiKey,
      fetchImpl,
    }),
  };
  const supabase = new SupabaseClient({ fetchImpl });
  return new JobRegistry(
    [
      ...createLlmJobs(clients, fetchImpl),
      createSupabaseJob(supabase, deps.env),
      ...createYoutubeJobs(fetchImpl, { gateway: clients.reportist, supabase, env: deps.env }),
    ],
    clients
  );
}
