export type YoutubeFetchMode = 'auto' | 'direct' | 'curl' | 'relay';

export interface ApiGatewayEnv {
  port: number;
  nodeEnv: string;
  /** NODE_ENV=production 이거나 HF Space(SPACE_ID 자동 주입)면 true */
  isProduction: boolean;
  /** 본 서비스 실행 엔드포인트 인증 시크릿 (API_GATEWAY_SECRET) */
  apiGatewaySecret: string;
  /** seedtick-auth v1 토큰 서명 검증 시크릿 (선택, 미설정 시 기존 시크릿 인증만 동작) */
  authTokenSecret?: string;
  /** Reportist AI Gateway 루트 URL (/v1 미포함) */
  upstreamGatewayUrl: string;
  /** 업스트림 게이트웨이 시크릿 (REPORTIST_AI_GATEWAY_SECRET, 폴백 GATEWAY_SECRET) */
  upstreamGatewaySecret: string;
  /** supabase.crud 잡 기본값 (잡 입력 url/key가 없을 때 사용) */
  supabaseUrl: string;
  supabaseKey: string;
  /** 하이프 아카이브 전용 Supabase (없으면 supabaseUrl/supabaseKey로 폴백) */
  hypeSupabaseUrl?: string;
  hypeSupabaseKey?: string;
  /** 프로세스 내 일별 수집 스케줄러 사용 여부 (HYPE_DAILY_COLLECT=1) */
  hypeDailyCollect?: boolean;
  /** 일별 수집 1회당 AI 요약 생성 상한 */
  hypeSummaryLimit?: number;
  /** 하이프 요약 생성에 쓸 LLM 모델 (미지정 시 게이트웨이 기본 모델) */
  hypeLlmModel?: string;
  /** 유튜브 fetch 전송 방식 (auto=직접→curl→릴레이, 기본 auto) */
  youtubeFetchMode?: YoutubeFetchMode;
  /** 유튜브 릴레이 URL. `{url}` 템플릿이면 쿼리형 커스텀 릴레이, 아니면 Jina Reader base URL */
  youtubeRelayUrl?: string;
  /** 릴레이 인증 토큰 (선택. Authorization: Bearer로 전달) */
  youtubeRelayToken?: string;
  /** Jina Reader API 키 (선택, YOUTUBE_RELAY_TOKEN 미지정 시 릴레이 토큰으로 사용) */
  jinaApiKey?: string;
  /** FRED API 키 (macro.fredSeries 필수) */
  fredApiKey?: string;
  /** EIA API 키 (macro.eiaSeries 필수) */
  eiaApiKey?: string;
  /** BLS 등록 키 (없으면 제한된 조회, macro.blsSeries 선택) */
  blsApiKey?: string;
  /** CFTC Socrata API 키 ID + Secret 쌍 (있으면 Basic 인증, macro.cftcCot 선택) */
  cftcApiKeyId?: string;
  cftcApiKeySecret?: string;
  /** CFTC Socrata 앱 토큰 (선택, 있으면 X-App-Token으로 함께 전송) */
  cftcApiKey?: string;
  /** Congress.gov API 키 (macro.congressBills 필수) */
  congressApiKey?: string;
  /** USDA QuickStats(NASS) API 키 (usda.quickStats 필수). FoodData Central 키와 별개입니다. */
  usdaApiKey?: string;
  /** USDA FoodData Central(FDC) API 키 (fdc.foods 필수, 없으면 usdaApiKey로 폴백) */
  fdcApiKey?: string;
  /** 내장 분석 엔진(FastAPI, engine/) 주소. /api/* 요청을 여기로 프록시한다. */
  engineUrl?: string;
}

/** 하이프 수집/조회용 Supabase 접속 정보 (HYPE_SUPABASE_* 우선, SUPABASE_* 폴백). */
export function hypeSupabaseConfig(env: ApiGatewayEnv): { url: string; key: string } {
  return {
    url: env.hypeSupabaseUrl ?? env.supabaseUrl,
    key: env.hypeSupabaseKey ?? env.supabaseKey,
  };
}

export const DEFAULT_UPSTREAM_GATEWAY_URL = 'https://younginpiniti-ai-gateway.hf.space';
export const DEFAULT_ENGINE_URL = 'http://127.0.0.1:8000';
// 하이프 아카이브 Vercel 프로젝트에 함께 배포되는 유튜브 릴레이 함수.
// HF Space IP는 YouTube가 막지만 Vercel 함수에서는 정상 접근된다.
export const DEFAULT_YOUTUBE_RELAY_URL = 'https://hype-archive.vercel.app/api/relay?url={url}';

export function loadEnv(source: Record<string, string | undefined> = process.env): ApiGatewayEnv {
  const parsedPort = source.PORT ? Number.parseInt(source.PORT, 10) : 7860;
  const nodeEnv = source.NODE_ENV?.trim() ?? '';
  return {
    port: Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 7860,
    nodeEnv,
    isProduction: nodeEnv === 'production' || Boolean(source.SPACE_ID?.trim()),
    apiGatewaySecret: source.API_GATEWAY_SECRET?.trim() ?? '',
    authTokenSecret: source.AUTH_TOKEN_SECRET?.trim() || undefined,
    upstreamGatewayUrl:
      source.REPORTIST_AI_GATEWAY_URL?.trim().replace(/\/+$/, '') || DEFAULT_UPSTREAM_GATEWAY_URL,
    upstreamGatewaySecret:
      source.REPORTIST_AI_GATEWAY_SECRET?.trim() || source.GATEWAY_SECRET?.trim() || '',
    supabaseUrl: source.SUPABASE_URL?.trim().replace(/\/+$/, '') ?? '',
    supabaseKey: source.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? '',
    hypeSupabaseUrl: source.HYPE_SUPABASE_URL?.trim().replace(/\/+$/, '') || undefined,
    hypeSupabaseKey: source.HYPE_SUPABASE_SERVICE_ROLE_KEY?.trim() || undefined,
    hypeDailyCollect: source.HYPE_DAILY_COLLECT?.trim() === '1',
    hypeSummaryLimit: (() => {
      const parsed = source.HYPE_SUMMARY_LIMIT
        ? Number.parseInt(source.HYPE_SUMMARY_LIMIT, 10)
        : Number.NaN;
      return Number.isFinite(parsed) ? Math.min(200, Math.max(0, parsed)) : 20;
    })(),
    hypeLlmModel: source.HYPE_LLM_MODEL?.trim() || undefined,
    youtubeFetchMode: (() => {
      const raw = source.YOUTUBE_FETCH_MODE?.trim().toLowerCase();
      if (raw === 'direct' || raw === 'curl' || raw === 'relay' || raw === 'auto') return raw;
      return 'auto';
    })(),
    youtubeRelayUrl: (() => {
      const raw = source.YOUTUBE_RELAY_URL?.trim();
      if (raw && /^(off|none|0|false)$/i.test(raw)) return undefined;
      const base = raw || DEFAULT_YOUTUBE_RELAY_URL;
      // 템플릿({url})은 쿼리형 커스텀 릴레이, 그 외에는 경로 뒤에 원본 URL을 붙이는 Jina 스타일이다.
      if (base.includes('{url}')) return base;
      return base.endsWith('/') ? base : `${base}/`;
    })(),
    youtubeRelayToken: source.YOUTUBE_RELAY_TOKEN?.trim() || undefined,
    jinaApiKey: source.JINA_API_KEY?.trim() || undefined,
    fredApiKey: source.FRED_API_KEY?.trim() || undefined,
    eiaApiKey: source.EIA_API_KEY?.trim() || undefined,
    blsApiKey: source.BLS_API_KEY?.trim() || undefined,
    cftcApiKeyId: source.CFTC_API_KEY_ID?.trim() || undefined,
    cftcApiKeySecret: source.CFTC_API_KEY_SECRET?.trim() || undefined,
    cftcApiKey: source.CFTC_API_KEY?.trim() || undefined,
    congressApiKey: source.CONGRESS_API_KEY?.trim() || undefined,
    usdaApiKey: source.USDA_API_KEY?.trim() || undefined,
    fdcApiKey: source.FDC_API_KEY?.trim() || undefined,
    engineUrl: source.ANALYZER_ENGINE_URL?.trim().replace(/\/+$/, '') || DEFAULT_ENGINE_URL,
  };
}

export const env: ApiGatewayEnv = loadEnv();
