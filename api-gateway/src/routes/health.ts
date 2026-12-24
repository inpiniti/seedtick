import { Elysia } from 'elysia';
import { type ApiGatewayEnv, hypeSupabaseConfig } from '../config/env.ts';
import type { JobRegistry } from '../domain/jobs/registry.ts';

export function createHealthRoute(env: ApiGatewayEnv, registry: JobRegistry) {
  return new Elysia().get('/health', () => ({
    ok: true,
    service: 'api-gateway',
    jobs: registry.size,
    upstreamConfigured: Boolean(env.upstreamGatewaySecret),
    supabaseConfigured: Boolean(env.supabaseUrl && env.supabaseKey),
    hypeSupabaseConfigured: (() => {
      const config = hypeSupabaseConfig(env);
      return Boolean(config.url && config.key);
    })(),
    hypeDailyCollect: Boolean(env.hypeDailyCollect),
    // 키 값 자체는 노출하지 않고 프로바이더별 설정 여부만 드러낸다.
    providersConfigured: {
      fred: Boolean(env.fredApiKey),
      eia: Boolean(env.eiaApiKey),
      bls: Boolean(env.blsApiKey),
      cftc: Boolean((env.cftcApiKeyId && env.cftcApiKeySecret) || env.cftcApiKey),
      congress: Boolean(env.congressApiKey),
      usda: Boolean(env.usdaApiKey),
      fdc: Boolean(env.fdcApiKey ?? env.usdaApiKey),
    },
    timestamp: new Date().toISOString(),
  }));
}
