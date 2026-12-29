import { Elysia } from 'elysia';
import { type ApiGatewayEnv, hypeSupabaseConfig } from '../config/env.ts';
import type { JobRegistry } from '../domain/jobs/registry.ts';

interface EngineHealth {
  status?: string;
  env?: string;
  dry_run?: boolean;
  us_market_today?: { is_open: boolean; status_text: string };
  kr_market_today?: { is_open: boolean; status_text: string };
}

const ENGINE_HEALTH_TIMEOUT_MS = 2000;
const ENGINE_DOWN_TEXT = '분석 엔진과 연결할 수 없어요';

// 분석 엔진(FastAPI)이 응답하면 시장 개장 여부·환경 정보를 같이 돌려준다.
// 엔진 연결 실패 시 HTTP 503으로 응답해 service-hub 등 상태 체크가 장애를 인식하게 한다.
async function fetchEngineHealth(
  engineUrl: string | undefined,
  fetchImpl: typeof fetch
): Promise<EngineHealth | null> {
  if (!engineUrl) return null;
  try {
    const response = await fetchImpl(`${engineUrl}/health`, {
      signal: AbortSignal.timeout(ENGINE_HEALTH_TIMEOUT_MS),
    });
    if (!response.ok) return null;
    return (await response.json()) as EngineHealth;
  } catch {
    return null;
  }
}

export function createHealthRoute(
  env: ApiGatewayEnv,
  registry: JobRegistry,
  fetchImpl: typeof fetch = fetch
) {
  return new Elysia().get('/health', async ({ set }) => {
    const engine = await fetchEngineHealth(env.engineUrl, fetchImpl);
    if (!engine) set.status = 503;
    return {
      ok: engine !== null,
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
      engine: engine ? 'up' : 'down',
      status: engine ? (engine.status ?? 'healthy') : 'unhealthy',
      env: engine?.env ?? env.nodeEnv,
      dry_run: engine?.dry_run ?? true,
      us_market_today: engine?.us_market_today ?? { is_open: false, status_text: ENGINE_DOWN_TEXT },
      kr_market_today: engine?.kr_market_today ?? { is_open: false, status_text: ENGINE_DOWN_TEXT },
      timestamp: new Date().toISOString(),
    };
  });
}
