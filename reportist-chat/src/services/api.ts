// services/api.ts - Gateway API 호출 및 모델 캐시 서비스

import type {
  ChatAttachment,
  FreeModelMeta,
  GatewayConfig,
  GeneratedImageData,
  ReasoningEffortOption,
} from '../types/chat.ts';

export const DEFAULT_GATEWAY_URL = 'https://seedtick-ai-gateway.vercel.app';
export const DEFAULT_AUTH_SERVICE_URL = 'https://auth-lilac-sigma.vercel.app';

const rawAuthServiceUrl = import.meta.env.VITE_AUTH_SERVICE_URL;
export const AUTH_SERVICE_URL =
  typeof rawAuthServiceUrl === 'string' && rawAuthServiceUrl.trim()
    ? rawAuthServiceUrl.trim().replace(/\/+$/, '')
    : DEFAULT_AUTH_SERVICE_URL;

// URL 정규화: 프로토콜 누락(예: seedtick-ai-gateway.vercel.app), 잘못된 호스트 결합, 후행 슬래시 등 자동 보정
export function normalizeBaseUrl(rawUrl?: string): string {
  if (!rawUrl || !rawUrl.trim()) {
    return DEFAULT_GATEWAY_URL;
  }
  let url = rawUrl.trim();

  // 이전 세션에서 잘못 합성된 URL 보정 (예: reportist-chat.vercel.app/seedtick-ai-gateway.vercel.app)
  if (url.includes('reportist-chat.vercel.app/seedtick-ai-gateway.vercel.app')) {
    return DEFAULT_GATEWAY_URL;
  }

  // 끝에 슬래시 제거
  url = url.replace(/\/+$/, '');

  // 프로토콜이 누락된 경우 (seedtick-ai-gateway.vercel.app 등)
  if (!/^https?:\/\//i.test(url)) {
    if (url.startsWith('localhost') || url.startsWith('127.0.0.1')) {
      url = `http://${url}`;
    } else {
      url = `https://${url}`;
    }
  }

  return url;
}

// 게이트웨이 기본 설정
// 시크릿은 소스에 하드코딩하지 않고, Auth 로그인 토큰 또는 사용자가 직접 입력한 값만 사용합니다.
export const DEFAULT_CONFIG: GatewayConfig = {
  baseUrl: DEFAULT_GATEWAY_URL,
  gatewaySecret: '',
};

const STORAGE_KEY_CONFIG = 'reportist_chat_gateway_config';
const STORAGE_KEY_AUTH_TOKEN = 'reportist_chat_auth_token';
const OAUTH_STATE_STORAGE_KEY = 'reportist_chat_oauth_state';

const AUTH_TOKEN_PREFIX = 'v1';
const AUTH_TOKEN_ISSUER = 'seedtick-auth';
const AUTH_TOKEN_VERSION = 1;

export interface AuthTokenPayload {
  iss: string;
  sub: string;
  iat: number;
  exp: number;
  ver: number;
}

export interface AuthTokenInfo {
  sub: string;
  /** 만료 시각 (unix seconds) */
  exp: number;
}

function decodeBase64UrlUtf8(segment: string): string {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

// 토큰 구조·서명 외 클레임(발급자/버전/만료/계정) 검증 (서명 검증은 게이트웨이가 수행)
export function parseAuthToken(token: string | null | undefined): AuthTokenPayload | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== AUTH_TOKEN_PREFIX || !parts[1] || !parts[2]) {
    return null;
  }

  try {
    const parsed: unknown = JSON.parse(decodeBase64UrlUtf8(parts[1]));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const record = parsed as Record<string, unknown>;

    if (record.iss !== AUTH_TOKEN_ISSUER) return null;
    if (record.ver !== AUTH_TOKEN_VERSION) return null;
    if (typeof record.sub !== 'string' || !record.sub.trim()) return null;
    if (typeof record.exp !== 'number' || !Number.isFinite(record.exp)) return null;
    if (record.exp <= Math.floor(Date.now() / 1000)) return null;

    const iat = typeof record.iat === 'number' && Number.isFinite(record.iat) ? record.iat : 0;
    return {
      iss: AUTH_TOKEN_ISSUER,
      sub: record.sub,
      iat,
      exp: record.exp,
      ver: AUTH_TOKEN_VERSION,
    };
  } catch {
    return null;
  }
}

export function getAuthToken(): string | null {
  try {
    const token = localStorage.getItem(STORAGE_KEY_AUTH_TOKEN);
    if (!token) return null;
    if (!parseAuthToken(token)) {
      // 만료되었거나 형식이 잘못된 토큰은 자동 삭제
      localStorage.removeItem(STORAGE_KEY_AUTH_TOKEN);
      return null;
    }
    return token;
  } catch {
    return null;
  }
}

export function getAuthTokenInfo(): AuthTokenInfo | null {
  const token = getAuthToken();
  if (!token) return null;
  const payload = parseAuthToken(token);
  if (!payload) return null;
  return { sub: payload.sub, exp: payload.exp };
}

export function saveAuthToken(token: string): boolean {
  if (!parseAuthToken(token)) return false;
  try {
    localStorage.setItem(STORAGE_KEY_AUTH_TOKEN, token);
    return true;
  } catch {
    return false;
  }
}

export function clearAuthToken(): void {
  try {
    localStorage.removeItem(STORAGE_KEY_AUTH_TOKEN);
  } catch {
    // 저장소 접근 불가 시 무시
  }
}

export function currentOAuthRedirectUri(): string {
  const url = new URL(window.location.href);
  url.searchParams.delete('code');
  url.searchParams.delete('state');
  url.hash = '';
  return url.toString();
}

export function buildAuthRedirectUrl(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  const state = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  try {
    sessionStorage.setItem(OAUTH_STATE_STORAGE_KEY, state);
  } catch {
    // 저장소 제한 환경은 무시
  }
  return `${AUTH_SERVICE_URL}/login?redirect_uri=${encodeURIComponent(currentOAuthRedirectUri())}&state=${encodeURIComponent(state)}`;
}

export async function consumeOAuthCallbackIfPresent(): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  const url = new URL(window.location.href);
  const code = url.searchParams.get('code')?.trim() ?? '';
  const state = url.searchParams.get('state')?.trim() ?? '';
  if (!code) return false;

  const redirectUri = currentOAuthRedirectUri();
  url.searchParams.delete('code');
  url.searchParams.delete('state');
  try {
    window.history.replaceState(null, '', url.toString());
  } catch {
    // history API 제한 시 무시
  }

  let expectedState: string | null = null;
  try {
    expectedState = sessionStorage.getItem(OAUTH_STATE_STORAGE_KEY);
    sessionStorage.removeItem(OAUTH_STATE_STORAGE_KEY);
  } catch {
    expectedState = null;
  }
  if (expectedState && state !== expectedState) return false;

  try {
    const res = await fetch(`${AUTH_SERVICE_URL}/auth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, redirectUri }),
    });
    const data = (await res.json().catch(() => null)) as { token?: unknown } | null;
    if (res.ok && typeof data?.token === 'string') {
      return saveAuthToken(data.token);
    }
  } catch {
    // 네트워크 실패 시 설정 모달에서 다시 로그인할 수 있어요
  }
  return false;
}

// 유효한 Auth 토큰이 있으면 우선 사용하고, 없으면 직접 입력한 시크릿을 사용
export function buildAuthorizationHeader(config: GatewayConfig): string | null {
  const authToken = getAuthToken();
  if (authToken) {
    return `Bearer ${authToken}`;
  }
  const secret = config.gatewaySecret?.trim();
  if (secret) {
    return `Bearer ${secret}`;
  }
  return null;
}

export function hasGatewayCredential(config: GatewayConfig): boolean {
  return buildAuthorizationHeader(config) !== null;
}

function buildGatewayHeaders(
  config: GatewayConfig,
  extra?: Record<string, string>
): Record<string, string> {
  const headers: Record<string, string> = { ...extra };
  const authorization = buildAuthorizationHeader(config);
  if (authorization) {
    headers.Authorization = authorization;
  }
  return headers;
}

export const MISSING_CREDENTIAL_MESSAGE =
  'Auth로 로그인하거나 게이트웨이 시크릿을 입력해 주세요.';

export function loadGatewayConfig(): GatewayConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_CONFIG);
    if (raw) {
      const parsed = JSON.parse(raw);
      const cfg = { ...DEFAULT_CONFIG, ...parsed };
      cfg.baseUrl = normalizeBaseUrl(cfg.baseUrl);
      return cfg;
    }
  } catch (e) {
    console.error('Failed to load gateway config:', e);
  }
  return DEFAULT_CONFIG;
}

export function saveGatewayConfig(config: GatewayConfig): void {
  try {
    const normalized: GatewayConfig = {
      ...config,
      baseUrl: normalizeBaseUrl(config.baseUrl),
    };
    localStorage.setItem(STORAGE_KEY_CONFIG, JSON.stringify(normalized));
  } catch (e) {
    console.error('Failed to save gateway config:', e);
  }
}

// 오프라인/게이트웨이 미실행 시에도 100% 즉시 표시되는 17개 무료 모델 폴백 데이터
export const FALLBACK_FREE_MODELS: FreeModelMeta[] = [
  {
    id: 'recraft/recraft-v4.1-flash-v2:free',
    name: 'Recraft: Recraft V4.1 Flash V2 (free)',
    providerName: 'Recraft',
    created: 1794608385,
    createdDate: '2026-11-13',
    daysAgo: 5,
    contextLength: 65536,
    contextLengthFormatted: '텍스트 → 이미지',
    description:
      'Recraft V4.1 Flash V2 is a fast text-to-image model from Recraft, updated from Recraft V4.1 Flash in the speed tier of the V4.1 family. Suited for rapid iteration, prototyping and high-volume generation with improved generation speed and text rendering inside images.',
    modality: 'text->image',
    inputModalities: ['text'],
    outputModalities: ['image'],
    isImageGenerationModel: true,
    intelligenceTier: '무료 텍스트→이미지 생성 (V4.1 Flash V2)',
    parametersSummary: 'V4.1 Flash V2',
    supportedParameters: ['n', 'aspect_ratio'],
  },
  {
    id: 'recursive/flint-v1.0:free',
    name: 'Recursive: Flint',
    providerName: 'Recursive',
    created: 1792627200,
    createdDate: '2026-10-21',
    daysAgo: 5,
    contextLength: 262144,
    contextLengthFormatted: '256K tokens',
    description: "Flint is an open-weight mixture-of-experts model from Recursive, with about 2.5B active parameters out of 40B total, built by Recursive's autoresearch system Eureka Machine for coding agents.",
    modality: 'text->text',
    inputModalities: ['text'],
    intelligenceTier: '코딩 에이전트 특화 MoE',
    parametersSummary: '40B (활성 2.5B)',
    supportedParameters: ['reasoning', 'temperature', 'tools'],
  },
  {
    id: 'xingchen-agi/xing4.0-29b-a4b:free',
    name: 'XingChen: Xing4.0 29B A4B',
    providerName: 'XingChen (TeleAI)',
    created: 1792195200,
    createdDate: '2026-10-16',
    daysAgo: 10,
    contextLength: 262144,
    contextLengthFormatted: '256K tokens',
    description: 'Xing4.0-29B-A4B is an open-weight mixture-of-experts language model from China Telecom AI team (TeleAI). It has 29B total parameters with 4B active per token.',
    modality: 'text->text',
    inputModalities: ['text'],
    intelligenceTier: '다목적 고성능 MoE',
    parametersSummary: '29B (활성 4B)',
    supportedParameters: ['reasoning', 'temperature', 'tools'],
  },
  {
    id: 'dots-studio/dots-3-note-preview:free',
    name: 'Dots Studio: Dots3-Note Preview',
    providerName: 'Dots Studio',
    created: 1786752000,
    createdDate: '2026-08-14',
    daysAgo: 73,
    contextLength: 512000,
    contextLengthFormatted: '512K tokens',
    description: 'Dots3-Note Preview is an open-weight MoE model with 16B active parameters out of 280B total. Suited for long-form reasoning and note summarization.',
    modality: 'text+image->text',
    inputModalities: ['text', 'image'],
    intelligenceTier: '초대형 280B 심층 추론 MoE',
    parametersSummary: '280B (활성 16B)',
    supportedParameters: ['reasoning', 'temperature', 'tools'],
  },
  {
    id: 'liquid/lfm-2.5-2.6b:free',
    name: 'LiquidAI: LFM2.5-2.6B',
    providerName: 'Liquid AI',
    created: 1786492800,
    createdDate: '2026-08-11',
    daysAgo: 76,
    contextLength: 65536,
    contextLengthFormatted: '64K tokens',
    description: 'LFM2.5-2.6B is a compact reasoning model from Liquid AI. Suited for fast agent workflows and lightweight inference.',
    modality: 'text->text',
    inputModalities: ['text'],
    intelligenceTier: '초경량 초고속 추론',
    parametersSummary: '2.6B',
    supportedParameters: ['reasoning', 'temperature', 'tools'],
  },
  {
    id: 'nvidia/nemotron-3.5-lightning:free',
    name: 'NVIDIA: Nemotron 3.5 Lightning',
    providerName: 'NVIDIA',
    created: 1786492800,
    createdDate: '2026-08-11',
    daysAgo: 76,
    contextLength: 1000000,
    contextLengthFormatted: '1M tokens (초대용량)',
    description: 'NVIDIA Nemotron 3.5 Lightning is an open MoE model with 3B active parameters out of 30B total, designed for high-throughput agentic workloads.',
    modality: 'text->text',
    inputModalities: ['text'],
    intelligenceTier: '초고속 에이전트 MoE',
    parametersSummary: '30B (활성 3B)',
    supportedParameters: ['reasoning', 'temperature', 'tools'],
  },
  {
    id: 'thinkingmachines/inkling-small:free',
    name: 'Thinking Machines: Inkling Small',
    providerName: 'Thinking Machines Lab',
    created: 1785456000,
    createdDate: '2026-07-30',
    daysAgo: 88,
    contextLength: 1048576,
    contextLengthFormatted: '1M tokens',
    description: 'Inkling Small is an open multimodal MoE model with 12B active parameters out of 276B total. High-efficiency reasoning and tool usage.',
    modality: 'text+image+audio->text',
    inputModalities: ['text', 'image', 'audio'],
    intelligenceTier: '멀티모달 276B MoE',
    parametersSummary: '276B (활성 12B)',
    supportedParameters: ['reasoning', 'reasoning_effort', 'temperature', 'tools'],
  },
  {
    id: 'poolside/laguna-s-2.1:free',
    name: 'Poolside: Laguna S 2.1',
    providerName: 'Poolside',
    created: 1784678400,
    createdDate: '2026-07-21',
    daysAgo: 97,
    contextLength: 262144,
    contextLengthFormatted: '256K tokens',
    description: 'Laguna S 2.1 is a top-tier coding agent model with 118B total parameters and 8B active parameters, scoring 70.2% on Terminal-Bench.',
    modality: 'text->text',
    inputModalities: ['text'],
    intelligenceTier: '최상위 코딩 에이전트 118B',
    parametersSummary: '118B (활성 8B)',
    supportedParameters: ['reasoning', 'temperature', 'tools'],
  },
  {
    id: 'thinkingmachines/inkling:free',
    name: 'Thinking Machines: Inkling',
    providerName: 'Thinking Machines Lab',
    created: 1784332800,
    createdDate: '2026-07-17',
    daysAgo: 101,
    contextLength: 1048576,
    contextLengthFormatted: '1M tokens',
    description: 'Inkling is a mammoth 975B MoE model (41B active) designed for general-purpose frontier reasoning, coding, and tool-use.',
    modality: 'text+image+audio->text',
    inputModalities: ['text', 'image', 'audio'],
    intelligenceTier: '플래그십 거대 975B MoE',
    parametersSummary: '975B (활성 41B)',
    supportedParameters: ['reasoning', 'reasoning_effort', 'temperature', 'tools'],
  },
  {
    id: 'poolside/laguna-xs-2.1:free',
    name: 'Poolside: Laguna XS 2.1',
    providerName: 'Poolside',
    created: 1783036800,
    createdDate: '2026-07-02',
    daysAgo: 116,
    contextLength: 262144,
    contextLengthFormatted: '256K tokens',
    description: 'Laguna XS 2.1 is an efficient 33B-A3B coding model optimized for fast interactive software engineering.',
    modality: 'text->text',
    inputModalities: ['text'],
    intelligenceTier: '경량 고속 코딩 MoE',
    parametersSummary: '33B (활성 3B)',
    supportedParameters: ['reasoning', 'temperature', 'tools'],
  },
  {
    id: 'cohere/north-mini-code:free',
    name: 'Cohere: North Mini Code',
    providerName: 'Cohere',
    created: 1781740800,
    createdDate: '2026-06-17',
    daysAgo: 131,
    contextLength: 256000,
    contextLengthFormatted: '256K tokens',
    description: "North Mini Code is Cohere's first agentic coding model. Sparse MoE with 30B total and 3B active parameters.",
    modality: 'text->text',
    inputModalities: ['text'],
    intelligenceTier: 'Cohere 코딩 에이전트',
    parametersSummary: '30B (활성 3B)',
    supportedParameters: ['reasoning', 'temperature', 'tools'],
  },
  {
    id: 'nvidia/nemotron-3.5-content-safety:free',
    name: 'NVIDIA: Nemotron 3.5 Content Safety',
    providerName: 'NVIDIA',
    created: 1780617600,
    createdDate: '2026-06-04',
    daysAgo: 144,
    contextLength: 128000,
    contextLengthFormatted: '128K tokens',
    description: 'NVIDIA Nemotron 3.5 Content Safety is a compact 4B-parameter multimodal guardrail model fine-tuned from Gemma-3-4B.',
    modality: 'text+image->text',
    inputModalities: ['text', 'image'],
    intelligenceTier: '안전성 검증 & 필터링',
    parametersSummary: '4B',
    supportedParameters: ['reasoning', 'temperature'],
  },
  {
    id: 'nvidia/nemotron-3-ultra-550b-a55b:free',
    name: 'NVIDIA: Nemotron 3 Ultra',
    providerName: 'NVIDIA',
    created: 1780588800,
    createdDate: '2026-06-04',
    daysAgo: 144,
    contextLength: 1000000,
    contextLengthFormatted: '1M tokens (초대용량)',
    description: 'NVIDIA Nemotron 3 Ultra is an open frontier reasoning model with 55B active out of 550B total parameters (Transformer-Mamba MoE).',
    modality: 'text->text',
    inputModalities: ['text'],
    intelligenceTier: '플래그십 550B 프론티어 추론',
    parametersSummary: '550B (활성 55B)',
    supportedParameters: ['reasoning', 'reasoning_effort', 'temperature', 'tools'],
  },
  {
    id: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
    name: 'NVIDIA: Nemotron 3 Nano Omni',
    providerName: 'NVIDIA',
    created: 1777420800,
    createdDate: '2026-04-28',
    daysAgo: 181,
    contextLength: 256000,
    contextLengthFormatted: '256K tokens',
    description: 'Nemotron 3 Nano Omni is a 30B-A3B open multimodal perception and reasoning model for text, images, video, and audio.',
    modality: 'text+image+audio+video->text',
    inputModalities: ['text', 'image', 'audio', 'video'],
    intelligenceTier: '옴니 멀티모달 추론',
    parametersSummary: '30B (활성 3B)',
    supportedParameters: ['reasoning', 'temperature', 'tools'],
  },
  {
    id: 'google/gemma-4-26b-a4b-it:free',
    name: 'Google: Gemma 4 26B A4B',
    providerName: 'Google DeepMind',
    created: 1775260800,
    createdDate: '2026-04-03',
    daysAgo: 206,
    contextLength: 262144,
    contextLengthFormatted: '256K tokens',
    description: 'Gemma 4 26B A4B IT is Google DeepMind instruction-tuned MoE. 25.2B total, 3.8B active per token delivering near-31B dense quality.',
    modality: 'text+image+video->text',
    inputModalities: ['text', 'image', 'video'],
    intelligenceTier: 'Google 경량 고성능 MoE',
    parametersSummary: '25.2B (활성 3.8B)',
    supportedParameters: ['reasoning', 'temperature', 'tools'],
  },
  {
    id: 'google/gemma-4-31b-it:free',
    name: 'Google: Gemma 4 31B',
    providerName: 'Google DeepMind',
    created: 1775174400,
    createdDate: '2026-04-02',
    daysAgo: 207,
    contextLength: 262144,
    contextLengthFormatted: '256K tokens',
    description: "Gemma 4 31B Instruct is Google DeepMind's dense multimodal model with 256K context, configurable thinking/reasoning mode.",
    modality: 'text+image+video->text',
    inputModalities: ['text', 'image', 'video'],
    intelligenceTier: 'Google 31B Dense 종합 지능',
    parametersSummary: '30.7B Dense',
    supportedParameters: ['reasoning', 'temperature', 'tools'],
  },
  {
    id: 'nvidia/nemotron-3-super-120b-a12b:free',
    name: 'NVIDIA: Nemotron 3 Super',
    providerName: 'NVIDIA',
    created: 1773273600,
    createdDate: '2026-03-11',
    daysAgo: 229,
    contextLength: 262144,
    contextLengthFormatted: '256K tokens',
    description: 'NVIDIA Nemotron 3 Super is a 120B hybrid MoE model (12B active), built on hybrid Mamba-Transformer architecture.',
    modality: 'text->text',
    inputModalities: ['text'],
    intelligenceTier: '하이브리드 Mamba-MoE 120B',
    parametersSummary: '120B (활성 12B)',
    supportedParameters: ['reasoning', 'reasoning_effort', 'temperature', 'tools'],
  },
];

export async function fetchFreeModels(config: GatewayConfig): Promise<FreeModelMeta[]> {
  if (!hasGatewayCredential(config)) {
    return FALLBACK_FREE_MODELS;
  }
  try {
    const baseUrl = normalizeBaseUrl(config.baseUrl);
    const url = `${baseUrl}/v1/models`;
    const res = await fetch(url, {
      headers: buildGatewayHeaders(config),
    });

    if (res.ok) {
      const json = await res.json();
      if (Array.isArray(json.data) && json.data.length > 0) {
        return json.data;
      }
    }
  } catch (err) {
    console.warn('[API] Could not fetch models from gateway, using fallback:', err);
  }

  return FALLBACK_FREE_MODELS;
}

export async function checkGatewayHealth(config: GatewayConfig): Promise<boolean> {
  // 인증 수단(Auth 토큰 또는 직접 입력 시크릿)이 없으면 게이트웨이를 사용할 수 없어요
  if (!hasGatewayCredential(config)) {
    return false;
  }
  try {
    const baseUrl = normalizeBaseUrl(config.baseUrl);
    const res = await fetch(`${baseUrl}/health`, {
      method: 'GET',
      headers: buildGatewayHeaders(config),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export interface OutgoingChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
  attachments?: ChatAttachment[];
}

export interface StreamChatParams {
  messages: OutgoingChatMessage[];
  model: string;
  reasoningEffort: ReasoningEffortOption;
  config: GatewayConfig;
  signal?: AbortSignal;
  onDelta: (contentChunk: string, reasoningChunk: string) => void;
  onError: (errorMsg: string) => void;
  onFinish: () => void;
}

export async function streamChatCompletions({
  messages,
  model,
  reasoningEffort,
  config,
  signal,
  onDelta,
  onError,
  onFinish,
}: StreamChatParams): Promise<void> {
  const baseUrl = normalizeBaseUrl(config.baseUrl);
  const url = `${baseUrl}/v1/chat/completions`;

  // 멀티모달 첨부파일을 OpenAI/OpenRouter 규격 Part 배열로 변환
  const formattedMessages = messages.map((msg) => {
    if (!msg.attachments || msg.attachments.length === 0) {
      return { role: msg.role, content: msg.content };
    }

    const parts: any[] = [];
    if (msg.content && msg.content.trim()) {
      parts.push({ type: 'text', text: msg.content });
    }

    for (const att of msg.attachments) {
      if (att.type === 'image') {
        parts.push({
          type: 'image_url',
          image_url: { url: att.dataUrl },
        });
      } else if (att.type === 'audio') {
        const match = att.dataUrl.match(/^data:audio\/([a-zA-Z0-9]+);base64,(.+)$/);
        if (match) {
          parts.push({
            type: 'input_audio',
            input_audio: {
              data: match[2],
              format: match[1] === 'mpeg' ? 'mp3' : match[1],
            },
          });
        } else {
          parts.push({
            type: 'audio_url',
            audio_url: { url: att.dataUrl },
          });
        }
      } else if (att.type === 'video') {
        parts.push({
          type: 'video_url',
          video_url: { url: att.dataUrl },
        });
      }
    }

    return {
      role: msg.role,
      content: parts.length > 0 ? parts : msg.content,
    };
  });

  const body = {
    model,
    messages: formattedMessages,
    stream: true,
    reasoning_effort: reasoningEffort !== 'none' ? reasoningEffort : undefined,
  };

  if (!hasGatewayCredential(config)) {
    onError(MISSING_CREDENTIAL_MESSAGE);
    return;
  }

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: buildGatewayHeaders(config, { 'Content-Type': 'application/json' }),
      body: JSON.stringify(body),
      signal,
    });

    if (!response.ok) {
      const errText = await response.text();
      let errMsg = `오류가 발생했어요 (HTTP ${response.status})`;
      try {
        const errJson = JSON.parse(errText);
        if (errJson.error?.message) {
          errMsg = errJson.error.message;
        }
      } catch {
        if (errText) errMsg = errText;
      }
      onError(errMsg);
      return;
    }

    if (!response.body) {
      onError('서버로부터 응답 스트림을 받지 못했어요.');
      return;
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let receivedAnyText = false;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith(':')) continue;

        if (trimmed === 'data: [DONE]') {
          continue;
        }

        if (trimmed.startsWith('data: ')) {
          const jsonStr = trimmed.slice(6);
          try {
            const parsed = JSON.parse(jsonStr);

            // 스트림 내부 에러 객체 감지 방어
            if (parsed.error) {
              const msg =
                typeof parsed.error === 'string'
                  ? parsed.error
                  : parsed.error.message || JSON.stringify(parsed.error);
              onError(msg);
              return;
            }

            const choice = parsed.choices?.[0];
            if (choice) {
              const delta = choice.delta || {};
              const content = delta.content || '';
              const reasoning = delta.reasoning || delta.reasoning_content || '';
              if (content || reasoning) {
                receivedAnyText = true;
                onDelta(content, reasoning);
              }
            }
          } catch {
            // JSON 파싱 실패 무시
          }
        }
      }
    }

    if (!receivedAnyText && !signal?.aborted) {
      onError('AI 모델로부터 응답을 받지 못했어요. 일시적인 모델 과부하 또는 무료 슬롯 한도 초과일 수 있어요.');
      return;
    }

    onFinish();
  } catch (error) {
    if (signal?.aborted) {
      onFinish();
      return;
    }
    const message = error instanceof Error ? error.message : '네트워크 연결이 원활하지 않아요.';
    onError(message);
  }
}

export interface GenerateImageParams {
  prompt: string;
  model: string;
  config: GatewayConfig;
  signal?: AbortSignal;
  n?: number;
  aspectRatio?: string;
}

export type GenerateImageResult =
  | { ok: true; images: GeneratedImageData[] }
  | { ok: false; error: string };

/** 이미지 생성 모델 호출 (게이트웨이 /v1/images → OpenRouter Image API) */
export async function generateImage({
  prompt,
  model,
  config,
  signal,
  n = 1,
  aspectRatio,
}: GenerateImageParams): Promise<GenerateImageResult> {
  const baseUrl = normalizeBaseUrl(config.baseUrl);

  if (!hasGatewayCredential(config)) {
    return { ok: false, error: MISSING_CREDENTIAL_MESSAGE };
  }

  try {
    const response = await fetch(`${baseUrl}/v1/images`, {
      method: 'POST',
      headers: buildGatewayHeaders(config, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        model,
        prompt,
        n,
        ...(aspectRatio ? { aspect_ratio: aspectRatio } : {}),
      }),
      signal,
    });

    const text = await response.text();
    let json: any;
    try {
      json = JSON.parse(text);
    } catch {
      return { ok: false, error: text.slice(0, 300) || `이미지 생성 서버 응답을 해석할 수 없어요 (HTTP ${response.status})` };
    }

    if (!response.ok || json?.error) {
      const msg =
        (typeof json?.error === 'string' && json.error) ||
        json?.error?.message ||
        `이미지 생성에 실패했어요 (HTTP ${response.status})`;
      return { ok: false, error: msg };
    }

    const rawImages: any[] = Array.isArray(json?.data) ? json.data : [];
    const images: GeneratedImageData[] = [];
    for (const item of rawImages) {
      const mediaType =
        typeof item?.media_type === 'string' && item.media_type.startsWith('image/')
          ? item.media_type
          : 'image/png';
      if (typeof item?.url === 'string' && item.url.trim()) {
        images.push({ url: item.url, mediaType });
      } else if (typeof item?.b64_json === 'string' && item.b64_json.trim()) {
        images.push({ url: `data:${mediaType};base64,${item.b64_json}`, mediaType });
      }
    }

    if (images.length === 0) {
      return { ok: false, error: '생성된 이미지가 응답에 포함되지 않았어요.' };
    }

    return { ok: true, images };
  } catch (error) {
    if (signal?.aborted) {
      return { ok: false, error: '이미지 생성이 중단되었어요.' };
    }
    const message = error instanceof Error ? error.message : '이미지 생성 서버에 연결할 수 없어요.';
    return { ok: false, error: message };
  }
}
