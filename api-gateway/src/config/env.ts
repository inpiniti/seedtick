export interface ApiGatewayEnv {
  port: number;
  nodeEnv: string;
  /** NODE_ENV=production 이거나 HF Space(SPACE_ID 자동 주입)면 true */
  isProduction: boolean;
  /** 본 서비스 실행 엔드포인트 인증 시크릿 (API_GATEWAY_SECRET) */
  apiGatewaySecret: string;
  /** Reportist AI Gateway 루트 URL (/v1 미포함) */
  upstreamGatewayUrl: string;
  /** 업스트림 게이트웨이 시크릿 (REPORTIST_AI_GATEWAY_SECRET, 폴백 GATEWAY_SECRET) */
  upstreamGatewaySecret: string;
  /** OrcaRouter 루트 URL (/v1 미포함, 기본값 https://www.orcarouter.ai/api) */
  orcarouterUrl: string;
  /** OrcaRouter API 키 (ORCAROUTER_API_KEY). 없으면 orcarouter 잡 실행이 차단된다 */
  orcarouterApiKey: string;
  /** supabase.crud 잡 기본값 (잡 입력 url/key가 없을 때 사용) */
  supabaseUrl: string;
  supabaseKey: string;
}

export const DEFAULT_UPSTREAM_GATEWAY_URL = 'https://younginpiniti-ai-gateway.hf.space';
export const DEFAULT_ORCAROUTER_URL = 'https://www.orcarouter.ai/api';

export function loadEnv(source: Record<string, string | undefined> = process.env): ApiGatewayEnv {
  const parsedPort = source.PORT ? Number.parseInt(source.PORT, 10) : 7860;
  const nodeEnv = source.NODE_ENV?.trim() ?? '';
  return {
    port: Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 7860,
    nodeEnv,
    isProduction: nodeEnv === 'production' || Boolean(source.SPACE_ID?.trim()),
    apiGatewaySecret: source.API_GATEWAY_SECRET?.trim() ?? '',
    upstreamGatewayUrl:
      source.REPORTIST_AI_GATEWAY_URL?.trim().replace(/\/+$/, '') || DEFAULT_UPSTREAM_GATEWAY_URL,
    upstreamGatewaySecret:
      source.REPORTIST_AI_GATEWAY_SECRET?.trim() || source.GATEWAY_SECRET?.trim() || '',
    orcarouterUrl:
      source.ORCAROUTER_URL?.trim().replace(/\/+$/, '') || DEFAULT_ORCAROUTER_URL,
    orcarouterApiKey: source.ORCAROUTER_API_KEY?.trim() ?? '',
    supabaseUrl: source.SUPABASE_URL?.trim().replace(/\/+$/, '') ?? '',
    supabaseKey: source.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? '',
  };
}

export const env: ApiGatewayEnv = loadEnv();
