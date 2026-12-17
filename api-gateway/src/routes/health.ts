import { Elysia } from 'elysia';
import type { ApiGatewayEnv } from '../config/env.ts';
import type { JobRegistry } from '../domain/jobs/registry.ts';

export function createHealthRoute(env: ApiGatewayEnv, registry: JobRegistry) {
  return new Elysia().get('/health', () => ({
    ok: true,
    service: 'api-gateway',
    jobs: registry.size,
    upstreamConfigured: Boolean(env.upstreamGatewaySecret),
    orcarouterConfigured: Boolean(env.orcarouterApiKey),
    supabaseConfigured: Boolean(env.supabaseUrl && env.supabaseKey),
    timestamp: new Date().toISOString(),
  }));
}
