import { Elysia } from 'elysia';
import { type ApiGatewayEnv, loadEnv } from './config/env.ts';
import { createJobRegistry } from './domain/jobs/registry.ts';
import { type EngineRouteOptions, createEngineRoute } from './routes/engine.ts';
import { createHealthRoute } from './routes/health.ts';
import { createHypeRoute } from './routes/hype.ts';
import { createJobsRoute } from './routes/jobs.ts';
import { createModelsRoute } from './routes/models.ts';
import { DEFAULT_WEB_DIST_DIR, createUiRoute } from './routes/ui.ts';

export interface CreateAppOptions {
  env?: ApiGatewayEnv;
  fetchImpl?: typeof fetch;
  webDistDir?: string;
  engineProxy?: EngineRouteOptions;
}

export function createApp(options: CreateAppOptions = {}) {
  const env = options.env ?? loadEnv();
  const registry = createJobRegistry({ env, fetchImpl: options.fetchImpl });
  return new Elysia()
    .onRequest(({ set }) => {
      set.headers['access-control-allow-origin'] = '*';
      set.headers['access-control-allow-methods'] = 'GET, POST, PUT, PATCH, DELETE, OPTIONS';
      set.headers['access-control-max-age'] = '600';
      set.headers['access-control-allow-headers'] = 'Content-Type, Authorization';
    })
    .options('/*', ({ set }) => {
      set.status = 204;
      return '';
    })
    .use(createHealthRoute(env, registry, options.fetchImpl))
    .use(createEngineRoute(env, options.fetchImpl, options.engineProxy))
    .use(createHypeRoute(env, options.fetchImpl))
    .use(createJobsRoute(env, registry))
    .use(createModelsRoute(registry))
    .use(
      createUiRoute(
        options.webDistDir ?? DEFAULT_WEB_DIST_DIR,
        registry.list().map((job) => job.id)
      )
    );
}

export const app = createApp();
