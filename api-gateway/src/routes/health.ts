import { Elysia } from 'elysia';
import { type ApiGatewayEnv, hypeSupabaseConfig } from '../config/env.ts';
import type { JobRegistry } from '../domain/jobs/registry.ts';

export function createHealthRoute(env: ApiGatewayEnv, registry: JobRegistry) {
  return new Elysia().get('/health', () => ({
    ok: true,
    service: 'api-gateway',
    jobs: registry.size,
    upstreamConfigured: Boolean(env.upstreamGatewaySecret),
    orcarouterConfigured: Boolean(env.orcarouterApiKey),
    supabaseConfigured: Boolean(env.supabaseUrl && env.supabaseKey),
    hypeSupabaseConfigured: (() => {
      const config = hypeSupabaseConfig(env);
      return Boolean(config.url && config.key);
    })(),
    hypeDailyCollect: Boolean(env.hypeDailyCollect),
    timestamp: new Date().toISOString(),
  }));
}
