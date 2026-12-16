import { Elysia } from 'elysia';
import type { ApiGatewayEnv } from '../config/env.ts';
import type { JobRegistry } from '../domain/jobs/registry.ts';

export function createHealthRoute(env: ApiGatewayEnv, registry: JobRegistry) {
  return new Elysia()
    .get('/', () => ({
      ok: true,
      service: 'api-gateway',
      description: 'Reportist API Gateway job server (LLM jobs + Supabase CRUD)',
      endpoints: {
        health: '/health',
        jobs: '/jobs',
        jobDetail: 'GET /jobs/:jobId',
        execute: 'POST /jobs/:jobId/execute',
      },
      jobs: registry.list().map((job) => job.id),
    }))
    .get('/health', () => ({
      ok: true,
      service: 'api-gateway',
      jobs: registry.size,
      upstreamConfigured: Boolean(env.upstreamGatewaySecret),
      supabaseConfigured: Boolean(env.supabaseUrl && env.supabaseKey),
      timestamp: new Date().toISOString(),
    }));
}
