// gateway-ui.ts - 게이트웨이 관리 페이지(/gateway) + 키/로그/테스트 API
// 페이지는 공개(/gateway 정확 일치만 인증 우회)하고, 읽기 전용 조회(GET 키 목록·모델·로그)도
// 시크릿 없이 마스킹 정보만 내려준다. 키 원문은 목록 응답에 절대 싣지 않고(인증 여부 무관),
// 복사 버튼이 POST /gateway/keys/:id/reveal 로 게이트웨이 시크릿 인증 후 키 한 개만 받는다.
// 테스트 전송·키 쓰기 API도 게이트웨이 시크릿을 요구한다.

import { Elysia } from 'elysia';
import { env } from '../config/env.ts';
import { gatewayMediaStore } from '../domain/media/GatewayMediaStore.ts';
import { modelService, speechLanguageOptionForModel } from '../domain/models/ModelService.ts';
import {
  type CatalogProvider,
  providerModelCatalog,
} from '../domain/models/ProviderModelCatalog.ts';
import {
  HUGGINGFACE_MUSIC_MODEL_ID,
  callHuggingFaceMusic,
  normalizeHuggingFaceMusicModel,
  validateMusicInput,
} from '../domain/music/HuggingFaceMusic.ts';
import {
  computeZeroGpuUsageDelta,
  formatMusicLogDetail,
  formatVideoLogDetail,
  huggingFaceQuotaCache,
} from '../domain/music/HuggingFaceQuota.ts';
import { proxyService } from '../domain/proxy/ProxyService.ts';
import { requestLogService } from '../domain/request-log/RequestLogService.ts';
import type { ChatMessage, LLMProvider } from '../domain/types.ts';
import {
  HUGGINGFACE_VIDEO_MODEL_ID,
  callHuggingFaceVideo,
  normalizeHuggingFaceVideoModel,
  validateVideoInput,
} from '../domain/video/HuggingFaceVideo.ts';
import { isGatewayAuthenticated } from '../middleware/auth.ts';

const UI_PROVIDERS: LLMProvider[] = [
  'openrouter',
  'kilo',
  'gemini',
  'orcarouter',
  'vaaya',
  'sandbase',
  'tokenharbor',
  'moonmath',
  'xkiro',
  'huggingface',
];

function supabaseConfigured(): boolean {
  return Boolean(env.supabaseUrl && env.supabaseServiceKey);
}

function sbHeaders(prefer?: string): Record<string, string> {
  const headers: Record<string, string> = {
    apikey: env.supabaseServiceKey,
    Authorization: `Bearer ${env.supabaseServiceKey}`,
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (prefer) headers.Prefer = prefer;
  return headers;
}

function sbUrl(path: string): string {
  return `${env.supabaseUrl.replace(/\/+$/, '')}/rest/v1/${path}`;
}

function maskKey(apiKey: string): string {
  if (apiKey.length <= 8) return '***';
  return `${apiKey.slice(0, 4)}…${apiKey.slice(-4)}`;
}

function hashOf(apiKey: string): string {
  return apiKey.slice(-8);
}

interface SupabaseKeyRow {
  id: string;
  provider: string;
  alias: string | null;
  api_key: string;
  key_hash: string;
  enabled: boolean;
}

async function fetchSupabaseKeys(): Promise<SupabaseKeyRow[] | null> {
  if (!supabaseConfigured()) return null;
  try {
    const res = await fetch(
      sbUrl(
        'gateway_api_keys?select=id,provider,alias,api_key,key_hash,enabled&order=provider.asc,created_at.asc'
      ),
      { headers: sbHeaders() }
    );
    if (!res.ok) return null;
    return (await res.json()) as SupabaseKeyRow[];
  } catch {
    return null;
  }
}

async function resolveTestKey(
  provider: LLMProvider,
  keyId?: string,
  keyHash?: string
): Promise<{ apiKey: string; alias: string | null } | null> {
  if (keyId) {
    const rows = await fetchSupabaseKeys();
    const row = rows?.find((r) => r.id === keyId);
    if (row) return { apiKey: row.api_key, alias: row.alias };
  }
  if (keyHash) {
    const fromCache = proxyService.getKeyEntries(provider).find((entry) => entry.hash === keyHash);
    if (fromCache) return { apiKey: fromCache.apiKey, alias: fromCache.alias };
    const rows = await fetchSupabaseKeys();
    const row = rows?.find((r) => r.provider === provider && r.key_hash === keyHash);
    if (row) return { apiKey: row.api_key, alias: row.alias };
  }
  return null;
}

function logUiTest(
  provider: string,
  modelId: string,
  apiKey: string,
  alias: string | null,
  status: 'success' | 'failure',
  httpStatus: number,
  category: string | null,
  latencyMs: number,
  detail?: string
): void {
  requestLogService.record({
    ts: new Date().toISOString(),
    provider,
    modelId,
    keyHash: apiKey ? hashOf(apiKey) : null,
    keyAlias: alias,
    status,
    httpStatus,
    category,
    latencyMs,
    source: 'ui-test',
    detail: detail ? detail.replace(/\s+/g, ' ').slice(0, 300) : null,
  });
}

/** 브라우저 <audio>가 재생할 수 있게 원본 PCM(16비트 모노)에 WAV 헤더를 씌운다. */
function wrapPcmAsWav(pcm: Uint8Array, sampleRate: number): Buffer {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.byteLength, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.byteLength, 40);
  return Buffer.concat([header, Buffer.from(pcm)]);
}

function pcmSampleRateForModel(model: string): number {
  return model.startsWith('heygen/') ? 44100 : 24000;
}

/** 음악 생성 설명은 이번 턴의 마지막 user 메시지만 쓴다(이전 곡과의 대화 섞임 방지). */
function latestUserPrompt(messages: ChatMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (!message || message.role !== 'user') continue;
    if (typeof message.content === 'string') return message.content.trim();
    if (Array.isArray(message.content)) {
      return (message.content as Array<Record<string, unknown>>)
        .map((part) => (typeof part.text === 'string' ? part.text : ''))
        .join(' ')
        .trim();
    }
    return '';
  }
  return '';
}

/** 이번 턴의 마지막 user 메시지에 첨부된 첫 번째 이미지 URL(data URL 또는 http URL)을 꺼낸다. */
function latestUserImageUrl(messages: ChatMessage[]): string | undefined {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (!message || message.role !== 'user') continue;
    if (!Array.isArray(message.content)) return undefined;
    for (const part of message.content as Array<Record<string, unknown>>) {
      if (part.type === 'image_url' && part.image_url && typeof part.image_url === 'object') {
        const url = (part.image_url as { url?: unknown }).url;
        if (typeof url === 'string' && url.trim()) return url.trim();
      }
    }
    return undefined;
  }
  return undefined;
}

interface TestBody {
  provider?: string;
  keyId?: string;
  keyHash?: string;
  model?: string;
  messages?: ChatMessage[];
  reasoningEffort?: string;
  imageOutput?: boolean;
  speechOutput?: boolean;
  voice?: string;
  language?: string;
  speechFormat?: string;
  transcriptionOutput?: boolean;
  /** Hugging Face 음악 생성 테스트 여부 (선택). 길이·가사를 함께 보낸다. */
  musicOutput?: boolean;
  musicLyrics?: string;
  musicSeconds?: number;
  musicSeed?: number;
  /** Hugging Face 영상 생성 테스트 여부 (선택). 길이·비율·화질·프롬프트 보강·기준 이미지를 함께 보낸다. */
  videoOutput?: boolean;
  videoSeconds?: number;
  videoAspectRatio?: string;
  videoQuality?: string;
  videoEnhancePrompt?: boolean;
  videoSeed?: number;
  videoImage?: string;
  videoLastImage?: string;
  videoLoop?: boolean;
  audio?: { dataUrl?: string; format?: string; name?: string };
}

// 환경변수 문자열을 인라인 스크립트에 안전하게 넣기 위해 JSON으로 직렬화하고
// HTML/스크립트 문맥을 깨뜨릴 수 있는 문자(<, >, &, 줄바꿈 구분자)를 이스케이프한다.
function escapeJsonForScript(value: string): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function renderGatewayPage(): string {
  return GATEWAY_PAGE.replace('__AUTH_SERVICE_URL_JSON__', () =>
    escapeJsonForScript(env.authServiceUrl)
  );
}

export const gatewayUiRoute = new Elysia()
  .get(
    '/gateway',
    () =>
      new Response(renderGatewayPage(), {
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' },
      })
  )
  .get('/gateway/keys', async ({ headers }) => {
    // 오로지 DB(gateway_api_keys)에 저장된 키만 내려준다.
    // 키 원문(api_key)은 인증 여부와 무관하게 목록 응답에 절대 싣지 않는다.
    // 게이트웨이 시크릿은 여러 클라이언트에 배포되므로, 시크릿을 가진 호출에 전체 키를
    // 실어 보내면 시크릿이 새는 순간 제공사 키 전체가 한 번에 유출된다.
    // 목록은 id·제공사·별칭·마스킹·해시만 내려주고, 원문이 꼭 필요한 복사 버튼은
    // 아래 POST /gateway/keys/:id/reveal 로 한 개씩만 조회한다.
    const authenticated = isGatewayAuthenticated(headers);
    const supabaseRows = await fetchSupabaseKeys();
    // 예전에 제공사가 제거돼도 DB에 남은 키 행(예: cline)이 첫 항목으로 내려오면
    // 페이지가 시작하자마자 그 제공사로 모델을 조회해 "지원하지 않는 제공자" 오류를 띄운다.
    // UI가 다룰 수 있는 제공사 키만 내려준다.
    const keys = (supabaseRows ?? [])
      .filter((row) => UI_PROVIDERS.includes(row.provider as LLMProvider))
      .map((row) => ({
        id: row.id,
        provider: row.provider,
        alias: row.alias,
        masked: maskKey(row.api_key),
        hash: row.key_hash,
        enabled: row.enabled,
        source: 'supabase',
      }));
    return { supabaseConfigured: supabaseConfigured(), authenticated, keys };
  })
  .post('/gateway/keys/:id/reveal', async ({ params, headers, set }) => {
    // 키 원문은 복사 버튼처럼 정말 필요할 때 한 개씩만, 게이트웨이 시크릿 인증을 거쳐 내려준다.
    // 응답이 브라우저·프록시 캐시에 남지 않도록 no-store 를 붙이고, 조회 사실을 요청 로그에 남긴다.
    if (!isGatewayAuthenticated(headers)) {
      set.status = 401;
      return {
        error: {
          code: 'UNAUTHORIZED',
          message: '게이트웨이 시크릿이 필요해요.',
          type: 'auth_error',
        },
      };
    }
    if (!supabaseConfigured()) {
      set.status = 503;
      return { error: { message: 'Supabase 키 저장소가 설정되지 않았어요.' } };
    }
    const rows = await fetchSupabaseKeys();
    const row = rows?.find((r) => r.id === params.id);
    if (!row) {
      set.status = 404;
      return { error: { message: '키를 찾지 못했어요. 목록을 새로고침해 주세요.' } };
    }
    set.headers['Cache-Control'] = 'no-store';
    set.headers.Pragma = 'no-cache';
    requestLogService.record({
      ts: new Date().toISOString(),
      provider: row.provider,
      modelId: row.id,
      keyHash: hashOf(row.api_key),
      keyAlias: row.alias,
      status: 'success',
      httpStatus: 200,
      category: null,
      latencyMs: null,
      source: 'key-reveal',
      detail: 'single key revealed for copy',
    });
    return {
      id: row.id,
      provider: row.provider,
      alias: row.alias,
      apiKey: row.api_key,
    };
  })
  .post('/gateway/keys', async ({ body, set }) => {
    const input = body as { provider?: string; alias?: string; apiKey?: string };
    const provider = input.provider as LLMProvider;
    const apiKey = input.apiKey?.trim() ?? '';
    if (!UI_PROVIDERS.includes(provider)) {
      set.status = 400;
      return { error: { message: '지원하지 않는 제공자예요. 제공자를 선택해 주세요.' } };
    }
    if (apiKey.length < 8) {
      set.status = 400;
      return { error: { message: '키가 너무 짧아요. 전체 키를 붙여넣어 주세요.' } };
    }
    if (!supabaseConfigured()) {
      set.status = 503;
      return {
        error: {
          message:
            '아직 Supabase 키 저장소가 설정되지 않았어요. supabase/migration_gateway_keys_logs.sql을 SQL Editor에서 실행한 뒤 다시 시도해 주세요.',
        },
      };
    }
    const res = await fetch(sbUrl('gateway_api_keys'), {
      method: 'POST',
      headers: sbHeaders('return=representation'),
      body: JSON.stringify({
        provider,
        alias: input.alias?.trim() ? input.alias.trim() : null,
        api_key: apiKey,
        key_hash: hashOf(apiKey),
        enabled: true,
      }),
    });
    if (!res.ok) {
      set.status = 502;
      return {
        error: {
          message: `키 저장에 실패했어요 (HTTP ${res.status}). 잠시 뒤 다시 시도해 주세요.`,
        },
      };
    }
    const rows = (await res.json()) as SupabaseKeyRow[];
    await proxyService.refreshKeysNow().catch(() => undefined);
    return { id: rows[0]?.id ?? null, masked: maskKey(apiKey), hash: hashOf(apiKey) };
  })
  .delete('/gateway/keys/:id', async ({ params, set }) => {
    if (!supabaseConfigured()) {
      set.status = 503;
      return { error: { message: 'Supabase 키 저장소가 설정되지 않았어요.' } };
    }
    const res = await fetch(sbUrl(`gateway_api_keys?id=eq.${encodeURIComponent(params.id)}`), {
      method: 'DELETE',
      headers: sbHeaders('return=representation'),
    });
    if (!res.ok) {
      set.status = 502;
      return { error: { message: `키 삭제에 실패했어요 (HTTP ${res.status}).` } };
    }
    const rows = (await res.json()) as unknown[];
    if (rows.length === 0) {
      set.status = 404;
      return { error: { message: '삭제할 키를 찾지 못했어요. 이미 삭제됐을 수 있어요.' } };
    }
    await proxyService.refreshKeysNow().catch(() => undefined);
    return { deleted: true };
  })
  .patch('/gateway/keys/:id', async ({ params, body, set }) => {
    if (!supabaseConfigured()) {
      set.status = 503;
      return { error: { message: 'Supabase 키 저장소가 설정되지 않았어요.' } };
    }
    const input = (body ?? {}) as { alias?: string; apiKey?: string };
    const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
    if (apiKey && apiKey.length < 8) {
      set.status = 400;
      return { error: { message: '키가 너무 짧아요. 전체 키를 붙여넣어 주세요.' } };
    }
    const hasAlias = typeof input.alias === 'string';
    if (!hasAlias && !apiKey) {
      set.status = 400;
      return { error: { message: '수정할 내용이 없어요. 별칭이나 새 키를 입력해 주세요.' } };
    }
    const alias = hasAlias && input.alias?.trim() ? input.alias.trim() : null;
    const patchBody: Record<string, unknown> = { updated_at: new Date().toISOString() };
    // 별칭 필드가 왔을 때만 건드린다. 키만 바꿀 때 별칭이 지워지지 않게 한다.
    if (hasAlias) patchBody.alias = alias;
    if (apiKey) {
      patchBody.api_key = apiKey;
      patchBody.key_hash = hashOf(apiKey);
    }
    const res = await fetch(sbUrl(`gateway_api_keys?id=eq.${encodeURIComponent(params.id)}`), {
      method: 'PATCH',
      headers: sbHeaders('return=representation'),
      body: JSON.stringify(patchBody),
    });
    if (!res.ok) {
      set.status = 502;
      return { error: { message: `키 수정에 실패했어요 (HTTP ${res.status}).` } };
    }
    const rows = (await res.json()) as Partial<SupabaseKeyRow>[];
    if (rows.length === 0) {
      set.status = 404;
      return { error: { message: '수정할 키를 찾지 못했어요. 목록을 새로고침해 주세요.' } };
    }
    await proxyService.refreshKeysNow().catch(() => undefined);
    const updated = rows[0] ?? {};
    return {
      id: params.id,
      alias: hasAlias ? (updated.alias ?? alias) : (updated.alias ?? null),
      masked: updated.api_key ? maskKey(updated.api_key) : apiKey ? maskKey(apiKey) : undefined,
      hash: updated.key_hash ?? (apiKey ? hashOf(apiKey) : undefined),
    };
  })
  .get('/gateway/logs', async ({ query }) => {
    const limit = Math.min(
      500,
      Math.max(1, Number.parseInt(String(query.limit ?? '100'), 10) || 100)
    );
    const provider =
      typeof query.provider === 'string' && query.provider !== 'all' ? query.provider : null;
    const status = typeof query.status === 'string' && query.status !== 'all' ? query.status : null;
    const q = typeof query.q === 'string' && query.q.trim() ? query.q.trim().toLowerCase() : null;
    // 인증 실패(401)는 모델/제공사 호출 오류가 아니라 게이트웨이 시크릿 누락/오류 호출이라
    // 기본 목록에서 제외해 실제 업스트림 실패가 묻히지 않게 한다. includeAuth=1 또는
    // provider=gateway-auth를 명시한 경우에만 보여준다.
    const includeAuth =
      typeof query.includeAuth === 'string' &&
      (query.includeAuth === '1' || query.includeAuth === 'true');
    const excludeAuth = !includeAuth && provider !== 'gateway-auth';

    if (supabaseConfigured()) {
      try {
        const params = new URLSearchParams({
          select: '*',
          order: 'ts.desc',
          limit: String(limit),
        });
        if (provider) params.set('provider', `eq.${provider}`);
        else if (excludeAuth) params.set('provider', 'neq.gateway-auth');
        if (status) params.set('status', `eq.${status}`);
        if (q)
          params.set('or', `(model_id.ilike.%${q}%,key_alias.ilike.%${q}%,key_hash.ilike.%${q}%)`);
        const res = await fetch(sbUrl(`gateway_request_logs?${params.toString()}`), {
          headers: sbHeaders(),
        });
        if (res.ok) {
          return { source: 'supabase', logs: (await res.json()) as unknown[] };
        }
      } catch {
        // 아래 인메모리 폴백으로 넘어간다.
      }
    }
    const logs = requestLogService
      // 인증 실패를 제외하면 최근 limit건이 전부 걸러질 수 있으므로 버퍼 전체에서 걸러낸 뒤 자른다.
      .listRecent(500)
      .filter((entry) => !provider || entry.provider === provider)
      .filter((entry) => !excludeAuth || entry.provider !== 'gateway-auth')
      .filter((entry) => !status || entry.status === status)
      .filter(
        (entry) =>
          !q ||
          entry.modelId.toLowerCase().includes(q) ||
          (entry.keyAlias ?? '').toLowerCase().includes(q) ||
          (entry.keyHash ?? '').toLowerCase().includes(q)
      )
      .slice(0, limit)
      .map((entry) => ({
        ts: entry.ts,
        provider: entry.provider,
        model_id: entry.modelId,
        key_hash: entry.keyHash,
        key_alias: entry.keyAlias,
        status: entry.status,
        http_status: entry.httpStatus,
        category: entry.category,
        latency_ms: entry.latencyMs,
        source: entry.source,
        detail: entry.detail,
      }));
    return { source: 'memory', logs };
  })
  .get('/gateway/models', async ({ query, set }) => {
    const provider = query.provider as CatalogProvider;
    if (
      provider !== 'openrouter' &&
      provider !== 'kilo' &&
      provider !== 'gemini' &&
      provider !== 'orcarouter' &&
      provider !== 'vaaya' &&
      provider !== 'sandbase' &&
      provider !== 'tokenharbor' &&
      provider !== 'moonmath' &&
      provider !== 'xkiro' &&
      provider !== 'huggingface'
    ) {
      set.status = 400;
      return { error: { message: '지원하지 않는 제공자예요.' } };
    }
    // 테스트 목록의 AA 성능 표시는 공개 카탈로그 조회 때 구축한 지표 인덱스를 쓴다.
    // 아직 없으면 한 번 조회해 채운다 (실패해도 목록 조회는 그대로 진행).
    if (!modelService.hasIntelligenceBenchmarks()) {
      await modelService.getFreeModels().catch(() => []);
    }
    const models = await providerModelCatalog.listModels(provider, {
      keyHash: typeof query.keyHash === 'string' ? query.keyHash : undefined,
      forceRefresh: query.refresh === '1',
      resolveKey: async (p, hash) => {
        const resolved = await resolveTestKey(p, undefined, hash);
        return resolved?.apiKey ?? null;
      },
    });
    return { provider, models };
  })
  .get('/gateway/huggingface/quota', async ({ query }) => {
    const forceRefresh = query.refresh === '1' || query.refresh === 'true';
    const supabaseRows = await fetchSupabaseKeys();
    const entries =
      supabaseRows !== null
        ? supabaseRows
            .filter((row) => row.provider === 'huggingface')
            .map((row) => ({
              id: row.id,
              alias: row.alias,
              apiKey: row.api_key,
              hash: row.key_hash,
              enabled: row.enabled,
            }))
        : proxyService.getKeyEntries('huggingface').map((entry) => ({
            alias: entry.alias,
            apiKey: entry.apiKey,
            hash: entry.hash,
            enabled: true,
          }));
    return proxyService.getHuggingFaceQuotaSummary({ forceRefresh, entries });
  })
  .post('/gateway/test', async ({ body, set }) => {
    const input = (body ?? {}) as TestBody;
    const provider = input.provider as LLMProvider;
    const model = input.model?.trim() ?? '';
    const messages = Array.isArray(input.messages) ? input.messages : [];
    if (!UI_PROVIDERS.includes(provider) || !model || messages.length === 0) {
      set.status = 400;
      return { error: { message: '제공자, 모델, 메시지를 모두 선택해 주세요.' } };
    }
    const resolved = await resolveTestKey(provider, input.keyId, input.keyHash);
    if (!resolved) {
      set.status = 404;
      return {
        error: {
          message: '선택한 키를 찾지 못했어요. 키 목록을 새로고침한 뒤 다시 선택해 주세요.',
        },
      };
    }
    const startedAt = Date.now();
    const chatRequest: ChatMessage[] = messages;
    const promptText = chatRequest
      .map((m) => {
        if (typeof m.content === 'string') return m.content;
        if (Array.isArray(m.content)) {
          return (m.content as Array<Record<string, unknown>>)
            .map((part) => (typeof part.text === 'string' ? part.text : ''))
            .join(' ');
        }
        return '';
      })
      .join('\n')
      .trim();

    // 음성 합성/전사 모델을 지원하지 않는 키면 채팅 패스스루로 새지 않게 여기서 막는다.
    // (키를 바꾼 직후 이전 모델이 남아 있으면 음성 모델 + 다른 제공자 키 조합이 생기기 쉽다.)
    if (
      input.speechOutput &&
      provider !== 'openrouter' &&
      provider !== 'gemini' &&
      provider !== 'orcarouter' &&
      provider !== 'vaaya'
    ) {
      set.status = 400;
      return {
        error: {
          message:
            '이 모델은 음성을 만드는 모델이에요. OpenRouter, OrcaRouter, Vaaya 또는 Gemini 키를 선택해 주세요.',
        },
      };
    }
    if (
      input.transcriptionOutput &&
      provider !== 'openrouter' &&
      provider !== 'gemini' &&
      provider !== 'orcarouter' &&
      provider !== 'vaaya'
    ) {
      set.status = 400;
      return {
        error: {
          message:
            '이 모델은 음성을 글로 바꾸는 모델이에요. OpenRouter, OrcaRouter, Vaaya 또는 Gemini 키를 선택해 주세요.',
        },
      };
    }

    // 이미지 생성 모델은 채팅이 아니라 Images API로 보낸다.
    if (input.imageOutput && (provider === 'openrouter' || provider === 'orcarouter')) {
      const prompt = promptText;
      try {
        const res = await fetch(
          provider === 'orcarouter'
            ? 'https://www.orcarouter.ai/api/v1/images/generations'
            : 'https://openrouter.ai/api/v1/images',
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${resolved.apiKey}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(
              provider === 'orcarouter'
                ? { model, prompt, n: 1 }
                : {
                    model,
                    prompt,
                    n: 1,
                    aspect_ratio: '1:1',
                    zdr: false,
                    data_collection: 'allow',
                  }
            ),
          }
        );
        const text = await res.text();
        if (!res.ok) {
          logUiTest(
            provider,
            model,
            resolved.apiKey,
            resolved.alias,
            'failure',
            res.status,
            null,
            Date.now() - startedAt,
            text
          );
          set.status = 502;
          return {
            error: {
              message: `이미지 생성에 실패했어요 (HTTP ${res.status}): ${text.slice(0, 300)}`,
            },
          };
        }
        const raw = JSON.parse(text) as Record<string, unknown>;
        const dataRaw = Array.isArray(raw.data) ? raw.data : [];
        const images = dataRaw
          .map((item) => item as Record<string, unknown>)
          .map((item) => {
            const mediaType = typeof item.media_type === 'string' ? item.media_type : 'image/png';
            if (typeof item.b64_json === 'string' && item.b64_json)
              return `data:${mediaType};base64,${item.b64_json}`;
            if (typeof item.url === 'string') return item.url;
            return '';
          })
          .filter(Boolean);
        logUiTest(
          provider,
          model,
          resolved.apiKey,
          resolved.alias,
          'success',
          200,
          null,
          Date.now() - startedAt
        );
        return { images, model };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        logUiTest(
          provider,
          model,
          resolved.apiKey,
          resolved.alias,
          'failure',
          0,
          'network_error',
          Date.now() - startedAt,
          message
        );
        set.status = 502;
        return {
          error: {
            message: `이미지 생성 중 연결이 어려워요. 조금 뒤 다시 시도해 주세요. (${message})`,
          },
        };
      }
    }

    // 음성 합성 모델은 채팅이 아니라 Speech API로 보낸다.
    if (
      input.speechOutput &&
      (provider === 'openrouter' ||
        provider === 'gemini' ||
        provider === 'orcarouter' ||
        provider === 'vaaya')
    ) {
      try {
        if (provider === 'gemini') {
          const res = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
            {
              method: 'POST',
              headers: {
                'x-goog-api-key': resolved.apiKey,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                contents: [{ parts: [{ text: promptText }] }],
                generationConfig: {
                  responseModalities: ['AUDIO'],
                  speechConfig: {
                    voiceConfig: {
                      prebuiltVoiceConfig: { voiceName: input.voice?.trim() || 'Kore' },
                    },
                  },
                },
              }),
            }
          );
          const text = await res.text();
          if (!res.ok) {
            logUiTest(
              provider,
              model,
              resolved.apiKey,
              resolved.alias,
              'failure',
              res.status,
              null,
              Date.now() - startedAt,
              text
            );
            set.status = 502;
            return {
              error: {
                message: `음성 합성에 실패했어요 (HTTP ${res.status}): ${text.slice(0, 300)}`,
              },
            };
          }
          const raw = JSON.parse(text) as {
            candidates?: Array<{
              content?: {
                parts?: Array<{ inlineData?: { mimeType?: string; data?: string } }>;
              };
            }>;
          };
          const inline = (raw.candidates?.[0]?.content?.parts ?? []).find(
            (p) => p.inlineData?.data
          );
          if (!inline?.inlineData?.data) {
            set.status = 502;
            return { error: { message: '음성 데이터를 받지 못했어요.' } };
          }
          logUiTest(
            provider,
            model,
            resolved.apiKey,
            resolved.alias,
            'success',
            200,
            null,
            Date.now() - startedAt
          );
          return {
            audio: `data:${inline.inlineData.mimeType ?? 'audio/wav'};base64,${inline.inlineData.data}`,
            model,
          };
        }
        const languageOption = speechLanguageOptionForModel(model);
        const language = input.language?.trim();
        const responseFormat =
          input.speechFormat === 'pcm' || input.speechFormat === 'wav' ? input.speechFormat : 'mp3';
        const res = await fetch(
          provider === 'orcarouter'
            ? 'https://www.orcarouter.ai/api/v1/audio/speech'
            : provider === 'vaaya'
              ? 'https://vaaya.ai/api/llm/v1/audio/speech'
              : 'https://openrouter.ai/api/v1/audio/speech',
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${resolved.apiKey}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(
              provider === 'orcarouter' || provider === 'vaaya'
                ? {
                    model,
                    input: promptText,
                    ...(input.voice?.trim() ? { voice: input.voice.trim() } : {}),
                    response_format: responseFormat,
                  }
                : {
                    model,
                    input: promptText,
                    ...(input.voice?.trim() ? { voice: input.voice.trim() } : {}),
                    response_format: responseFormat,
                    provider: {
                      zdr: false,
                      data_collection: 'allow',
                      ...(languageOption && language
                        ? {
                            options: {
                              [languageOption.provider]: { [languageOption.field]: language },
                            },
                          }
                        : {}),
                    },
                  }
            ),
          }
        );
        if (!res.ok) {
          const text = await res.text();
          logUiTest(
            provider,
            model,
            resolved.apiKey,
            resolved.alias,
            'failure',
            res.status,
            null,
            Date.now() - startedAt,
            text
          );
          set.status = 502;
          const message =
            res.status === 402 && (text.includes('openrouter_credits') || text.includes('$0.50'))
              ? 'OpenRouter 계정에 오디오용 크레딧이 부족해요. 오디오 요청에는 최소 $0.50 이상 잔액이 필요해요. https://openrouter.ai/settings/credits 에서 충전한 뒤 다시 시도해 주세요.'
              : `음성 합성에 실패했어요 (HTTP ${res.status}): ${text.slice(0, 300)}`;
          return {
            error: {
              message,
            },
          };
        }
        const contentType = res.headers.get('content-type') ?? 'audio/mpeg';
        const bytes = new Uint8Array(await res.arrayBuffer());
        // 원본 PCM은 브라우저 <audio>가 재생하지 못해 오류로 표시되므로 WAV로 감싼다.
        const isPcm = /pcm/i.test(contentType) || contentType.includes('L16');
        const audioBytes = isPcm
          ? wrapPcmAsWav(bytes, pcmSampleRateForModel(model))
          : Buffer.from(bytes);
        const audio = `data:${isPcm ? 'audio/wav' : contentType};base64,${audioBytes.toString('base64')}`;
        logUiTest(
          provider,
          model,
          resolved.apiKey,
          resolved.alias,
          'success',
          200,
          null,
          Date.now() - startedAt
        );
        return { audio, model };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        logUiTest(
          provider,
          model,
          resolved.apiKey,
          resolved.alias,
          'failure',
          0,
          'network_error',
          Date.now() - startedAt,
          message
        );
        set.status = 502;
        return {
          error: {
            message: `음성 합성 중 연결이 어려워요. 조금 뒤 다시 시도해 주세요. (${message})`,
          },
        };
      }
    }

    // 음성 전사 모델은 첨부 오디오를 Transcriptions API로 보낸다.
    if (
      input.transcriptionOutput &&
      (provider === 'openrouter' ||
        provider === 'gemini' ||
        provider === 'orcarouter' ||
        provider === 'vaaya')
    ) {
      const dataUrl = input.audio?.dataUrl ?? '';
      const match = dataUrl.match(/^data:([^;,]+)(?:;[^;,]+)*;base64,(.*)$/s);
      if (!match) {
        set.status = 400;
        return { error: { message: '전사할 오디오 파일을 첨부해 주세요.' } };
      }
      if (provider === 'gemini') {
        try {
          const res = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
            {
              method: 'POST',
              headers: {
                'x-goog-api-key': resolved.apiKey,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                contents: [
                  {
                    parts: [
                      { text: 'Transcribe this audio to text.' },
                      { inlineData: { mimeType: match[1], data: match[2] } },
                    ],
                  },
                ],
              }),
            }
          );
          const text = await res.text();
          if (!res.ok) {
            logUiTest(
              provider,
              model,
              resolved.apiKey,
              resolved.alias,
              'failure',
              res.status,
              null,
              Date.now() - startedAt,
              text
            );
            set.status = 502;
            return {
              error: {
                message: `음성 전사에 실패했어요 (HTTP ${res.status}): ${text.slice(0, 300)}`,
              },
            };
          }
          const raw = JSON.parse(text) as {
            candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
          };
          const content = (raw.candidates?.[0]?.content?.parts ?? [])
            .map((p) => p.text ?? '')
            .join('');
          logUiTest(
            provider,
            model,
            resolved.apiKey,
            resolved.alias,
            'success',
            200,
            null,
            Date.now() - startedAt
          );
          return { content, model };
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          logUiTest(
            provider,
            model,
            resolved.apiKey,
            resolved.alias,
            'failure',
            0,
            'network_error',
            Date.now() - startedAt,
            message
          );
          set.status = 502;
          return {
            error: {
              message: `음성 전사 중 연결이 어려워요. 조금 뒤 다시 시도해 주세요. (${message})`,
            },
          };
        }
      }
      try {
        const form = new FormData();
        form.append(
          'file',
          new Blob([Buffer.from(match[2], 'base64')], { type: match[1] }),
          input.audio?.name ?? 'audio.mp3'
        );
        form.append('model', model);
        const res = await fetch(
          provider === 'orcarouter'
            ? 'https://www.orcarouter.ai/api/v1/audio/transcriptions'
            : provider === 'vaaya'
              ? 'https://vaaya.ai/api/llm/v1/audio/transcriptions'
              : 'https://openrouter.ai/api/v1/audio/transcriptions',
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${resolved.apiKey}` },
            body: form,
          }
        );
        const text = await res.text();
        if (!res.ok) {
          logUiTest(
            provider,
            model,
            resolved.apiKey,
            resolved.alias,
            'failure',
            res.status,
            null,
            Date.now() - startedAt,
            text
          );
          set.status = 502;
          const message =
            res.status === 402 && text.includes('openrouter_credits')
              ? 'OpenRouter 계정에 오디오용 크레딧이 부족해요. 오디오 요청에는 최소 $0.50 이상 잔액이 필요해요. https://openrouter.ai/settings/credits 에서 충전한 뒤 다시 녹음해 보내 주세요.'
              : `음성 전사에 실패했어요 (HTTP ${res.status}): ${text.slice(0, 300)}`;
          return {
            error: {
              message,
            },
          };
        }
        const raw = JSON.parse(text) as { text?: string };
        logUiTest(
          provider,
          model,
          resolved.apiKey,
          resolved.alias,
          'success',
          200,
          null,
          Date.now() - startedAt
        );
        return { content: raw.text ?? '', model };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        logUiTest(
          provider,
          model,
          resolved.apiKey,
          resolved.alias,
          'failure',
          0,
          'network_error',
          Date.now() - startedAt,
          message
        );
        set.status = 502;
        return {
          error: {
            message: `음성 전사 중 연결이 어려워요. 조금 뒤 다시 시도해 주세요. (${message})`,
          },
        };
      }
    }

    // Hugging Face 영상 생성 모델(Lightricks LTX-2.3 Distilled 22B · 1× 저차감)은 Space /generate_video로 보낸다.
    const isHfVideoRequest =
      Boolean(input.videoOutput) ||
      (provider === 'huggingface' &&
        Boolean(model.trim()) &&
        normalizeHuggingFaceVideoModel(model) !== null);
    if (isHfVideoRequest) {
      if (provider !== 'huggingface') {
        set.status = 400;
        return {
          error: {
            message: '이 모델은 영상을 만드는 모델이에요. Hugging Face 키를 선택해 주세요.',
          },
        };
      }
      const videoModel = normalizeHuggingFaceVideoModel(model);
      if (!videoModel) {
        set.status = 400;
        return {
          error: {
            message: `지원하지 않는 영상 모델이에요. '${HUGGINGFACE_VIDEO_MODEL_ID}'만 사용할 수 있어요.`,
          },
        };
      }
      const videoPrompt = latestUserPrompt(chatRequest) || promptText;
      const videoImage = input.videoImage?.trim() || latestUserImageUrl(chatRequest);
      const validated = validateVideoInput({
        prompt: videoPrompt,
        seconds: input.videoSeconds,
        aspectRatio: input.videoAspectRatio,
        quality: input.videoQuality,
        enhancePrompt: input.videoEnhancePrompt,
        seed: input.videoSeed,
        image: videoImage,
        lastImage: input.videoLastImage?.trim() || undefined,
        loop: input.videoLoop === true,
      });
      if (!validated.ok) {
        set.status = 400;
        return { error: { message: validated.message } };
      }
      const v = validated.value;
      const beforeQuotaRes = await huggingFaceQuotaCache.get(resolved.apiKey, {
        forceRefresh: true,
      });
      const beforeQuota = beforeQuotaRes.ok ? beforeQuotaRes.quota : null;
      const videoStartedAt = Date.now();
      const videoResult = await callHuggingFaceVideo(resolved.apiKey, {
        prompt: v.prompt,
        seconds: v.seconds,
        width: v.width,
        height: v.height,
        enhancePrompt: v.enhancePrompt,
        seed: v.seed,
        image: v.image,
        lastImage: v.lastImage,
        loop: v.loop,
      });
      if (!videoResult.ok || !videoResult.video) {
        const quotaHit = videoResult.status === 429 || /ZeroGPU|quota/i.test(videoResult.errorBody);
        if (quotaHit) {
          await huggingFaceQuotaCache.get(resolved.apiKey, { forceRefresh: true });
        }
        const friendly = quotaHit
          ? 'Hugging Face ZeroGPU 무료 쿼터를 다 썼거나 남은 시간이 부족해요. 다른 Hugging Face 키를 추가하거나 쿼터가 초기화된 뒤 다시 시도해 주세요.'
          : videoResult.status === 401 || videoResult.status === 403
            ? `Hugging Face 키가 거부됐어요 (HTTP ${videoResult.status}). 키 값을 확인해 주세요.`
            : videoResult.status === 400
              ? `영상 생성 요청이 거부됐어요: ${videoResult.errorBody.slice(0, 300)}`
              : `영상 생성에 실패했어요 (HTTP ${videoResult.status}): ${videoResult.errorBody.slice(0, 300)}`;
        logUiTest(
          provider,
          videoModel,
          resolved.apiKey,
          resolved.alias,
          'failure',
          videoResult.status,
          quotaHit ? 'daily_exhausted' : null,
          Date.now() - videoStartedAt,
          videoResult.errorBody
        );
        set.status = 502;
        return { error: { message: friendly } };
      }
      const afterQuotaRes = await huggingFaceQuotaCache.get(resolved.apiKey, {
        forceRefresh: true,
      });
      const afterQuota = afterQuotaRes.ok ? afterQuotaRes.quota : null;
      const gpuUsedSeconds = computeZeroGpuUsageDelta(beforeQuota, afterQuota);
      const detail = formatVideoLogDetail({
        seconds: v.seconds,
        width: v.width,
        height: v.height,
        mode: v.mode,
        gpuUsedSeconds,
        gpuRemainingSeconds: afterQuota?.remaining,
        gpuBaseSeconds: afterQuota?.base,
        seed: videoResult.seed,
      });
      const videoContentType = videoResult.contentType ?? 'video/mp4';
      const videoFilename = `ltx-video-${videoResult.seed ?? Date.now()}.mp4`;
      const storedVideo = gatewayMediaStore.put({
        bytes: videoResult.video,
        contentType: videoContentType,
        filename: videoFilename,
      });
      const video = `data:${videoContentType};base64,${Buffer.from(videoResult.video).toString('base64')}`;
      logUiTest(
        provider,
        videoModel,
        resolved.apiKey,
        resolved.alias,
        'success',
        200,
        null,
        Date.now() - videoStartedAt,
        detail
      );
      return {
        video,
        videoDownloadUrl: storedVideo?.downloadUrl ?? null,
        videoFilename: storedVideo?.filename ?? videoFilename,
        model: videoModel,
        videoMeta: {
          model: videoModel,
          seconds: v.seconds,
          width: v.width,
          height: v.height,
          aspectRatio: v.aspectRatio,
          quality: v.quality,
          mode: v.mode,
          loop: v.loop,
          seed: videoResult.seed ?? null,
          contentType: videoContentType,
          generationId: videoResult.generationId ?? null,
          gpuUsage: {
            usedSeconds: gpuUsedSeconds ?? null,
            remainingSeconds: afterQuota?.remaining ?? null,
            baseSeconds: afterQuota?.base ?? null,
            resetsAt: afterQuota?.resetsAt ?? null,
            overquotaUsedSeconds: afterQuota?.overquotaUsed ?? null,
            keyHash: hashOf(resolved.apiKey),
            keyAlias: resolved.alias,
          },
        },
      };
    }

    // Hugging Face 음악 생성 모델은 채팅이 아니라 Space /compose API로 보낸다.
    if (input.musicOutput || provider === 'huggingface') {
      if (provider !== 'huggingface') {
        set.status = 400;
        return {
          error: {
            message: '이 모델은 음악을 만드는 모델이에요. Hugging Face 키를 선택해 주세요.',
          },
        };
      }
      const musicModel = normalizeHuggingFaceMusicModel(model);
      if (!musicModel) {
        set.status = 400;
        return {
          error: {
            message: `지원하지 않는 음악 모델이에요. '${HUGGINGFACE_MUSIC_MODEL_ID}'만 사용할 수 있어요.`,
          },
        };
      }
      const musicPrompt = latestUserPrompt(chatRequest) || promptText;
      const validated = validateMusicInput(musicPrompt, input.musicLyrics, input.musicSeconds);
      if (!validated.ok) {
        set.status = 400;
        return { error: { message: validated.message } };
      }
      const beforeQuotaRes = await huggingFaceQuotaCache.get(resolved.apiKey, {
        forceRefresh: true,
      });
      const beforeQuota = beforeQuotaRes.ok ? beforeQuotaRes.quota : null;
      const musicStartedAt = Date.now();
      const musicResult = await callHuggingFaceMusic(resolved.apiKey, {
        prompt: musicPrompt,
        lyrics: input.musicLyrics,
        seconds: validated.seconds,
        seed: input.musicSeed,
      });
      if (!musicResult.ok || !musicResult.audio) {
        const quotaHit = musicResult.status === 429 || /ZeroGPU|quota/i.test(musicResult.errorBody);
        if (quotaHit) {
          await huggingFaceQuotaCache.get(resolved.apiKey, { forceRefresh: true });
        }
        const friendly = quotaHit
          ? 'Hugging Face ZeroGPU 무료 쿼터를 다 썼어요. 다른 Hugging Face 키를 추가하거나 쿼터가 초기화된 뒤 다시 시도해 주세요.'
          : musicResult.status === 401 || musicResult.status === 403
            ? `Hugging Face 키가 거부됐어요 (HTTP ${musicResult.status}). 키 값을 확인해 주세요.`
            : musicResult.status === 400
              ? `음악 생성 요청이 거부됐어요: ${musicResult.errorBody.slice(0, 300)}`
              : `음악 생성에 실패했어요 (HTTP ${musicResult.status}): ${musicResult.errorBody.slice(0, 300)}`;
        logUiTest(
          provider,
          musicModel,
          resolved.apiKey,
          resolved.alias,
          'failure',
          musicResult.status,
          quotaHit ? 'daily_exhausted' : null,
          Date.now() - musicStartedAt,
          musicResult.errorBody
        );
        set.status = 502;
        return { error: { message: friendly } };
      }
      const afterQuotaRes = await huggingFaceQuotaCache.get(resolved.apiKey, {
        forceRefresh: true,
      });
      const afterQuota = afterQuotaRes.ok ? afterQuotaRes.quota : null;
      const gpuUsedSeconds = computeZeroGpuUsageDelta(beforeQuota, afterQuota);
      const effectiveSeconds = musicResult.actualSeconds ?? validated.seconds;
      const detail = formatMusicLogDetail({
        requestedSeconds: validated.seconds,
        actualSeconds: musicResult.actualSeconds,
        gpuUsedSeconds,
        gpuRemainingSeconds: afterQuota?.remaining,
        gpuBaseSeconds: afterQuota?.base,
        seed: musicResult.seed,
      });
      const musicContentType = musicResult.contentType ?? 'audio/mpeg';
      const audio = `data:${musicContentType};base64,${Buffer.from(musicResult.audio).toString('base64')}`;
      logUiTest(
        provider,
        musicModel,
        resolved.apiKey,
        resolved.alias,
        'success',
        200,
        null,
        Date.now() - musicStartedAt,
        detail
      );
      return {
        audio,
        model: musicModel,
        music: {
          model: musicModel,
          seconds: effectiveSeconds,
          requestedSeconds: validated.seconds,
          actualSeconds: musicResult.actualSeconds ?? null,
          seed: musicResult.seed ?? null,
          contentType: musicContentType,
          generationId: musicResult.generationId ?? null,
          gpuUsage: {
            usedSeconds: gpuUsedSeconds ?? null,
            remainingSeconds: afterQuota?.remaining ?? null,
            baseSeconds: afterQuota?.base ?? null,
            resetsAt: afterQuota?.resetsAt ?? null,
            overquotaUsedSeconds: afterQuota?.overquotaUsed ?? null,
            keyHash: hashOf(resolved.apiKey),
            keyAlias: resolved.alias,
          },
        },
      };
    }

    // 무료 모델 엔드포인트는 ZDR/데이터 수집 정책에 걸려 404(0 endpoints)가 되기 쉬우므로
    // 이미지 경로와 동일하게 zdr=false + data_collection=allow를 명시한다.
    // 단, 이 확장 필드는 OpenRouter/Kilo(OpenRouter 계열) 전용이다. Gemini는
    // 모르는 필드를 400(Unknown name)으로 거부하므로 실지 않는다.
    const includeRouterPolicyFields = provider === 'openrouter' || provider === 'kilo';
    const result = await proxyService.chatPassThrough(
      {
        model,
        messages: chatRequest,
        reasoning_effort: input.reasoningEffort,
        max_tokens: 2048,
        ...(includeRouterPolicyFields ? { zdr: false, data_collection: 'allow' as const } : {}),
      },
      { provider: provider as string, apiKey: resolved.apiKey, model }
    );
    if ('error' in result) {
      const last = result.error.attempts?.at(-1);
      logUiTest(
        provider,
        model,
        resolved.apiKey,
        resolved.alias,
        'failure',
        last?.httpStatus ?? 502,
        last?.errorCategory ?? null,
        Date.now() - startedAt,
        result.error.message
      );
      set.status = 502;
      return { error: result.error };
    }
    logUiTest(
      provider,
      model,
      resolved.apiKey,
      resolved.alias,
      'success',
      200,
      null,
      Date.now() - startedAt
    );
    return {
      content: result.choices[0]?.message?.content ?? '',
      model: result.model,
      usage: result.usage,
    };
  })
  .get('/gateway/media/:token/:filename', ({ params, request, set }) => {
    const item = gatewayMediaStore.get(params.token, params.filename);
    if (!item) {
      set.status = 404;
      const accept = request.headers.get('accept') ?? '';
      if (accept.includes('text/html')) {
        return new Response(
          '<!doctype html><html lang="ko"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><title>다운로드 링크 만료</title><style>body{margin:0;min-height:100dvh;display:grid;place-items:center;background:#0a0a0b;color:#ececf1;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;padding:24px;text-align:center}a{display:inline-block;margin-top:16px;padding:10px 16px;border-radius:8px;background:#26262c;color:#ececf1;text-decoration:none;border:1px solid #32323a}</style></head><body><div><h2>임시 다운로드 링크가 만료되었어요</h2><p>영상은 생성 후 30분 동안만 저장할 수 있어요.</p><a href="/gateway">게이트웨이로 돌아가기</a></div></body></html>',
          {
            status: 404,
            headers: {
              'Content-Type': 'text/html; charset=utf-8',
              'Cache-Control': 'private, no-store',
            },
          }
        );
      }
      return {
        error: {
          code: 'MEDIA_NOT_FOUND',
          message: '임시 다운로드 링크가 만료되었거나 올바르지 않아요.',
        },
      };
    }
    return new Response(item.bytes, {
      status: 200,
      headers: {
        'Content-Type': item.contentType,
        'Content-Disposition': `attachment; filename="${item.filename}"`,
        'Content-Length': String(item.bytes.byteLength),
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
      },
    });
  });

const GATEWAY_PAGE = `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover" />
<title>AI 게이트웨이 관리</title>
<style>
:root{
  --bg:#0a0a0b;
  --panel:#101012;
  --panel2:#151518;
  --hover:#1c1c20;
  --sel:#232329;
  --border:#26262b;
  --border2:#32323a;
  --text:#ececf1;
  --muted:#9a9aa3;
  --faint:#6d6d76;
  --blue:#2f6fed;
  --blue-hover:#3d7dff;
  --green:#3ecf8e;
  --red:#f2555a;
}
*{box-sizing:border-box}
*::-webkit-scrollbar{width:10px;height:10px}
*::-webkit-scrollbar-thumb{background:#2e2e34;border-radius:8px;border:3px solid transparent;background-clip:padding-box}
*::-webkit-scrollbar-track{background:transparent}
html,body{height:100%}
body{margin:0;overflow:hidden;background:var(--bg);color:var(--text);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Noto Sans KR",sans-serif;font-size:14px;line-height:1.45}
.app{display:flex;flex-direction:column;height:100dvh}
header.top{height:52px;flex-shrink:0;display:flex;align-items:center;gap:14px;padding:0 16px;border-bottom:1px solid var(--border);background:var(--panel)}
h1{font-size:14px;font-weight:650;margin:0;white-space:nowrap;letter-spacing:-0.01em}
.top .spacer{flex:1}
.secret{display:flex;gap:8px;align-items:center}
.secret .input{width:230px}
.secret .btn[hidden],.secret .auth-status[hidden]{display:none}
.auth-status{font-size:12px;font-weight:600;color:var(--green);white-space:nowrap;max-width:170px;overflow:hidden;text-overflow:ellipsis}
input[type="password"]{letter-spacing:1px}
.input{height:36px;border-radius:8px;border:1px solid var(--border2);background:#17171a;color:var(--text);padding:0 12px;font-size:13.5px;width:100%}
.input:focus{outline:2px solid var(--blue);outline-offset:1px}
.input::placeholder{color:var(--faint)}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:36px;padding:0 14px;border-radius:8px;border:1px solid var(--border2);font-size:13.5px;font-weight:600;cursor:pointer;transition:background .12s,transform .05s;background:#26262c;color:var(--text);white-space:nowrap}
a.btn{text-decoration:none}
.btn:hover{background:#303038}
.btn:active{transform:scale(.98)}
.btn:disabled{opacity:.45;cursor:not-allowed}
.btn.secondary{background:#26262c}
.btn.oghost{background:transparent;color:var(--muted);border-color:transparent;height:34px;padding:0 8px}
.btn.oghost:hover{background:var(--hover);color:var(--text)}
.btn.blue{background:var(--blue);border-color:transparent;color:#fff}
.btn.blue:hover{background:var(--blue-hover)}
.btn svg{flex-shrink:0}
.btn.icon{width:36px;padding:0;flex-shrink:0}
.btn.send{width:38px;height:38px;border-radius:999px;padding:0;flex-shrink:0}
.tabs{display:flex;background:var(--panel2);border:1px solid var(--border);border-radius:9px;padding:3px;gap:2px;flex-shrink:0}
.tab{appearance:none;background:none;border:none;padding:5px 14px;border-radius:6px;font-size:13px;font-weight:600;color:var(--muted);cursor:pointer;min-height:30px;display:inline-flex;align-items:center;gap:6px}
.tab svg{flex-shrink:0}
.tab:hover{color:var(--text)}
.tab[aria-selected="true"]{background:#2c2c33;color:var(--text)}
.layout{flex:1;min-height:0;display:flex}
aside.side{width:304px;flex-shrink:0;border-right:1px solid var(--border);background:var(--panel);display:flex;flex-direction:column;overflow:hidden}
main.main{flex:1;min-width:0;min-height:0;display:flex;flex-direction:column;background:var(--bg)}
.acc-item{border-bottom:1px solid var(--border);display:flex;flex-direction:column;min-height:0;flex-shrink:0}
.acc-item.open{flex:1;min-height:0}
.acc-head{display:flex;align-items:center;gap:6px;padding:4px 8px 4px 14px;flex-shrink:0}
.acc-head:hover{background:var(--hover)}
.acc-toggle{display:flex;align-items:center;gap:8px;flex:1;min-width:0;padding:0;background:none;border:none;cursor:pointer;font-size:12px;font-weight:700;letter-spacing:.07em;text-transform:uppercase;color:var(--muted);text-align:left}
.acc-toggle:hover{color:var(--text)}
.acc-add-btn{width:26px;height:26px;padding:0;flex-shrink:0;border-radius:7px}
.acc-add-btn.on{background:var(--sel);color:var(--text)}
.acc-head .chev{flex-shrink:0;transition:transform .18s;color:var(--faint)}
.acc-item.open .chev{transform:rotate(180deg)}
.acc-panel{display:none}
.acc-item.open .acc-panel{display:block;flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;padding:2px 8px 8px}
.badge{display:inline-flex;align-items:center;border-radius:999px;border:1px solid var(--border2);padding:1px 8px;font-size:11.5px;font-weight:600;line-height:1.6;white-space:nowrap;color:var(--muted)}
.badge.secondary{background:var(--sel);color:var(--text);border-color:transparent}
.badge.blue{border-color:rgba(110,168,255,.45);color:#6ea8ff;background:rgba(47,111,237,.13)}
.badge.green{border-color:rgba(62,207,142,.4);color:var(--green);background:rgba(47,191,113,.1)}
.badge.amber{border-color:rgba(245,196,81,.45);color:#f5c451;background:rgba(245,196,81,.12)}
.badge.red{border-color:rgba(242,85,90,.45);color:#ff8f94;background:rgba(242,85,90,.1)}
.hf-quota-summary{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 8px 8px;margin:0 2px 6px;border-bottom:1px solid var(--border);font-size:12px;color:var(--muted);font-variant-numeric:tabular-nums}
.hf-quota-summary strong{color:var(--text)}
.hf-key-pill{flex-shrink:0;font-size:11px;font-weight:700;font-variant-numeric:tabular-nums;padding:1px 6px;border-radius:999px;border:1px solid var(--border2);color:var(--muted);background:var(--panel2);line-height:1.4}
.hf-key-pill.ok{color:var(--green);border-color:rgba(62,207,142,.4);background:rgba(47,191,113,.1)}
.hf-key-pill.warn{color:#f5c451;border-color:rgba(245,196,81,.45);background:rgba(245,196,81,.12)}
.hf-key-pill.bad{color:#ff8f94;border-color:rgba(242,85,90,.45);background:rgba(242,85,90,.1)}
.hf-bar{width:76px;height:6px;border-radius:999px;background:#26262c;overflow:hidden;flex-shrink:0}
.hf-bar-fill{height:100%;border-radius:999px;transition:width .25s ease;background:var(--green)}
.hf-bar-fill.warn{background:#f5c451}
.hf-bar-fill.bad{background:var(--red)}
.music-result-meta{display:flex;flex-direction:column;gap:4px;margin-bottom:8px}
.music-result-title{font-size:13.5px;font-weight:600;color:var(--text);font-variant-numeric:tabular-nums}
.music-result-sub{display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:12px;color:var(--muted);font-variant-numeric:tabular-nums}
.music-result-note{font-size:12px;color:var(--faint)}
.badge.aa-badge{flex-shrink:0;justify-content:center;min-width:54px;font-size:12px;font-weight:800;padding:2px 9px;border-color:rgba(110,168,255,.55);color:#8ab8ff;background:rgba(47,111,237,.18)}
.key-row-wrap{display:flex;align-items:center;gap:2px;min-width:0}
.key-row{display:flex;align-items:center;gap:8px;flex:1;min-width:0;width:auto;padding:4px 9px;border-radius:7px;border:1px solid transparent;background:none;cursor:pointer;text-align:left;color:var(--text);min-height:30px}
.key-row:hover{background:var(--hover)}
.key-row.sel{background:var(--sel);border-color:var(--border2)}
.key-action{width:28px;height:28px;padding:0;flex-shrink:0;font-size:12.5px}
.key-action svg{display:block}
.key-action.copied{color:var(--green)}
.dot{width:7px;height:7px;border-radius:999px;flex-shrink:0;background:#4a4a52}
.dot.ok{background:var(--green)}
.dot.bad{background:var(--red)}
.key-alias{font-size:13px;font-weight:550;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;line-height:1.35;flex:1;min-width:0}
.key-edit{margin:4px 2px 8px;padding:10px;border:1px solid var(--border2);border-radius:10px;background:var(--panel2);display:flex;flex-direction:column;gap:8px}
.key-edit .input{height:32px;font-size:13px}
.key-edit-actions{display:flex;gap:8px;align-items:center}
.btn.small{height:30px;padding:0 12px;font-size:12.5px}
.add-form{display:none;margin:4px 2px 8px;padding:10px;border:1px solid var(--border2);border-radius:10px;background:var(--panel2);flex-direction:column;gap:8px}
.add-form.show{display:flex}
.empty{color:var(--faint);font-size:13px;padding:14px 10px;text-align:center}
.main-head{flex-shrink:0;padding:14px 20px;border-bottom:1px solid var(--border);display:flex;flex-direction:column;gap:10px;background:var(--panel)}
.context-line{display:flex;align-items:center;gap:8px;font-size:13.5px;flex-wrap:wrap}
.model-row{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
select.input{appearance:none;padding-right:36px;background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' viewBox='0 0 24 24' fill='none' stroke='%239a9aa3' stroke-width='2'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E");background-repeat:no-repeat;background-position:right 12px center}
.meta-row{display:flex;gap:6px;align-items:center;flex-wrap:wrap;color:var(--muted);font-size:12.5px}
.meta-row .mod{display:inline-flex;align-items:center;gap:4px}
.seg{display:inline-flex;background:var(--panel2);border:1px solid var(--border);border-radius:9px;padding:3px;gap:2px}
.seg button{border:none;background:none;padding:5px 12px;border-radius:6px;font-size:12.5px;font-weight:600;color:var(--muted);cursor:pointer;min-height:30px}
.seg button:hover{color:var(--text)}
.seg button.on{background:#33333b;color:var(--text)}
.seg button:disabled{opacity:.4;cursor:not-allowed}
label.lbl{font-size:12px;font-weight:600;color:var(--faint)}
.chat{flex:1;min-height:0;overflow-y:auto;padding:24px 20px;display:flex;flex-direction:column;gap:20px}
.msg{align-self:center;width:100%;max-width:880px;display:flex;flex-direction:column}
.msg.user{align-items:flex-end}
.msg.assistant{align-items:flex-start}
.bubble{font-size:14.5px;line-height:1.65;white-space:pre-wrap;word-break:break-word}
.msg.user .bubble{background:#1d1d22;border:1px solid var(--border2);border-radius:14px;padding:10px 15px;max-width:78%}
.msg.assistant .bubble{background:transparent;padding:2px 0;max-width:100%}
.bubble img{max-width:100%;border-radius:10px;display:block}
.bubble video{max-width:100%;max-height:460px;border-radius:10px;display:block;background:#000}
.video-actions{display:flex;align-items:center;gap:8px;margin-top:8px;flex-wrap:wrap}
.chat-empty{margin:auto;text-align:center;color:var(--faint);font-size:14px}
.chat-empty .big{margin-bottom:10px;display:flex;justify-content:center;color:var(--faint)}
.composer{flex-shrink:0;padding:8px 20px 16px;background:var(--bg)}
.composer-box{max-width:880px;margin:0 auto;border:1px solid var(--border2);background:var(--panel2);border-radius:16px;padding:12px 12px 8px}
.composer-input{border:none;background:transparent;height:auto;min-height:44px;padding:2px 4px;resize:none;line-height:1.5;font-size:14.5px}
.composer-input:focus{outline:none}
.composer-row{display:flex;align-items:center;gap:8px;margin-top:6px}
.attach-chips{display:flex;gap:8px;flex-wrap:wrap}
.attach-chips:not(:empty){margin-bottom:10px}
.chip{display:inline-flex;align-items:center;gap:6px;background:var(--sel);border:1px solid var(--border2);border-radius:999px;padding:5px 8px 5px 12px;font-size:12.5px;max-width:100%}
.chip-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:260px}
.chip button{border:none;background:none;cursor:pointer;color:var(--muted);line-height:1;padding:2px 4px;border-radius:999px;display:inline-flex;align-items:center;flex-shrink:0}
.chip button svg{display:block}
.chip button:hover{color:var(--red)}
.hint{font-size:12px;color:var(--faint)}
.rec-bar{display:flex;align-items:center;gap:7px;margin-top:8px;font-size:12.5px;font-weight:650;color:#ff8f94}
.rec-bar[hidden]{display:none}
.rec-bar .rec-dot{width:8px;height:8px;border-radius:999px;background:var(--red);flex-shrink:0;animation:rec-pulse 1s ease-in-out infinite}
.rec-bar .rec-guide{color:var(--faint);font-weight:500}
@keyframes rec-pulse{0%,100%{opacity:1}50%{opacity:.25}}
#micBtn.recording{background:rgba(242,85,90,.16);color:#ff8f94;border-color:rgba(242,85,90,.45)}
#paneLogs{flex:1;min-height:0;flex-direction:column}
#paneApi{flex:1;min-height:0;flex-direction:column}
.api-layout{flex:1;min-height:0;display:flex}
.api-list{width:304px;flex-shrink:0;border-right:1px solid var(--border);background:var(--panel);overflow-y:auto;padding:10px}
.api-group{font-size:11px;font-weight:700;letter-spacing:.06em;color:var(--faint);text-transform:uppercase;margin:12px 4px 6px}
.api-ep{width:100%;display:flex;align-items:center;gap:8px;padding:7px 8px;border-radius:7px;border:1px solid transparent;background:none;color:var(--text);cursor:pointer;text-align:left;font-size:12.5px}
.api-ep:hover{background:var(--hover)}
.api-ep.sel{background:var(--sel);border-color:var(--border2)}
.api-ep .path{font-family:var(--code-font,monospace);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.m-badge{flex-shrink:0;font-size:10px;font-weight:800;letter-spacing:.04em;border-radius:5px;padding:2px 6px;border:1px solid}
.m-get{color:#3ecf8e;border-color:rgba(62,207,142,.45);background:rgba(47,191,113,.1)}
.m-post{color:#f5c451;border-color:rgba(245,196,81,.45);background:rgba(245,196,81,.1)}
.api-main{flex:1;min-width:0;min-height:0;overflow-y:auto;padding:18px 22px;display:flex;flex-direction:column;gap:12px}
.api-head{display:flex;align-items:flex-start;gap:10px}
.api-title{font-size:15px;font-weight:700;display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.api-route{font-family:var(--code-font,monospace);font-size:13px;color:var(--muted)}
.api-params{display:flex;flex-direction:column;gap:8px}
.api-param{display:flex;align-items:center;gap:10px}
.api-param label{width:150px;flex-shrink:0;font-size:12.5px;color:var(--muted)}
.api-param label .kind{color:var(--faint);font-size:11px}
.api-param .input{flex:1;min-width:0}
.api-subhead{display:flex;align-items:center;gap:10px;font-size:12.5px;font-weight:700;color:var(--muted)}
.api-body{width:100%;height:auto;font-family:var(--code-font,monospace);font-size:12.5px;line-height:1.55;resize:vertical}
.api-actions{display:flex;align-items:center;gap:8px}
.api-resp{flex:1;min-height:180px;overflow:auto;background:var(--panel);border:1px solid var(--border);border-radius:9px;padding:14px;font-family:var(--code-font,monospace);font-size:12.5px;line-height:1.6;white-space:pre-wrap;word-break:break-word;color:var(--text)}
.api-resp-meta{font-size:12px;font-weight:600}
.api-resp-table{flex:1;min-height:180px;overflow:auto;background:var(--panel);border:1px solid var(--border);border-radius:9px;color:var(--text)}
.api-resp-table .api-tbl-meta{padding:10px 14px;font-size:12px;font-weight:650;color:var(--muted);border-bottom:1px solid var(--border)}
.api-resp-table table{width:100%;border-collapse:collapse;font-size:12.5px}
.api-resp-table th{text-align:left;font-weight:650;color:var(--muted);background:var(--panel);border-bottom:1px solid var(--border);padding:8px 12px;white-space:nowrap;position:sticky;top:0;z-index:1}
.api-resp-table td{padding:8px 12px;border-bottom:1px solid var(--border);vertical-align:top;word-break:break-word;max-width:340px}
.api-resp-table tbody tr:hover{background:var(--hover)}
@media(max-width:900px){.api-layout{flex-direction:column}.api-list{width:100%;max-height:30vh;border-right:none;border-bottom:1px solid var(--border)}}
.filters{flex-shrink:0;display:flex;gap:10px;flex-wrap:wrap;align-items:center;padding:14px 20px;border-bottom:1px solid var(--border);background:var(--panel)}
.filters select.input{width:auto}
.filters .input[type="search"]{width:260px}
.check{display:inline-flex;align-items:center;gap:6px;font-size:13.5px;cursor:pointer;color:var(--muted)}
.log-scroll{flex:1;min-height:0;overflow:auto}
table.tbl{width:100%;border-collapse:collapse;font-size:13px}
.tbl th{text-align:left;font-weight:650;color:var(--muted);background:var(--panel);border-bottom:1px solid var(--border);padding:9px 14px;white-space:nowrap;position:sticky;top:0;z-index:1}
.tbl td{padding:9px 14px;border-bottom:1px solid var(--border);vertical-align:top}
.tbl tbody tr.data{cursor:pointer}
.tbl tbody tr.data:hover{background:var(--hover)}
.tbl .detail td{background:#0d0d0f;font-size:12.5px;color:var(--muted)}
.toast{position:fixed;left:50%;bottom:26px;transform:translateX(-50%) translateY(16px);background:#ececf1;color:#141416;border:1px solid #3a3a41;padding:11px 18px;border-radius:999px;font-size:13.5px;font-weight:600;opacity:0;pointer-events:none;transition:all .2s;z-index:99;max-width:90vw;text-align:center;box-shadow:0 10px 32px rgba(0,0,0,.5)}
.toast.show{opacity:1;transform:translateX(-50%) translateY(0)}
.toast.err{background:#3d1618;border-color:rgba(242,85,90,.5);color:#ffb3b8}
.spin{display:inline-block;width:15px;height:15px;border:2px solid rgba(255,255,255,.35);border-top-color:#fff;border-radius:999px;animation:sp .7s linear infinite;vertical-align:-2px}
@keyframes sp{to{transform:rotate(360deg)}}
.mobile-only{display:none}
.head-details,.head-details-body,.opt-field,.filters-main,.filters-extra,.api-list-items{display:contents}
#contextLine{order:-2}
.model-row{order:-1}
#logProvider{order:1}
#logStatus{order:2}
#logQuery{order:3}
#logRefresh{order:4}
.filters-extra .check,#logSourceHint{order:5}
#modelPickerBtn{display:none}
#optionsSheetBtn{display:none;position:relative}
#optionsSheetBtn.has-active::after{content:"";position:absolute;top:5px;right:5px;width:7px;height:7px;border-radius:999px;background:var(--blue);box-shadow:0 0 0 2px #26262c}
#secretToggleBtn{position:relative}
.secret-dot{position:absolute;top:5px;right:5px;width:7px;height:7px;border-radius:999px;background:#6d6d76;box-shadow:0 0 0 2px #26262c}
.secret-dot.ok{background:var(--green)}
.secret-dot.warn{background:#f5c451}
.secret-dot.bad{background:var(--red)}
.mobile-summary-bar{display:none}
.options-scrim{display:none}
.api-bar{display:none}
.api-scrim{display:none}
.key-bar{display:none}
.key-scrim{display:none}
.sheet-bar{display:none}
.sheet-handle{width:36px;height:4px;border-radius:999px;background:#3a3a44;margin:8px auto 4px;flex-shrink:0}
.model-sheet{position:fixed;inset:0;z-index:60;display:none}
.model-sheet.open{display:block}
.model-sheet .scrim{position:absolute;inset:0;background:rgba(0,0,0,.55)}
.model-sheet .sheet{position:absolute;left:0;right:0;bottom:0;max-height:78dvh;background:var(--panel);border-top:1px solid var(--border2);border-radius:18px 18px 0 0;display:flex;flex-direction:column}
.model-sheet .sheet-head{display:flex;gap:8px;align-items:center;padding:8px 12px 8px}
.model-sheet .sheet-head .input{flex:1;min-width:0}
.model-type-tabs{display:flex;gap:6px;flex-shrink:0;overflow-x:auto;padding:2px 12px 10px;scrollbar-width:none}
.model-type-tabs::-webkit-scrollbar{display:none}
.model-type-tabs[hidden]{display:none}
.model-type-tab{appearance:none;display:inline-flex;align-items:center;gap:5px;flex-shrink:0;min-height:34px;padding:5px 12px;border-radius:999px;border:1px solid var(--border2);background:var(--panel2);color:var(--muted);font-size:12.5px;font-weight:600;cursor:pointer;white-space:nowrap}
.model-type-tab:hover{color:var(--text)}
.model-type-tab[aria-selected="true"]{background:#2c2c33;color:var(--text)}
.model-type-count{font-size:11px;font-weight:700;color:var(--faint)}
.model-type-tab[aria-selected="true"] .model-type-count{color:var(--muted)}
.model-list{overflow-y:auto;padding:4px 8px calc(12px + env(safe-area-inset-bottom))}
.model-item{width:100%;display:flex;align-items:center;gap:8px;min-height:44px;padding:10px 10px;border:none;border-radius:10px;background:none;color:var(--text);font-size:14px;text-align:left;cursor:pointer}
.model-item:hover{background:var(--hover)}
.model-item.sel{background:var(--sel)}
.model-item .nm{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.model-item .aa-badge{margin-left:auto}
#modelPickerBtn .cur{display:inline-flex;align-items:center;gap:6px;min-width:0}
#modelPickerBtn .pk-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
#modelPickerBtn .pk-mod{color:var(--muted);flex-shrink:0;white-space:nowrap;font-size:12px;font-weight:600}
@media (max-width:900px){
  .mobile-only{display:inline-flex}
  header.top{flex-wrap:wrap;height:auto;min-height:46px;padding:5px 10px;padding-top:max(5px,env(safe-area-inset-top));row-gap:6px;column-gap:6px}
  header.top h1{font-size:13.5px;overflow:hidden;text-overflow:ellipsis;min-width:0}
  .top .spacer{display:none}
  .tabs{margin-left:auto}
  /* 모바일에서는 시크릿 입력을 기본 접어두고 헤더 자물쇠 버튼으로 열고 닫아 대화 공간을 확보한다 */
  .secret{flex:1 1 100%;flex-wrap:wrap;padding-top:4px;border-top:1px solid var(--border)}
  header.top:not(.secret-open) .secret{display:none}
  .auth-status{max-width:100%;flex:1 1 auto}
  .secret .input{width:auto;flex:1;min-width:0;height:38px}
  .secret .btn{flex-shrink:0;height:38px}
  .layout{flex-direction:column}
  aside.side{width:100%;max-height:38dvh;overflow-y:auto;border-right:none;border-bottom:1px solid var(--border)}
  .acc-item.open{flex:none}
  .acc-item.open .acc-panel{flex:none;overflow:visible}
  /* 상단 컨트롤 영역을 2~3줄 콤팩트 바로 압축하고 세부 옵션·메타·쿼터는 바텀시트로 분리한다 */
  .main-head{padding:7px 10px;gap:6px}
  #contextLine,.model-row{order:0}
  .model-row{gap:6px;flex-wrap:nowrap}
  #modelRefresh{display:none}
  #optionsSheetBtn{display:inline-flex;width:38px;height:38px;padding:0;flex-shrink:0}
  #clearChatBtn{width:38px;height:38px;padding:0;flex-shrink:0}
  .chat{padding:12px 10px;gap:14px}
  .msg.user .bubble{max-width:86%;padding:9px 13px;font-size:14px;line-height:1.55}
  .msg.assistant .bubble{font-size:14px;line-height:1.6}
  .bubble video{max-height:50dvh}
  .bubble audio{width:100%}
  .composer{padding:6px 10px calc(8px + env(safe-area-inset-bottom))}
  .composer-box{border-radius:14px;padding:8px 10px 6px}
  .attach-chips:not(:empty){margin-bottom:6px}
  .chip{padding:4px 6px 4px 10px;font-size:12px}
  .chip-name{max-width:200px}
  .composer-row{gap:4px;margin-top:4px}
  .composer-row .btn.icon{width:34px;height:34px}
  .composer-row .btn.send{width:34px;height:34px}
  #micBtn:disabled:not(.recording){display:none}
  #attachHint{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;flex:1;font-size:11.5px}
  #attachHint .hint-extra{display:none}
  .composer-spacer{display:none}
  #modelSelect{min-width:0 !important}
  /* 좁은 화면에서는 긴 라벨 버튼을 아이콘만으로 보여 공간을 확보한다 (aria-label/title로 의미 유지) */
  .icon-responsive .btn-label,.tab .btn-label{display:none}
  .icon-responsive{padding:0 10px;min-width:36px}
  .tab{padding:4px 9px;min-height:28px}
  #apiSend .btn-label{display:inline}
  #apiSend{padding:0 14px}
  /* 뷰포트 최대 배율을 1로 고정해 포커스 확대를 막고, 입력 글자는 작게 쓴다 */
  .input{font-size:14px;height:38px;padding:0 12px}
  .key-edit .input{font-size:14px;height:38px}
  .composer-input{font-size:14px;height:auto;min-height:36px;max-height:120px;overflow-y:auto;padding:2px 4px}
  .api-body{font-size:13px;height:auto;min-height:110px;max-height:210px;padding:10px 12px}
  .key-bar,.api-bar,#modelPickerBtn{height:38px;font-size:13.5px;font-weight:600;padding:0 10px}
  .key-bar{height:34px;font-size:13px;background:var(--panel2);border-color:var(--border)}
  /* 모바일에서는 모델 선택을 검색 가능한 바텀시트로 열고, 보조 설정은 옵션 바텀시트로 분리한다 */
  #modelSelect{display:none}
  #modelPickerBtn{display:inline-flex;flex:1;min-width:0;justify-content:space-between}
  #modelPickerBtn .cur{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
  #modelPickerBtn .pk-mod-suffix{display:none}
  .context-line .ctx-key{display:none !important}
  .meta-row{flex-wrap:nowrap;overflow-x:auto;scrollbar-width:none}
  .meta-row::-webkit-scrollbar{display:none}
  .meta-row>*{flex-shrink:0}
  #effortRow{flex-wrap:nowrap;overflow-x:auto}
  .meta-row .meta-extra{display:none}
  .meta-row .mod{font-size:0;gap:0}
  /* 콤팩트 1줄 요약 바: ZeroGPU 잔여량(잘리지 않게) + 현재 모델 옵션 요약을 한눈에 보여준다 */
  .mobile-summary-bar{display:flex;align-items:center;gap:6px;min-width:0}
  .mobile-summary-bar[hidden]{display:none}
  .sum-gpu-group{display:inline-flex;align-items:center;gap:4px;flex-shrink:0}
  .sum-gpu{display:inline-flex;align-items:center;gap:5px;height:28px;padding:0 8px;border-radius:999px;border:1px solid var(--border2);background:var(--panel2);color:var(--muted);font-size:11.5px;font-weight:650;font-variant-numeric:tabular-nums;white-space:nowrap}
  .sum-gpu.ok{border-color:rgba(62,207,142,.4);color:var(--green);background:rgba(47,191,113,.1)}
  .sum-gpu.warn{border-color:rgba(245,196,81,.45);color:#f5c451;background:rgba(245,196,81,.12)}
  .sum-gpu.bad{border-color:rgba(242,85,90,.45);color:#ff8f94;background:rgba(242,85,90,.1)}
  .sum-refresh{width:28px;height:28px;padding:0;border-radius:999px;flex-shrink:0}
  .sum-opts{flex:0 1 auto;max-width:100%;min-width:0;display:inline-flex;align-items:center;justify-content:space-between;gap:6px;height:28px;padding:0 10px;border-radius:999px;border:1px solid var(--border2);background:var(--panel2);color:var(--muted);font-size:11.5px;font-weight:600;cursor:pointer}
  .sum-opts:active{transform:scale(.99)}
  .sum-opts.active{border-color:rgba(110,168,255,.45);color:#9bc2ff;background:rgba(47,111,237,.12)}
  .sum-opts-text{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
  .sum-opts svg{flex-shrink:0;opacity:.75}
  .sum-alert{flex:1;min-width:0;display:inline-flex;align-items:center;justify-content:center;gap:6px;height:28px;padding:0 10px;border-radius:8px;border:1px solid rgba(242,85,90,.45);background:rgba(242,85,90,.12);color:#ff9aa0;font-size:12px;font-weight:600;cursor:pointer}
  /* 옵션·상세 바텀시트: 기본 숨김, 열면 모든 옵션을 잘림 없이 세로·2열 그리드로 편하게 조작한다 */
  .head-details{display:none}
  .head-details.sheet-open{display:flex;flex-direction:column;position:fixed;left:0;right:0;bottom:0;width:100%;max-height:82dvh;z-index:60;background:var(--panel);border-top:1px solid var(--border2);border-radius:18px 18px 0 0;overflow:hidden}
  .options-scrim.show{display:block;position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:59}
  .sheet-bar{display:flex;flex-direction:column;flex-shrink:0;background:var(--panel);border-bottom:1px solid var(--border);position:sticky;top:0;z-index:3}
  .sheet-bar-row{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:4px 14px 10px}
  .sheet-title{font-size:15px;font-weight:700;color:var(--text)}
  .head-details.sheet-open .head-details-body{display:flex;flex-direction:column;gap:14px;overflow-y:auto;padding:14px 16px calc(18px + env(safe-area-inset-bottom))}
  .head-details.sheet-open #videoRow,.head-details.sheet-open #musicRow,.head-details.sheet-open #voiceRow,.head-details.sheet-open #effortRow{order:1;flex-wrap:wrap;overflow:visible;gap:10px;align-items:stretch;padding-bottom:14px;border-bottom:1px solid var(--border)}
  .head-details.sheet-open #hfQuotaRow{order:2;flex-wrap:wrap;overflow:visible;gap:8px;padding:12px;border-radius:12px;background:var(--panel2);border:1px solid var(--border)}
  .head-details.sheet-open #hfQuotaRow .hf-bar{flex:1 1 100%;width:100%;height:7px}
  .head-details.sheet-open #hfQuotaRefreshBtn{margin-left:auto}
  .head-details.sheet-open #contextLine{order:3;gap:8px;padding-bottom:12px;border-bottom:1px solid var(--border)}
  .head-details.sheet-open #contextLine .icon-responsive .btn-label{display:inline}
  .head-details.sheet-open #modelMeta{order:4;flex-wrap:wrap;overflow:visible;gap:6px;padding-bottom:12px;border-bottom:1px solid var(--border)}
  .head-details.sheet-open .options-sheet-actions{order:5;display:flex;gap:8px}
  .head-details.sheet-open .options-sheet-actions .btn{flex:1;height:42px}
  .head-details.sheet-open .meta-row>*{flex-shrink:1}
  .head-details.sheet-open .meta-row .meta-extra{display:inline-flex}
  .head-details.sheet-open .meta-row .mod{font-size:12.5px;gap:4px}
  .head-details.sheet-open .opt-field{display:flex;flex-direction:column;gap:5px;flex:1 1 calc(50% - 5px);min-width:0}
  .head-details.sheet-open .opt-field.opt-full,.head-details.sheet-open .opt-field.opt-wide{flex:1 1 100%}
  .head-details.sheet-open .opt-field .lbl{font-size:12px;font-weight:650;color:var(--muted)}
  .head-details.sheet-open .opt-field .input{width:100%;max-width:none !important;min-width:0 !important;height:42px;font-size:14px}
  .head-details.sheet-open .opt-toggle{flex:1 1 100%;min-height:44px;padding:10px 12px;border-radius:10px;border:1px solid var(--border);background:var(--panel2);color:var(--text);font-size:14px;font-weight:500;gap:10px}
  .head-details.sheet-open .opt-toggle input[type="checkbox"]{width:18px;height:18px;accent-color:var(--blue);margin:0;flex-shrink:0}
  .head-details.sheet-open .opt-toggle:has(input:checked){border-color:rgba(47,111,237,.55);background:rgba(47,111,237,.1)}
  .head-details.sheet-open #effortRow{flex-direction:column;gap:6px}
  .head-details.sheet-open #effortRow .seg{display:flex;flex-wrap:wrap;width:100%}
  .head-details.sheet-open #effortRow .seg button{flex:1 1 auto;min-height:38px}
  /* 모바일에서는 키 목록을 접힌 바 하나로 두고 누르면 바텀시트로 연다 */
  .key-bar{display:inline-flex;width:100%;justify-content:space-between;gap:8px}
  .key-bar .key-bar-left{display:inline-flex;align-items:center;gap:7px;min-width:0;flex:1}
  .key-bar .cur{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
  aside.side{display:none}
  aside.side.sheet-open{display:flex;position:fixed;left:0;right:0;bottom:0;width:100%;max-height:78dvh;z-index:60;border-right:none;border-top:1px solid var(--border2);border-radius:18px 18px 0 0;padding-bottom:calc(12px + env(safe-area-inset-bottom))}
  aside.side.sheet-open .acc-head{min-height:44px;padding:6px 10px 6px 14px}
  aside.side.sheet-open .key-row{min-height:44px;padding:6px 10px}
  aside.side.sheet-open .key-action{width:34px;height:34px}
  aside.side.sheet-open .add-form .icon-responsive .btn-label{display:inline}
  aside.side.sheet-open .add-form .btn{height:40px}
  aside.side.sheet-open .acc-item:last-child{margin-bottom:calc(12px + env(safe-area-inset-bottom))}
  .key-scrim.show{display:block;position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:59}
  /* 요청 로그 탭: 검색+필터 토글+새로고침 1줄로 압축하고 상세 필터는 접어둔다 */
  .filters{padding:8px 10px;gap:8px}
  .filters-main{display:flex;align-items:center;gap:6px;width:100%}
  .filters-main .input[type="search"]{width:auto;flex:1;min-width:0}
  #logFilterToggle{position:relative;height:38px;padding:0 10px;flex-shrink:0}
  #logFilterToggle.active{border-color:rgba(110,168,255,.5);color:#9bc2ff;background:rgba(47,111,237,.14)}
  .filter-count{display:inline-flex;align-items:center;justify-content:center;min-width:17px;height:17px;padding:0 5px;border-radius:999px;background:var(--blue);color:#fff;font-size:11px;font-weight:700}
  .filter-count[hidden]{display:none}
  .filters-extra{display:none;width:100%;flex-wrap:wrap;gap:8px;padding-top:8px;border-top:1px solid var(--border)}
  .filters.filters-open .filters-extra{display:flex}
  .filters-extra select.input{flex:1 1 calc(50% - 4px);min-width:0;width:auto}
  .filters-extra .check{font-size:13px;min-height:32px}
  #logSourceHint{flex:1 1 100%;font-size:11.5px !important}
  .log-scroll{-webkit-overflow-scrolling:touch}
  .tbl th,.tbl td{padding:8px 10px;font-size:12.5px}
  /* API 테스트 탭도 엔드포인트 목록을 바텀시트로 열고 파라미터는 위아래로 쌓는다 */
  .api-bar{display:inline-flex;width:100%;justify-content:space-between}
  .api-bar .cur{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
  .api-list{display:none}
  .api-list.sheet-open{display:block;position:fixed;left:0;right:0;bottom:0;width:100%;max-height:78dvh;z-index:60;border-right:none;border-top:1px solid var(--border2);border-radius:18px 18px 0 0;padding:0;overflow-y:auto}
  .api-list.sheet-open .api-list-items{display:block;padding:6px 10px calc(14px + env(safe-area-inset-bottom))}
  .api-list.sheet-open .api-ep{min-height:44px;padding:9px 10px}
  .api-scrim.show{display:block;position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:59}
  .api-main{padding:10px 12px calc(16px + env(safe-area-inset-bottom));gap:10px}
  .api-param{flex-direction:column;align-items:stretch;gap:5px}
  .api-param label{width:auto}
  .api-route{word-break:break-all}
  .api-resp{white-space:pre;min-height:140px}
}
</style>
</head>
<body>
<div class="app">
  <header class="top" id="topHeader">
    <h1>AI 게이트웨이 관리</h1>
    <div class="tabs" role="tablist">
      <button id="tabTest" class="tab" role="tab" aria-selected="true" type="button" aria-label="키·모델 테스트" title="키·모델 테스트"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/></svg><span class="btn-label">키·모델 테스트</span></button>
      <button id="tabLogs" class="tab" role="tab" aria-selected="false" type="button" aria-label="요청 로그" title="요청 로그"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 6h13"/><path d="M8 12h13"/><path d="M8 18h13"/><path d="M3 6h.01"/><path d="M3 12h.01"/><path d="M3 18h.01"/></svg><span class="btn-label">요청 로그</span></button>
      <button id="tabApi" class="tab" role="tab" aria-selected="false" type="button" aria-label="API 테스트" title="API 테스트"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m4 17 6-6-6-6"/><path d="M12 19h8"/></svg><span class="btn-label">API 테스트</span></button>
    </div>
    <button id="secretToggleBtn" class="btn secondary icon mobile-only" type="button" aria-expanded="false" aria-label="게이트웨이 시크릿" title="게이트웨이 시크릿"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg><span class="secret-dot" id="secretDot"></span></button>
    <div class="spacer"></div>
    <div class="secret">
      <button id="authLoginBtn" class="btn secondary icon-responsive" type="button" aria-label="Auth로 로그인" title="Auth로 로그인"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg><span class="btn-label">Auth로 로그인</span></button>
      <span id="authStatus" class="auth-status" hidden></span>
      <button id="authLogoutBtn" class="btn secondary" type="button" aria-label="Auth 로그아웃" title="Auth 로그아웃" hidden>로그아웃</button>
      <input id="secretInput" class="input" type="password" placeholder="게이트웨이 시크릿" />
      <button id="secretSave" class="btn secondary icon-responsive" type="button" aria-label="저장하기" title="저장하기"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15.2 3a2 2 0 0 1 1.4.6l3.8 3.8a2 2 0 0 1 .6 1.4V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path d="M17 21v-7a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v7"/><path d="M7 3v4a1 1 0 0 0 1 1h7"/></svg><span class="btn-label">저장하기</span></button>
    </div>
  </header>

  <section id="paneTest" class="layout">
    <aside class="side" id="providerList"></aside>
    <main class="main">
      <div class="main-head">
        <button id="keyPickerBtn" class="btn secondary key-bar" type="button" aria-label="키 선택하기"><span class="key-bar-left"><span class="dot" id="keyPickerDot"></span><span class="cur" id="keyPickerLabel">키를 선택해 주세요</span></span><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="flex-shrink:0"><path d="m6 9 6 6 6-6"/></svg></button>
        <div class="model-row">
          <select id="modelSelect" class="input" style="flex:1;min-width:220px"></select>
          <button id="modelPickerBtn" class="btn secondary" type="button" aria-label="모델 선택하기"><span class="cur" id="modelPickerLabel">모델 선택</span><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="flex-shrink:0"><path d="m6 9 6 6 6-6"/></svg></button>
          <button id="optionsSheetBtn" class="btn secondary" type="button" aria-label="옵션 및 상세 열기" title="옵션 및 상세"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="21" x2="14" y1="4" y2="4"/><line x1="10" x2="3" y1="4" y2="4"/><line x1="21" x2="12" y1="12" y2="12"/><line x1="8" x2="3" y1="12" y2="12"/><line x1="21" x2="16" y1="20" y2="20"/><line x1="12" x2="3" y1="20" y2="20"/><line x1="14" x2="14" y1="2" y2="6"/><line x1="8" x2="8" y1="10" y2="14"/><line x1="16" x2="16" y1="18" y2="22"/></svg></button>
          <button id="modelRefresh" class="btn secondary icon-responsive" type="button" aria-label="모델 목록 새로고침" title="모델 목록 새로고침"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/></svg><span class="btn-label">모델 목록 새로고침</span></button>
          <button id="clearChatBtn" class="btn secondary icon-responsive" type="button" disabled aria-label="대화 초기화하기" title="대화 초기화하기"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg><span class="btn-label">대화 초기화하기</span></button>
        </div>
        <div class="mobile-summary-bar" id="mobileSummaryBar" hidden></div>
        <div class="head-details" id="headDetails">
          <div class="sheet-bar mobile-only">
            <div class="sheet-handle" aria-hidden="true"></div>
            <div class="sheet-bar-row">
              <strong class="sheet-title">옵션 및 상세</strong>
              <button id="optionsSheetClose" class="btn secondary small" type="button">닫기</button>
            </div>
          </div>
          <div class="head-details-body">
            <div class="context-line" id="contextLine"><span style="color:var(--muted)">키 목록에서 키를 선택해 주세요</span></div>
            <div class="meta-row" id="modelMeta"></div>
            <div class="meta-row" id="effortRow" style="display:none">
              <span class="lbl">노력도</span>
              <div class="seg" id="effortSeg"></div>
            </div>
            <div class="meta-row" id="voiceRow" style="display:none">
              <div class="opt-field opt-full">
                <span class="lbl">음성</span>
                <select id="voiceSelect" class="input" style="flex:1;max-width:320px;min-width:160px" aria-label="음성 선택"></select>
                <input id="voiceInput" class="input" style="display:none;flex:1;max-width:320px;min-width:160px" placeholder="음성 ID를 입력해 주세요" aria-label="음성 ID 입력" />
              </div>
              <div class="opt-field opt-full" id="langField" style="display:none">
                <span class="lbl" id="langLbl" style="display:none">언어</span>
                <select id="langSelect" class="input" style="display:none;flex:1;max-width:200px;min-width:140px" aria-label="언어 선택"></select>
              </div>
            </div>
            <div class="meta-row" id="hfQuotaRow" style="display:none"></div>
            <div class="meta-row" id="musicRow" style="display:none">
              <div class="opt-field opt-full">
                <span class="lbl">목표 길이</span>
                <select id="musicSeconds" class="input" style="max-width:150px;min-width:110px" aria-label="음악 길이 선택" title="최대 길이 힌트예요. 가사가 없는 연주곡은 모델이 자연스럽게 끝나는 지점에서 마무리될 수 있어요.">
                  <option value="30">30초</option>
                  <option value="60" selected>60초</option>
                  <option value="90">90초</option>
                  <option value="120">120초</option>
                  <option value="180">180초</option>
                  <option value="240">240초</option>
                </select>
              </div>
              <div class="opt-field opt-wide">
                <span class="lbl mobile-only">가사</span>
                <input id="musicLyrics" class="input" style="flex:1;max-width:420px;min-width:180px" placeholder="가사 (비워두면 연주곡 · 가사를 넣으면 목표 길이에 더 가까워져요)" aria-label="가사 입력" />
              </div>
            </div>
            <div class="meta-row" id="videoRow" style="display:none">
              <div class="opt-field">
                <span class="lbl">길이</span>
                <select id="videoSeconds" class="input" style="max-width:136px;min-width:104px" aria-label="영상 길이 선택">
                  <option value="2">2초 (초저차감)</option>
                  <option value="3" selected>3초 (기본)</option>
                  <option value="5">5초</option>
                  <option value="7">7초</option>
                  <option value="10">10초</option>
                </select>
              </div>
              <div class="opt-field">
                <span class="lbl">비율</span>
                <select id="videoAspect" class="input" style="max-width:124px;min-width:96px" aria-label="화면 비율 선택">
                  <option value="16:9" selected>16:9 가로</option>
                  <option value="9:16">9:16 세로</option>
                  <option value="1:1">1:1 정사각</option>
                </select>
              </div>
              <div class="opt-field opt-full">
                <span class="lbl">화질</span>
                <select id="videoQuality" class="input" style="max-width:180px;min-width:136px" aria-label="영상 화질 선택" title="표준(768×512)이 ZeroGPU 차감이 적고 빨라요.">
                  <option value="standard" selected>표준 · 저차감</option>
                  <option value="high">고화질 (2× 해상도)</option>
                </select>
              </div>
              <label class="check opt-toggle" title="첨부한 이미지 1장을 첫 프레임과 마지막 프레임에 똑같이 고정해 카메라 흔들림 없는 무한 반복 루프 영상을 만들어요 (1× 저차감)"><input id="videoLoop" type="checkbox" /><span>무한 루프 (첫=끝 고정)</span></label>
              <label class="check opt-toggle" title="켜면 Space가 프롬프트를 길게 보강하지만 GPU 시간이 조금 더 쓰여요"><input id="videoEnhance" type="checkbox" /><span>프롬프트 보강</span></label>
            </div>
            <div class="options-sheet-actions mobile-only">
              <button id="optionsModelRefresh" class="btn secondary" type="button"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/></svg><span>모델 목록 새로고침</span></button>
            </div>
          </div>
        </div>
      </div>
      <div class="chat" id="chatArea">
        <div class="chat-empty" id="chatEmpty">
          <div class="big"><svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/></svg></div>
          <div>모델을 고르고 메시지를 보내면<br/>선택한 키로 바로 테스트해요</div>
        </div>
      </div>
      <div class="composer">
        <div class="composer-box">
          <div class="attach-chips" id="attachChips"></div>
          <textarea id="chatInput" class="input composer-input" rows="2" placeholder="메시지를 입력해 주세요"></textarea>
          <div id="recBar" class="rec-bar" hidden><span class="rec-dot"></span><span>녹음 중</span><span id="recTime">0:00</span><span class="rec-guide">마이크 버튼을 다시 누르면 멈춰요</span></div>
          <div class="composer-row">
            <button id="attachBtn" class="btn oghost icon" type="button" title="첨부하기" aria-label="첨부하기">
              <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg>
            </button>
            <button id="micBtn" class="btn oghost icon" type="button" title="음성 녹음하기" aria-label="음성 녹음하기">
              <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><path d="M12 19v3"/></svg>
            </button>
            <input id="fileInput" type="file" multiple style="display:none" />
            <span class="hint" id="attachHint"></span>
            <span class="composer-spacer" style="flex:1"></span>
            <button id="sendBtn" class="btn blue send" type="button" aria-label="보내기">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5"/><path d="m5 12 7-7 7 7"/></svg>
            </button>
          </div>
        </div>
      </div>
    </main>
  </section>

  <section id="paneLogs" style="display:none">
    <div class="filters" id="logFilters">
      <div class="filters-main">
        <input id="logQuery" class="input" type="search" placeholder="모델·키 별칭·해시로 검색해요" />
        <button id="logFilterToggle" class="btn secondary mobile-only" type="button" aria-expanded="false" aria-label="필터 열기" title="필터"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"/></svg><span class="filter-count" id="logFilterCount" hidden></span></button>
        <button id="logRefresh" class="btn secondary icon-responsive" type="button" aria-label="새로고침" title="새로고침"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/></svg><span class="btn-label">새로고침</span></button>
      </div>
      <div class="filters-extra" id="logFiltersExtra">
        <select id="logProvider" class="input">
          <option value="all">제공자 전체</option>
          <option value="gateway-auth">인증 실패(401)</option>
          <option value="openrouter">OpenRouter</option>
          <option value="kilo">Kilo</option>
          <option value="gemini">Gemini</option>
          <option value="orcarouter">OrcaRouter</option>
          <option value="vaaya">Vaaya</option>
          <option value="sandbase">SandBase</option>
          <option value="tokenharbor">TokenHarbor</option>
          <option value="moonmath">MoonMath</option>
          <option value="xkiro">xKiro</option>
          <option value="huggingface">Hugging Face</option>
        </select>
        <select id="logStatus" class="input">
          <option value="all">결과 전체</option>
          <option value="success">성공했어요</option>
          <option value="failure">실패했어요</option>
        </select>
        <label class="check"><input id="logAuto" type="checkbox" /> 10초마다 자동 새로고침</label>
        <label class="check"><input id="logIncludeAuth" type="checkbox" /> 인증 실패(401) 포함</label>
        <span id="logSourceHint" style="color:var(--faint);font-size:12.5px"></span>
      </div>
    </div>
    <div class="log-scroll">
      <table class="tbl">
        <thead><tr><th>시각</th><th>제공자</th><th>모델</th><th>키</th><th>결과</th><th>HTTP</th><th>사유</th><th>지연</th></tr></thead>
        <tbody id="logRows"></tbody>
      </table>
      <div id="logEmpty" class="empty" style="padding:28px">아직 기록된 로그가 없어요. 요청을 보내면 여기에 나타나요.</div>
    </div>
  </section>
  <section id="paneApi" style="display:none">
    <div class="api-layout">
      <aside class="api-list" id="apiEndpointList"></aside>
      <main class="api-main">
        <button id="apiPickerBtn" class="btn secondary api-bar" type="button" aria-label="엔드포인트 선택하기"><span class="cur" id="apiPickerLabel">엔드포인트 선택</span><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="flex-shrink:0"><path d="m6 9 6 6 6-6"/></svg></button>
        <div class="api-head">
          <div style="flex:1;min-width:0">
            <div class="api-title" id="apiTitle"></div>
            <div class="hint" id="apiDesc" style="margin-top:4px"></div>
          </div>
          <span class="badge" id="apiAuthBadge"></span>
        </div>
        <div class="api-params" id="apiParams"></div>
        <div id="apiVoiceWrap" style="display:none">
          <div class="api-param">
            <label for="apiVoiceSelect">음성 <span class="kind">voice</span></label>
            <select id="apiVoiceSelect" class="input" aria-label="음성 선택"></select>
            <input id="apiVoiceInput" class="input" type="text" style="display:none" placeholder="음성 ID를 입력해 주세요. 비워두면 모델 기본 음성이에요" aria-label="음성 ID 입력" />
          </div>
          <div class="api-param" id="apiLangRow" style="display:none;margin-top:8px">
            <label for="apiLangSelect">언어 <span class="kind">language</span></label>
            <select id="apiLangSelect" class="input" aria-label="언어 선택"></select>
          </div>
          <div class="hint" id="apiVoiceHint" style="margin-top:4px"></div>
        </div>
        <div id="apiAudioWrap" style="display:none;margin-bottom:8px"></div>
        <div id="apiBodyWrap">
          <div class="api-subhead">
            <span>요청 본문 (JSON)</span>
            <span class="hint" id="apiBodyState"></span>
            <span style="flex:1"></span>
            <button id="apiBodyReset" class="btn oghost icon-responsive" type="button" aria-label="템플릿으로 초기화" title="템플릿으로 초기화"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg><span class="btn-label">템플릿으로 초기화</span></button>
          </div>
          <textarea id="apiBody" class="input api-body" rows="10" spellcheck="false"></textarea>
        </div>
        <div class="api-actions">
          <button id="apiSend" class="btn blue icon-responsive" type="button" aria-label="보내기" title="보내기"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/></svg><span class="btn-label">보내기</span></button>
          <button id="apiCurl" class="btn secondary icon-responsive" type="button" aria-label="cURL 복사" title="cURL 복사"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg><span class="btn-label">cURL 복사</span></button>
          <span class="hint" id="apiSendHint"></span>
        </div>
        <div class="api-subhead">
          <span>응답</span>
          <span class="api-resp-meta" id="apiRespMeta"></span>
          <span style="flex:1"></span>
          <button id="apiRespViewToggle" class="btn oghost" type="button" style="display:none" aria-pressed="false" aria-label="응답을 표로 보기" title="응답을 표로 보기">표로 보기</button>
          <button id="apiRespCopy" class="btn oghost icon-responsive" type="button" style="display:none" aria-label="응답 복사" title="응답 복사"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg><span class="btn-label">응답 복사</span></button>
        </div>
        <pre id="apiResponse" class="api-resp">응답이 여기에 표시돼요.</pre>
        <div id="apiRespTableWrap" class="api-resp-table" style="display:none"></div>
      </main>
    </div>
  </section>
</div>
<div class="api-scrim" id="apiSheetScrim"></div>
<div class="key-scrim" id="keySheetScrim"></div>
<div class="options-scrim" id="optionsSheetScrim"></div>
<div class="model-sheet" id="modelSheet">
  <div class="scrim" id="modelSheetScrim"></div>
  <div class="sheet" role="dialog" aria-modal="true" aria-label="모델 선택">
    <div class="sheet-handle" aria-hidden="true"></div>
    <div class="sheet-head">
      <input id="modelSearch" class="input" type="search" placeholder="모델 검색" aria-label="모델 검색" />
      <button id="modelSheetRefresh" class="btn secondary icon" type="button" aria-label="모델 목록 새로고침" title="모델 목록 새로고침"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/></svg></button>
      <button id="modelSheetClose" class="btn secondary" type="button">닫기</button>
    </div>
    <div class="model-type-tabs" id="modelTypeTabs" role="tablist" aria-label="모델 유형" hidden></div>
    <div class="model-list" id="modelList"></div>
  </div>
</div>
<div id="toast" class="toast"></div>

<script>
// 서버가 AUTH_SERVICE_URL 환경변수를 안전한 JSON으로 주입한다.
var AUTH_SERVICE_URL = __AUTH_SERVICE_URL_JSON__;
var AUTH_TOKEN_STORAGE_KEY = 'gw_auth_token';
var PROVIDERS = [
  { id: 'openrouter', label: 'OpenRouter' },
  { id: 'kilo', label: 'Kilo' },
  { id: 'gemini', label: 'Gemini' },
  { id: 'orcarouter', label: 'OrcaRouter' },
  { id: 'vaaya', label: 'Vaaya' },
  { id: 'sandbase', label: 'SandBase' },
  { id: 'tokenharbor', label: 'TokenHarbor' },
  { id: 'moonmath', label: 'MoonMath' },
  { id: 'xkiro', label: 'xKiro' },
  { id: 'huggingface', label: 'Hugging Face' }
];
var EFFORT_LABELS = { none: '없음', minimal: '최소', low: '낮음', medium: '중간', high: '높음', xhigh: '아주 높음', extra: '엑스트라', max: '최대' };
// 언어 옵션은 디스커버리가 아직 목록을 발행하지 않아 공통 BCP 47 코드를 쓴다.
var LANGUAGE_OPTIONS = [
  ['en', '영어'], ['ko', '한국어'], ['ja', '일본어'], ['zh', '중국어'], ['es', '스페인어'],
  ['fr', '프랑스어'], ['de', '독일어'], ['it', '이탈리아어'], ['pt', '포르투갈어'], ['ru', '러시아어'],
  ['hi', '힌디어'], ['ar', '아랍어'], ['nl', '네덜란드어'], ['pl', '폴란드어'], ['tr', '터키어'],
  ['id', '인도네시아어'], ['th', '태국어'], ['vi', '베트남어'], ['uk', '우크라이나어'], ['sv', '스웨덴어']
];
function languageOptionsHtml(current, fromCatalog) {
  var codes = [];
  LANGUAGE_OPTIONS.forEach(function (pair) { codes.push(pair[0]); });
  (fromCatalog || []).forEach(function (code) { if (codes.indexOf(code) === -1) codes.push(code); });
  var html = '<option value="">자동 감지</option>';
  codes.forEach(function (code) {
    var label = code;
    for (var i = 0; i < LANGUAGE_OPTIONS.length; i++) {
      if (LANGUAGE_OPTIONS[i][0] === code) { label = LANGUAGE_OPTIONS[i][1] + ' (' + code + ')'; break; }
    }
    html += '<option value="' + esc(code) + '"' + (code === current ? ' selected' : '') + '>' + esc(label) + '</option>';
  });
  if (current && codes.indexOf(current) === -1) {
    html += '<option value="' + esc(current) + '" selected>' + esc(current) + ' (직접 입력됨)</option>';
  }
  return html;
}
var SEND_ICON = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5"/><path d="m5 12 7-7 7 7"/></svg>';
var COPY_ICON = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';
var CHECK_ICON = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';
var PENCIL_ICON = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/><path d="m15 5 4 4"/></svg>';
var X_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';
var TRASH_ICON = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>';
var PLUS_ICON = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/><path d="M12 5v14"/></svg>';
var REFRESH_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/></svg>';
var CHEV_DOWN_ICON = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
var API_SEND_HTML = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/></svg><span class="btn-label">보내기</span>';
var state = {
  secret: sessionStorage.getItem('gw_secret') || '',
  authToken: sessionStorage.getItem('gw_auth_token') || '',
  keys: [],
  models: [],
  modelTypeFilter: 'all',
  matrix: {},
  hfQuotaSummary: null,
  hfQuotas: {},
  hfQuotaLoading: false,
  hfQuotaError: null,
  selectedKey: null,
  modelId: null,
  effort: null,
  voice: '',
  language: '',
  speechFormat: undefined,
  musicSeconds: 60,
  musicLyrics: '',
  videoSeconds: 3,
  videoAspectRatio: '16:9',
  videoQuality: 'standard',
  videoLoop: false,
  videoEnhancePrompt: false,
  voiceCatalogModel: null,
  voiceSeq: 0,
  apiVoiceModel: null,
  apiVoiceSeq: 0,
  apiAudioUrl: null,
  chatObjectUrls: [],
  attachments: [],
  messages: [],
  sending: false,
  apiEpId: 'chat',
  apiSending: false,
  apiRequestSeq: 0,
  logTimer: null,
  openProviders: {},
  editingKeyId: null,
  addingProvider: null,
  keysLoadFailed: false
};

function el(id) { return document.getElementById(id); }
function esc(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function toast(msg, isErr) {
  var t = el('toast');
  t.textContent = msg;
  t.className = 'toast show' + (isErr ? ' err' : '');
  clearTimeout(t._hide);
  t._hide = setTimeout(function () { t.className = 'toast'; }, 3200);
}
function setSecretBarOpen(open, shouldFocus) {
  var header = el('topHeader');
  var btn = el('secretToggleBtn');
  if (!header) return;
  if (open) header.classList.add('secret-open');
  else header.classList.remove('secret-open');
  if (btn) btn.setAttribute('aria-expanded', open ? 'true' : 'false');
  var input = el('secretInput');
  if (open && shouldFocus && input) input.focus();
  if (!open && input && document.activeElement === input) input.blur();
}
// 인증 헤더에 쓸 토큰: 팝업으로 받은 Auth 토큰이 있으면 우선, 없으면 기존 게이트웨이 시크릿.
function currentBearerToken() {
  return sessionStorage.getItem(AUTH_TOKEN_STORAGE_KEY) || state.secret || '';
}
function hasCredential() {
  return Boolean(currentBearerToken());
}
// Auth 토큰 payload에서 sub(아이디)만 꺼내 표시용으로 쓴다. 서명 검증은 서버가 담당한다.
function authTokenSub(token) {
  try {
    var parts = String(token || '').split('.');
    if (parts.length !== 3) return '';
    var b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4) b64 += '=';
    var bin = atob(b64);
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    var payload = JSON.parse(new TextDecoder().decode(bytes));
    return payload && typeof payload.sub === 'string' ? payload.sub : '';
  } catch (e) {
    return '';
  }
}
function syncAuthUi() {
  var loggedIn = Boolean(state.authToken);
  var status = el('authStatus');
  var loginBtn = el('authLoginBtn');
  var logoutBtn = el('authLogoutBtn');
  if (status) {
    if (loggedIn) {
      var sub = authTokenSub(state.authToken);
      status.textContent = sub ? 'Auth 로그인됨 · ' + sub : 'Auth 로그인됨';
      status.hidden = false;
    } else {
      status.textContent = '';
      status.hidden = true;
    }
  }
  if (loginBtn) loginBtn.hidden = loggedIn;
  if (logoutBtn) logoutBtn.hidden = !loggedIn;
}
var OAUTH_STATE_KEY = 'gw_oauth_state';
function currentOAuthRedirectUri() {
  var u = new URL(window.location.href);
  u.searchParams.delete('code');
  u.searchParams.delete('state');
  u.hash = '';
  return u.toString();
}
function buildAuthRedirectUrl(base) {
  var stateVal = '';
  if (window.crypto && window.crypto.getRandomValues) {
    var bytes = new Uint8Array(16);
    window.crypto.getRandomValues(bytes);
    stateVal = Array.from(bytes, function (b) { return b.toString(16).padStart(2, '0'); }).join('');
  }
  try { sessionStorage.setItem(OAUTH_STATE_KEY, stateVal); } catch (e) {}
  return base + '/login?redirect_uri=' + encodeURIComponent(currentOAuthRedirectUri()) + '&state=' + encodeURIComponent(stateVal);
}
function consumeAuthOAuthCallback() {
  var base = String(AUTH_SERVICE_URL || '').replace(/\\/+$/, '');
  if (!base) return Promise.resolve(false);
  var u;
  try { u = new URL(window.location.href); } catch (e) { return Promise.resolve(false); }
  var code = (u.searchParams.get('code') || '').trim();
  var stateParam = (u.searchParams.get('state') || '').trim();
  if (!code) return Promise.resolve(false);
  var redirectUri = currentOAuthRedirectUri();
  u.searchParams.delete('code');
  u.searchParams.delete('state');
  try { window.history.replaceState(null, '', u.toString()); } catch (e) {}
  var expectedState = null;
  try {
    expectedState = sessionStorage.getItem(OAUTH_STATE_KEY);
    sessionStorage.removeItem(OAUTH_STATE_KEY);
  } catch (e) {}
  if (expectedState && stateParam !== expectedState) {
    toast('로그인 보안 상태값이 일치하지 않아요. 다시 로그인해 주세요.', true);
    return Promise.resolve(false);
  }
  return fetch(base + '/auth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: code, redirectUri: redirectUri })
  })
    .then(function (res) { return res.json().catch(function () { return {}; }).then(function (json) { return { ok: res.ok, json: json }; }); })
    .then(function (result) {
      if (!result.ok || !result.json || typeof result.json.token !== 'string' || result.json.token.indexOf('v1.') !== 0) {
        toast('로그인 코드 확인에 실패했어요. 다시 로그인해 주세요.', true);
        return false;
      }
      state.authToken = result.json.token;
      sessionStorage.setItem(AUTH_TOKEN_STORAGE_KEY, result.json.token);
      syncAuthUi();
      syncSecretToggleState();
      toast('Auth로 로그인했어요');
      return true;
    })
    .catch(function () {
      toast('Auth 서버에 연결하지 못했어요. 잠시 뒤에 다시 시도해 주세요.', true);
      return false;
    });
}
function openAuthLogin() {
  var base = String(AUTH_SERVICE_URL || '').replace(/\\/+$/, '');
  if (!base) { toast('Auth 서비스 주소가 설정되지 않았어요.', true); return; }
  var url = base + '/login?popup=1&origin=' + encodeURIComponent(window.location.origin);
  var popup = window.open(url, 'seedtick-auth', 'width=480,height=680');
  if (!popup) {
    window.location.assign(buildAuthRedirectUrl(base));
  }
}
function logoutAuth() {
  var base = String(AUTH_SERVICE_URL || '').replace(/\\/+$/, '');
  state.authToken = '';
  sessionStorage.removeItem(AUTH_TOKEN_STORAGE_KEY);
  syncAuthUi();
  syncSecretToggleState();
  toast('Auth에서 로그아웃했어요');
  if (base) {
    fetch(base + '/auth/logout', { method: 'POST', credentials: 'include' }).catch(function () {});
  }
  loadKeys().then(function () { syncSecretToggleState(); });
}
function handleAuthMessage(event) {
  if (!AUTH_SERVICE_URL) return;
  var authOrigin = '';
  try { authOrigin = new URL(AUTH_SERVICE_URL).origin; } catch (e) { return; }
  if (event.origin !== authOrigin) return;
  var data = event.data;
  if (!data || data.type !== 'seedtick-auth') return;
  if (typeof data.token !== 'string' || data.token.indexOf('v1.') !== 0) return;
  state.authToken = data.token;
  sessionStorage.setItem(AUTH_TOKEN_STORAGE_KEY, data.token);
  syncAuthUi();
  syncSecretToggleState();
  toast('Auth로 로그인했어요');
  loadKeys().then(function (ok) {
    syncSecretToggleState();
    if (ok) loadModels(false);
  });
}
function syncSecretToggleState() {
  var dot = el('secretDot');
  var btn = el('secretToggleBtn');
  if (!dot || !btn) return;
  if (state.keysLoadFailed) {
    dot.className = 'secret-dot bad';
    btn.title = '시크릿을 다시 확인해 주세요';
    btn.setAttribute('aria-label', '시크릿을 다시 확인해 주세요');
  } else if (hasCredential()) {
    dot.className = 'secret-dot ok';
    btn.title = state.authToken ? 'Auth로 로그인됨' : '게이트웨이 시크릿 설정됨';
    btn.setAttribute('aria-label', btn.title);
  } else {
    dot.className = 'secret-dot warn';
    btn.title = '게이트웨이 시크릿 입력하기';
    btn.setAttribute('aria-label', '게이트웨이 시크릿 입력하기');
  }
}
function api(path, opts) {
  opts = opts || {};
  var headers = {};
  var bearer = currentBearerToken();
  if (bearer) headers['Authorization'] = 'Bearer ' + bearer;
  if (opts.body) headers['Content-Type'] = 'application/json';
  if (opts.headers) for (var k in opts.headers) headers[k] = opts.headers[k];
  return fetch(path, { method: opts.method || 'GET', headers: headers, body: opts.body ? JSON.stringify(opts.body) : undefined })
    .then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (json) {
        if (!res.ok) {
          var msg = (json.error && json.error.message) || ('HTTP ' + res.status);
          if (res.status === 401) {
            msg = hasCredential()
              ? '인증 정보가 맞지 않아요. Auth로 로그인하거나 게이트웨이 시크릿을 확인해 주세요.'
              : '이 작업에는 인증이 필요해요. Auth로 로그인하거나 게이트웨이 시크릿을 확인해 주세요.';
            if (window.innerWidth <= 900 && (hasCredential() || (opts.method && opts.method !== 'GET'))) {
              setSecretBarOpen(true, false);
            }
          }
          var err = new Error(msg);
          err.status = res.status;
          err.payload = json;
          throw err;
        }
        return json;
      });
    });
}
function providerLabel(id) {
  for (var i = 0; i < PROVIDERS.length; i++) if (PROVIDERS[i].id === id) return PROVIDERS[i].label;
  return id;
}
function fmtGpuSeconds(sec) {
  if (sec == null || isNaN(Number(sec))) return '-';
  var n = Math.round(Number(sec) * 10) / 10;
  var text = Math.abs(n - Math.round(n)) < 0.05
    ? Math.round(n).toLocaleString('ko-KR')
    : n.toLocaleString('ko-KR', { maximumFractionDigits: 1 });
  return text + '초';
}
function fmtClockSec(sec) {
  if (sec == null || isNaN(Number(sec))) return '-';
  var total = Math.max(0, Math.round(Number(sec)));
  var m = Math.floor(total / 60);
  var s = total % 60;
  return m + ':' + (s < 10 ? '0' : '') + s;
}
function fmtResetAt(iso) {
  if (!iso) return '';
  var d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  var now = new Date();
  var sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  return (sameDay ? '오늘 ' : (d.getMonth() + 1) + '/' + d.getDate() + ' ') + pad(d.getHours()) + ':' + pad(d.getMinutes());
}
function hfQuotaTone(q) {
  if (!q || !q.ok || q.remainingSeconds == null) return '';
  if (q.remainingSeconds <= 0) return 'bad';
  if (q.baseSeconds && q.remainingSeconds / q.baseSeconds <= 0.3) return 'warn';
  return 'ok';
}
function hfQuotaTooltip(q) {
  if (!q) return 'ZeroGPU 잔여량을 불러오는 중이에요';
  if (!q.ok) return q.error || 'ZeroGPU 잔여량을 확인하지 못했어요';
  var parts = [
    '남은 GPU ' + fmtGpuSeconds(q.remainingSeconds) + ' / ' + fmtGpuSeconds(q.baseSeconds),
    '오늘 ' + fmtGpuSeconds(q.usedSeconds) + ' 사용'
  ];
  if (q.overquotaUsedSeconds > 0) parts.push('크레딧 +' + fmtGpuSeconds(q.overquotaUsedSeconds));
  if (q.resetsAt) {
    var rt = fmtResetAt(q.resetsAt);
    if (rt) parts.push('초기화 ' + rt);
  }
  if (q.selectedNext) parts.push('외부 API(/v1/audio/music) 1순위');
  return parts.join(' · ');
}
function keyStatusDot(key) {
  if (key.provider === 'huggingface') {
    var q = state.hfQuotas[key.hash];
    if (q && q.ok) {
      if (q.locallyBlocked) return 'dot bad';
      if (q.remainingSeconds > 0) return 'dot ok';
      if (q.baseSeconds != null && q.baseSeconds <= 300) return 'dot bad';
    }
  }
  var row = state.matrix[key.provider + ':' + key.hash];
  if (!row) return 'dot';
  return row.availableCount > 0 ? 'dot ok' : 'dot bad';
}
function keyTitle(key) {
  return key.alias || key.masked;
}
// 화면에는 항상 마스킹만 펼친다. 목록 응답에는 키 원문이 아예 실리지 않고,
// 복사 버튼(copyKey)이 눌렸을 때만 단건 공개 API로 그 키 하나만 받아 복사한다.
function maskedKey(key) {
  return key.masked;
}
function copyTextToClipboard(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text);
  return new Promise(function (resolve, reject) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, text.length);
    try {
      if (document.execCommand('copy')) resolve();
      else reject(new Error('copy failed'));
    } catch (e) {
      reject(e);
    }
    document.body.removeChild(ta);
  });
}
function copyKey(key, btn) {
  if (!key || !key.id) {
    toast('복사할 키를 찾지 못했어요. 목록을 새로고침한 뒤 다시 시도해 주세요.', true);
    return;
  }
  if (!hasCredential()) {
    toast('키를 복사하려면 Auth로 로그인하거나 게이트웨이 시크릿을 입력해 주세요.', true);
    if (window.innerWidth <= 900) setSecretBarOpen(true, true);
    return;
  }
  api('/gateway/keys/' + encodeURIComponent(key.id) + '/reveal', { method: 'POST' }).then(function (res) {
    if (!res || !res.apiKey) throw new Error('키를 불러오지 못했어요. 잠시 뒤 다시 시도해 주세요.');
    return copyTextToClipboard(res.apiKey);
  }).then(function () {
    toast('키를 복사했어요');
    if (!btn) return;
    btn.innerHTML = CHECK_ICON;
    btn.classList.add('copied');
    btn.title = '복사했어요';
    btn.setAttribute('aria-label', '키를 복사했어요');
    clearTimeout(btn._copyHide);
    btn._copyHide = setTimeout(function () {
      btn.innerHTML = COPY_ICON;
      btn.classList.remove('copied');
      btn.title = '키 복사하기';
      btn.setAttribute('aria-label', '키 복사하기');
    }, 1600);
  }).catch(function (e) {
    // api() 가 401·503 등을 사람이 읽을 수 있는 메시지로 던지므로 그대로 보여준다.
    toast((e && e.message) || '키 복사에 실패했어요. 복사 버튼을 다시 눌러 주세요.', true);
  });
}
function focusEditInput(id) {
  var host = el('providerList');
  var input = host.querySelector('[data-edit-alias="' + id + '"]');
  if (input) { input.focus(); input.select(); input.scrollIntoView({ block: 'nearest' }); }
}
function openKeyEdit(key) {
  if (!key || !key.id) return;
  closeOptionsSheet();
  state.openProviders = {};
  state.openProviders[key.provider] = true;
  state.editingKeyId = key.id;
  state.addingProvider = null;
  renderProviders();
  openKeySheet();
  focusEditInput(key.id);
}

function renderProviders() {
  var host = el('providerList');
  var html =
    '<div class="sheet-bar mobile-only">' +
    '<div class="sheet-handle" aria-hidden="true"></div>' +
    '<div class="sheet-bar-row"><strong class="sheet-title">키 선택</strong><button type="button" class="btn secondary small" data-close-key-sheet="1">닫기</button></div>' +
    '</div>';
  PROVIDERS.forEach(function (p) {
    var keys = state.keys.filter(function (k) { return k.provider === p.id; });
    var open = !!state.openProviders[p.id];
    var adding = state.addingProvider === p.id;
    html += '<div class="acc-item' + (open ? ' open' : '') + '">';
    html += '<div class="acc-head">';
    html += '<button type="button" class="acc-toggle" data-provider="' + p.id + '" aria-expanded="' + (open ? 'true' : 'false') + '"><span>' + p.label + '</span>';
    html += '<span class="badge secondary">' + keys.length + '개</span></button>';
    html += '<button type="button" class="btn oghost acc-add-btn' + (adding ? ' on' : '') + '" data-add-toggle="' + p.id + '" aria-expanded="' + (adding ? 'true' : 'false') + '" aria-label="' + esc(p.label) + ' 키 추가하기" title="키 추가하기">' + PLUS_ICON + '</button>';
    html += '<svg class="chev" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m6 9 6 6 6-6"/></svg>';
    html += '</div>';
    html += '<div class="acc-panel">';
    // 키 추가 폼은 목록 아래가 아니라 헤더 바로 아래, 목록 위쪽에 둔다 (+ 버튼으로 열고 닫아요).
    html += '<div class="add-form' + (adding ? ' show' : '') + '">';
    html += '<input class="input" id="alias-' + p.id + '" placeholder="키 별칭 (선택, 예: 메인 키)" />';
    html += '<input class="input" id="newkey-' + p.id + '" type="password" placeholder="' + p.label + ' API 키를 붙여넣어 주세요" />';
    html += '<button type="button" class="btn secondary icon-responsive" data-add-key="' + p.id + '" aria-label="키 추가하기" title="키 추가하기">' + PLUS_ICON + '<span class="btn-label">키 추가하기</span></button>';
    html += '</div>';
    if (keys.length === 0) {
      html += '<div class="empty">아직 등록한 키가 없어요.<br/>+ 버튼을 눌러 키를 추가해 주세요.</div>';
    } else if (p.id === 'huggingface') {
      var hfSum = state.hfQuotaSummary;
      var sumLabel = state.hfQuotaLoading && !hfSum
        ? 'ZeroGPU 잔여량을 불러오는 중이에요…'
        : hfSum && hfSum.queriedOkCount > 0
          ? '남은 GPU <strong>' + esc(fmtGpuSeconds(hfSum.totalRemainingSeconds)) + '</strong> / ' + esc(fmtGpuSeconds(hfSum.totalBaseSeconds))
          : state.hfQuotaError
            ? 'ZeroGPU 잔여량을 불러오지 못했어요'
            : 'ZeroGPU 잔여량을 확인해 주세요';
      html += '<div class="hf-quota-summary">';
      html += '<span>' + sumLabel + '</span>';
      html += '<button type="button" class="btn oghost key-action" data-hf-quota-refresh="1" title="ZeroGPU 잔여량 새로고침" aria-label="ZeroGPU 잔여량 새로고침"' + (state.hfQuotaLoading ? ' disabled' : '') + '>' + (state.hfQuotaLoading ? '<span class="spin" style="width:12px;height:12px"></span>' : REFRESH_ICON) + '</button>';
      html += '</div>';
    }
    keys.forEach(function (key) {
      var sel = state.selectedKey && state.selectedKey.provider === key.provider && state.selectedKey.hash === key.hash && state.selectedKey.masked === key.masked;
      html += '<div class="key-row-wrap">';
      html += '<button type="button" class="key-row' + (sel ? ' sel' : '') + '" data-key-provider="' + key.provider + '" data-key-hash="' + esc(key.hash) + '" data-key-masked="' + esc(key.masked) + '">';
      html += '<span class="' + keyStatusDot(key) + '"></span>';
      // 목록은 별칭만 보여준다. 별칭이 없으면 마스킹(앞 4자…뒤 4자)으로만 식별하고,
      // 잘린 긴 별칭은 title로 확인할 수 있게 한다.
      html += '<span class="key-alias" title="' + esc(key.alias || maskedKey(key)) + '">' + esc(key.alias || maskedKey(key)) + '</span>';
      if (key.provider === 'huggingface') {
        var hfq = state.hfQuotas[key.hash];
        var pillText = hfq && hfq.ok
          ? fmtGpuSeconds(hfq.remainingSeconds)
          : state.hfQuotaLoading
            ? '조회 중'
            : hfq && !hfq.ok
              ? '확인 불가'
              : '-';
        var pillCls = hfq && hfq.ok ? hfQuotaTone(hfq) : '';
        html += '<span class="hf-key-pill' + (pillCls ? ' ' + pillCls : '') + '" title="' + esc(hfQuotaTooltip(hfq)) + '">' + esc(pillText) + '</span>';
      }
      html += '</button>';
      html += '<button type="button" class="btn oghost key-action" data-copy-key-provider="' + esc(key.provider) + '" data-copy-key-hash="' + esc(key.hash) + '" data-copy-key-masked="' + esc(key.masked) + '" title="키 복사하기" aria-label="키 복사하기">' + COPY_ICON + '</button>';
      if (key.id) {
        html += '<button type="button" class="btn oghost key-action" data-edit-key="' + key.id + '" title="키·별칭 수정하기" aria-label="키·별칭 수정하기">' + PENCIL_ICON + '</button>';
        html += '<button type="button" class="btn oghost key-action" data-del-key="' + key.id + '" title="키 삭제하기" aria-label="키 삭제하기">' + TRASH_ICON + '</button>';
      }
      html += '</div>';
      if (key.id && state.editingKeyId === key.id) {
        html += '<div class="key-edit">';
        html += '<input class="input" data-edit-alias="' + key.id + '" value="' + esc(key.alias || '') + '" placeholder="별칭을 입력해 주세요" aria-label="키 별칭" />';
        html += '<input class="input" type="password" data-edit-apikey="' + key.id + '" placeholder="새 API 키 (바꿀 때만 입력해 주세요)" aria-label="새 API 키" autocomplete="off" />';
        html += '<div class="key-edit-actions"><button type="button" class="btn blue small" data-edit-save="' + key.id + '">' + CHECK_ICON + '<span>저장하기</span></button><button type="button" class="btn secondary small" data-edit-cancel="' + key.id + '">' + X_ICON + '<span>취소하기</span></button></div>';
        html += '<div class="hint">새 키를 입력하지 않으면 기존 키를 그대로 써요.</div>';
        html += '</div>';
      }
    });
    html += '</div>';
    html += '</div>';
  });
  host.innerHTML = html;
  var closeKeyBtn = host.querySelector('[data-close-key-sheet]');
  if (closeKeyBtn) closeKeyBtn.addEventListener('click', closeKeySheet);
  host.querySelectorAll('.acc-toggle').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var id = btn.getAttribute('data-provider');
      var wasOpen = !!state.openProviders[id];
      // IDE 탐색기처럼 한 섹션만 펼친다. 펼친 섹션을 다시 누르면 모두 접힌다.
      state.openProviders = {};
      state.addingProvider = null;
      if (!wasOpen) state.openProviders[id] = true;
      renderProviders();
    });
  });
  host.querySelectorAll('[data-add-toggle]').forEach(function (btn) {
    btn.addEventListener('click', function (ev) {
      ev.stopPropagation();
      var id = btn.getAttribute('data-add-toggle');
      if (!state.openProviders[id]) {
        // 접힌 제공자의 + 버튼은 섹션을 펼치고 폼을 바로 열어 준다.
        state.openProviders = {};
        state.openProviders[id] = true;
        state.addingProvider = id;
      } else {
        state.addingProvider = state.addingProvider === id ? null : id;
      }
      renderProviders();
      if (state.addingProvider === id) {
        var keyInput = el('newkey-' + id);
        if (keyInput) keyInput.focus();
      }
    });
  });
  host.querySelectorAll('[data-key-provider]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      selectKey(btn.getAttribute('data-key-provider'), btn.getAttribute('data-key-hash'), btn.getAttribute('data-key-masked'));
    });
  });
  host.querySelectorAll('[data-copy-key-provider]').forEach(function (btn) {
    btn.addEventListener('click', function (ev) {
      ev.stopPropagation();
      copyKey(findKey(btn.getAttribute('data-copy-key-provider'), btn.getAttribute('data-copy-key-hash'), btn.getAttribute('data-copy-key-masked')), btn);
    });
  });
  host.querySelectorAll('[data-del-key]').forEach(function (btn) {
    btn.addEventListener('click', function (ev) {
      ev.stopPropagation();
      deleteKey(btn.getAttribute('data-del-key'));
    });
  });
  host.querySelectorAll('[data-edit-key]').forEach(function (btn) {
    btn.addEventListener('click', function (ev) {
      ev.stopPropagation();
      var id = btn.getAttribute('data-edit-key');
      state.editingKeyId = state.editingKeyId === id ? null : id;
      if (state.editingKeyId) state.addingProvider = null;
      renderProviders();
      if (state.editingKeyId) focusEditInput(id);
    });
  });
  host.querySelectorAll('[data-edit-save]').forEach(function (btn) {
    btn.addEventListener('click', function (ev) {
      ev.stopPropagation();
      saveKeyEdit(btn.getAttribute('data-edit-save'));
    });
  });
  host.querySelectorAll('[data-edit-cancel]').forEach(function (btn) {
    btn.addEventListener('click', function (ev) {
      ev.stopPropagation();
      state.editingKeyId = null;
      renderProviders();
    });
  });
  host.querySelectorAll('[data-edit-alias], [data-edit-apikey]').forEach(function (input) {
    var id = input.getAttribute('data-edit-alias') || input.getAttribute('data-edit-apikey');
    input.addEventListener('click', function (ev) { ev.stopPropagation(); });
    input.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter') { ev.preventDefault(); saveKeyEdit(id); }
      if (ev.key === 'Escape') { state.editingKeyId = null; renderProviders(); }
    });
  });
  host.querySelectorAll('[data-add-key]').forEach(function (btn) {
    btn.addEventListener('click', function () { addKey(btn.getAttribute('data-add-key')); });
  });
  host.querySelectorAll('[data-hf-quota-refresh]').forEach(function (btn) {
    btn.addEventListener('click', function (ev) {
      ev.stopPropagation();
      loadHfQuotas(true).then(function (ok) { if (ok) toast('ZeroGPU 잔여량을 새로고침했어요'); });
    });
  });
  host.querySelectorAll('.add-form .input').forEach(function (input) {
    input.addEventListener('keydown', function (ev) {
      var id = input.id.replace(/^(alias|newkey)-/, '');
      if (ev.key === 'Escape') {
        state.addingProvider = null;
        renderProviders();
        var toggleBtn = host.querySelector('[data-add-toggle="' + id + '"]');
        if (toggleBtn) toggleBtn.focus();
      } else if (ev.key === 'Enter') {
        ev.preventDefault();
        if (input.id.indexOf('newkey-') === 0) {
          addKey(id);
        } else {
          var nextInput = el('newkey-' + id);
          if (nextInput) nextInput.focus();
        }
      }
    });
  });
}

function findKey(provider, hash, masked) {
  for (var i = 0; i < state.keys.length; i++) {
    var k = state.keys[i];
    if (k.provider === provider && k.hash === hash && k.masked === masked) return k;
  }
  return null;
}

function selectKey(provider, hash, masked) {
  var nextKey = findKey(provider, hash, masked);
  var prevKey = state.selectedKey;
  var keyChanged =
    !prevKey ||
    !nextKey ||
    prevKey.provider !== nextKey.provider ||
    prevKey.hash !== nextKey.hash ||
    prevKey.masked !== nextKey.masked;
  if (keyChanged && state.sending) {
    toast('답변을 기다리는 중이에요. 끝나면 키를 바꿀 수 있어요.', true);
    return;
  }
  if (keyChanged && micRec) {
    toast('녹음이 진행 중이에요. 마이크를 다시 눌러 멈춘 뒤 키를 바꿔 주세요.', true);
    return;
  }
  // 키를 바꾸면 모델도 새로 골라지므로 이전 대화가 이어지지 않도록 초기화한다.
  if (keyChanged && hasChatHistory()) resetChat();
  state.selectedKey = nextKey;
  state.modelId = null;
  state.effort = null;
  state.models = [];
  state.modelTypeFilter = 'all';
  // 모바일에서는 키를 고르면 목록을 접어 모델·대화 영역이 보이게 한다.
  if (window.innerWidth <= 900) {
    state.openProviders = {};
    state.addingProvider = null;
  }
  closeKeySheet();
  renderProviders();
  renderContext();
  renderModels();
  loadModels(false);
}

function renderContext() {
  var host = el('contextLine');
  var key = state.selectedKey;
  syncSecretToggleState();
  syncKeyPickerLabel(key);
  if (!key) {
    var guide = !hasCredential()
      ? '키·모델 목록은 인증 없이도 볼 수 있어요. 테스트와 키 복사는 Auth 로그인이나 시크릿이 필요해요'
      : state.keysLoadFailed
        ? '시크릿이 맞지 않거나 키 목록을 불러오지 못했어요. 시크릿을 확인해 주세요'
        : '키 목록에서 키를 선택해 주세요';
    host.innerHTML = '<span style="color:var(--muted)">' + guide + '</span>';
    renderHfQuotaRow();
    return;
  }
  // 상세도 전체 키를 펼치지 않는다: 별칭이 있으면 마스킹만 보조로 보여주고,
  // 별칭이 없으면 제목이 이미 마스킹이라 중복 표시하지 않는다. 복사는 복사 버튼이 담당한다.
  host.innerHTML =
    '<span class="badge secondary">' + esc(providerLabel(key.provider)) + '</span>' +
    '<strong>' + esc(keyTitle(key)) + '</strong>' +
    (key.alias ? '<span class="ctx-key" style="color:var(--faint);font-family:ui-monospace,Menlo,monospace;font-size:12.5px;max-width:460px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(maskedKey(key)) + '</span>' : '') +
    '<button type="button" class="btn oghost key-action" data-context-copy="1" title="키 복사하기" aria-label="키 복사하기">' + COPY_ICON + '</button>' +
    (key.id ? '<button type="button" class="btn secondary small icon-responsive" data-context-edit="1" aria-label="키·별칭 수정하기" title="키·별칭 수정하기">' + PENCIL_ICON + '<span class="btn-label">키·별칭 수정하기</span></button>' : '');
  var copyBtn = host.querySelector('[data-context-copy]');
  if (copyBtn) {
    copyBtn.addEventListener('click', function () { copyKey(state.selectedKey, copyBtn); });
  }
  var editBtn = host.querySelector('[data-context-edit]');
  if (editBtn) {
    editBtn.addEventListener('click', function () { openKeyEdit(state.selectedKey); });
  }
  renderHfQuotaRow();
}

function renderHfQuotaRow() {
  var row = el('hfQuotaRow');
  if (!row) return;
  var key = state.selectedKey;
  if (!key || key.provider !== 'huggingface') {
    row.style.display = 'none';
    row.innerHTML = '';
    renderMobileSummary();
    return;
  }
  row.style.display = 'flex';
  var q = state.hfQuotas[key.hash];
  var html = '';
  if (state.hfQuotaLoading && !q) {
    html += '<span class="badge">ZeroGPU 잔여량을 불러오는 중이에요…</span>';
  } else if (q && q.ok) {
    var tone = hfQuotaTone(q);
    var badgeCls = tone === 'ok' ? 'green' : tone === 'warn' ? 'amber' : tone === 'bad' ? 'red' : '';
    var pct = q.baseSeconds > 0 ? Math.max(0, Math.min(100, Math.round((q.remainingSeconds / q.baseSeconds) * 100))) : 0;
    html += '<span class="badge ' + badgeCls + '">ZeroGPU 남은 ' + esc(fmtGpuSeconds(q.remainingSeconds)) + ' / ' + esc(fmtGpuSeconds(q.baseSeconds)) + '</span>';
    html += '<span class="hf-bar" aria-hidden="true"><span class="hf-bar-fill ' + tone + '" style="width:' + pct + '%"></span></span>';
    html += '<span class="badge meta-extra">오늘 ' + esc(fmtGpuSeconds(q.usedSeconds)) + ' 사용</span>';
    if (q.overquotaUsedSeconds > 0) {
      html += '<span class="badge amber meta-extra">크레딧 +' + esc(fmtGpuSeconds(q.overquotaUsedSeconds)) + '</span>';
    }
    if (q.resetsAt) {
      var rt = fmtResetAt(q.resetsAt);
      if (rt) html += '<span class="badge meta-extra">초기화 ' + esc(rt) + '</span>';
    }
    if (q.selectedNext) {
      html += '<span class="badge blue" title="/v1/audio/music · /v1/videos/generations 외부 API 호출 시 이 키가 먼저 선택돼요">API 1순위</span>';
    }
  } else if (q && !q.ok) {
    html += '<span class="badge red" title="' + esc(q.error || '') + '">ZeroGPU 잔여량을 확인하지 못했어요</span>';
  } else if (state.hfQuotaError) {
    html += '<span class="badge red">' + esc(state.hfQuotaError) + '</span>';
  } else {
    html += '<span class="badge">ZeroGPU 잔여량 확인 전이에요</span>';
  }
  if (state.hfQuotaSummary && state.hfQuotaSummary.keyCount > 1 && state.hfQuotaSummary.queriedOkCount > 0) {
    html += '<span class="hint meta-extra">전체 ' + state.hfQuotaSummary.keyCount + '개 키 합계 ' + esc(fmtGpuSeconds(state.hfQuotaSummary.totalRemainingSeconds)) + ' 남음</span>';
  }
  html += '<button type="button" class="btn secondary small" id="hfQuotaRefreshBtn"' + (state.hfQuotaLoading ? ' disabled' : '') + ' aria-label="GPU 잔여량 새로고침">' + (state.hfQuotaLoading ? '<span class="spin" style="width:12px;height:12px"></span><span>조회 중…</span>' : REFRESH_ICON + '<span>GPU 새로고침</span>') + '</button>';
  row.innerHTML = html;
  var refreshBtn = el('hfQuotaRefreshBtn');
  if (refreshBtn) {
    refreshBtn.addEventListener('click', function () {
      loadHfQuotas(true).then(function (ok) { if (ok) toast('ZeroGPU 잔여량을 새로고침했어요'); });
    });
  }
  renderMobileSummary();
}

function loadHfQuotas(forceRefresh) {
  var hasHf = state.keys.some(function (k) { return k.provider === 'huggingface'; });
  if (!hasHf) {
    state.hfQuotaSummary = null;
    state.hfQuotas = {};
    state.hfQuotaError = null;
    state.hfQuotaLoading = false;
    renderHfQuotaRow();
    return Promise.resolve(false);
  }
  state.hfQuotaLoading = true;
  state.hfQuotaError = null;
  renderProviders();
  renderHfQuotaRow();
  return api('/gateway/huggingface/quota' + (forceRefresh ? '?refresh=1' : ''))
    .then(function (res) {
      state.hfQuotaSummary = res || null;
      state.hfQuotas = {};
      (res && res.keys ? res.keys : []).forEach(function (item) {
        if (item && item.hash) state.hfQuotas[item.hash] = item;
      });
      state.hfQuotaLoading = false;
      renderProviders();
      renderHfQuotaRow();
      return true;
    })
    .catch(function (e) {
      state.hfQuotaLoading = false;
      state.hfQuotaError = (e && e.message) || 'ZeroGPU 잔여량을 불러오지 못했어요';
      renderProviders();
      renderHfQuotaRow();
      return false;
    });
}

function applyLocalHfQuotaUpdate(gpuUsage) {
  if (!gpuUsage || !gpuUsage.keyHash || gpuUsage.remainingSeconds == null) return;
  var prev = state.hfQuotas[gpuUsage.keyHash] || { hash: gpuUsage.keyHash, enabled: true, locallyBlocked: false, activeRequests: 0 };
  var base = gpuUsage.baseSeconds != null ? gpuUsage.baseSeconds : (prev.baseSeconds != null ? prev.baseSeconds : 300);
  var rem = gpuUsage.remainingSeconds;
  var used = Math.max(0, Math.round((base - rem) * 10) / 10);
  var next = {
    id: prev.id,
    alias: gpuUsage.keyAlias != null ? gpuUsage.keyAlias : prev.alias,
    masked: prev.masked || ('…' + gpuUsage.keyHash),
    hash: gpuUsage.keyHash,
    enabled: prev.enabled !== false,
    ok: true,
    baseSeconds: base,
    remainingSeconds: rem,
    usedSeconds: used,
    overquotaUsedSeconds: gpuUsage.overquotaUsedSeconds != null ? gpuUsage.overquotaUsedSeconds : (prev.overquotaUsedSeconds || 0),
    resetsAt: gpuUsage.resetsAt !== undefined ? gpuUsage.resetsAt : prev.resetsAt,
    fetchedAt: new Date().toISOString(),
    error: null,
    locallyBlocked: prev.locallyBlocked || false,
    activeRequests: 0,
    selectedNext: prev.selectedNext || false
  };
  state.hfQuotas[gpuUsage.keyHash] = next;
  var all = Object.keys(state.hfQuotas).map(function (h) { return state.hfQuotas[h]; });
  var totalBase = 0;
  var totalRem = 0;
  var totalUsed = 0;
  var okCount = 0;
  var bestHash = null;
  var bestRem = -1;
  all.forEach(function (item) {
    if (item && item.ok && item.remainingSeconds != null) {
      okCount += 1;
      totalBase += item.baseSeconds || 0;
      totalRem += item.remainingSeconds || 0;
      totalUsed += item.usedSeconds || 0;
      if (item.enabled !== false && !item.locallyBlocked && item.remainingSeconds > bestRem) {
        bestRem = item.remainingSeconds;
        bestHash = item.hash;
      }
    }
  });
  all.forEach(function (item) {
    if (item) item.selectedNext = !!(bestHash && item.hash === bestHash);
  });
  if (state.hfQuotaSummary) {
    state.hfQuotaSummary.totalBaseSeconds = Math.round(totalBase * 10) / 10;
    state.hfQuotaSummary.totalRemainingSeconds = Math.round(totalRem * 10) / 10;
    state.hfQuotaSummary.totalUsedSeconds = Math.round(totalUsed * 10) / 10;
    state.hfQuotaSummary.queriedOkCount = okCount;
    state.hfQuotaSummary.bestKeyHash = bestHash;
  }
  renderProviders();
  renderHfQuotaRow();
}

function currentModel() {
  for (var i = 0; i < state.models.length; i++) if (state.models[i].id === state.modelId) return state.models[i];
  return null;
}

function modalityIcon(kind) {
  var s = 'width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"';
  if (kind === 'text') return '<svg ' + s + '><polyline points="4 7 4 4 20 4 20 7"/><line x1="9" x2="15" y1="20" y2="20"/><line x1="12" x2="12" y1="4" y2="20"/></svg>';
  if (kind === 'image') return '<svg ' + s + '><rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/></svg>';
  if (kind === 'audio' || kind === 'speech' || kind === 'transcription' || kind === 'music') return '<svg ' + s + '><path d="M11 5 6 9H2v6h4l5 4V5Z"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>';
  if (kind === 'video') return '<svg ' + s + '><path d="m22 8-6 4 6 4V8Z"/><rect x="2" y="6" width="14" height="12" rx="2"/></svg>';
  return '<svg ' + s + '><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M16 13H8"/><path d="M16 17H8"/></svg>';
}
function modalityLabel(kind) {
  return { text: '텍스트', image: '이미지', audio: '오디오', speech: '음성', transcription: '전사', music: '음악', video: '영상', file: '파일' }[kind] || kind;
}

function intelligenceValue(m) {
  return m && m.intelligenceIndex != null
    ? Math.round(m.intelligenceIndex * 10) / 10
    : null;
}

// 네이티브 <option>은 HTML을 그릴 수 없어 접두사 별표로 강조한다.
function intelligencePrefix(m) {
  var v = intelligenceValue(m);
  return v == null ? '' : '★ AA ' + v + ' · ';
}

// 커스텀 목록·닫힌 라벨에서는 파란 배지로 고정 폭 열처럼 보이게 한다.
function intelligenceBadge(m) {
  var v = intelligenceValue(m);
  return v == null
    ? ''
    : '<span class="badge blue aa-badge" title="Artificial Analysis Intelligence Index">AA ' + v + '</span>';
}

function sortModelsByIntelligence(list) {
  return (list || [])
    .map(function (m, i) {
      return { m: m, i: i };
    })
    .sort(function (a, b) {
      var ai = a.m && a.m.intelligenceIndex != null ? a.m.intelligenceIndex : null;
      var bi = b.m && b.m.intelligenceIndex != null ? b.m.intelligenceIndex : null;
      if (ai == null && bi == null) return a.i - b.i;
      if (ai == null) return 1;
      if (bi == null) return -1;
      if (ai !== bi) return bi - ai;
      return a.i - b.i;
    })
    .map(function (entry) {
      return entry.m;
    });
}

function renderModels() {
  var select = el('modelSelect');
  var key = state.selectedKey;
  var list = key ? state.models : [];
  var html = '';
  if (!key) {
    html = '<option value="">모델을 보려면 먼저 키를 선택해 주세요</option>';
  } else if (list.length === 0) {
    html = '<option value="">선택할 수 있는 모델이 없어요</option>';
  } else {
    list.forEach(function (m) {
      var out = (m.outputModalities && m.outputModalities[0]) || 'text';
      html += '<option value="' + esc(m.id) + '">' + intelligencePrefix(m) + esc(m.name || m.id) + ' · ' + modalityLabel(out) + ' 출력</option>';
    });
  }
  select.innerHTML = html;
  if (!state.modelId || !list.some(function (m) { return m.id === state.modelId; })) {
    state.modelId = list.length ? list[0].id : null;
  }
  if (state.modelId) select.value = state.modelId;
  syncModelPickerLabel();
  renderModelMeta();
  renderEffort();
  renderVoice();
  renderMusicOptions();
  renderAttachState();
}

function syncModelPickerLabel() {
  var label = el('modelPickerLabel');
  if (!label) return;
  var m = currentModel();
  if (!state.selectedKey) label.textContent = '모델을 보려면 먼저 키를 선택해 주세요';
  else if (!m) label.textContent = '선택할 수 있는 모델이 없어요';
  else {
    var out = (m.outputModalities && m.outputModalities[0]) || 'text';
    label.innerHTML =
      '<span class="pk-name">' + esc(m.name || m.id) + '</span>' +
      intelligenceBadge(m) +
      '<span class="pk-mod">' + modalityLabel(out) + '<span class="pk-mod-suffix"> 출력</span></span>';
  }
}

function pickModel(id) {
  var nextId = id || null;
  var modelChanged = nextId !== state.modelId;
  var select = el('modelSelect');
  if (modelChanged && state.sending) {
    toast('답변을 기다리는 중이에요. 끝나면 모델을 바꿀 수 있어요.', true);
    if (state.modelId) select.value = state.modelId;
    return;
  }
  if (modelChanged && micRec) {
    toast('녹음이 진행 중이에요. 마이크를 다시 눌러 멈춘 뒤 모델을 바꿔 주세요.', true);
    if (state.modelId) select.value = state.modelId;
    return;
  }
  state.modelId = nextId;
  // 모델을 바꾸면 이전 모델과의 대화가 이어지지 않도록 자동으로 초기화한다.
  if (modelChanged && hasChatHistory()) resetChat();
  if (state.modelId) select.value = state.modelId;
  syncModelPickerLabel();
  renderModelMeta();
  renderEffort();
  renderVoice();
  renderMusicOptions();
  renderAttachState();
  closeModelSheet();
}

function modelOutputType(m) {
  return (m && m.outputModalities && m.outputModalities[0]) || 'text';
}
function modelTypes(list) {
  var preferred = ['text', 'speech', 'transcription', 'music', 'image', 'video', 'audio', 'file'];
  var types = [];
  (list || []).forEach(function (m) {
    var t = modelOutputType(m);
    if (types.indexOf(t) === -1) types.push(t);
  });
  types.sort(function (a, b) {
    var ia = preferred.indexOf(a);
    var ib = preferred.indexOf(b);
    if (ia === -1) ia = preferred.length;
    if (ib === -1) ib = preferred.length;
    return ia - ib;
  });
  return types;
}
function renderModelTypeTabs(list) {
  var host = el('modelTypeTabs');
  if (!host) return;
  var types = modelTypes(list);
  // 유형이 하나뿐이면 탭이 필요 없어 숨긴다. 둘 이상일 때만 검색창 아래에 유형별 탭을 띄운다.
  if (types.length < 2) {
    state.modelTypeFilter = 'all';
    host.hidden = true;
    host.innerHTML = '';
    return;
  }
  if (state.modelTypeFilter !== 'all' && types.indexOf(state.modelTypeFilter) === -1) {
    state.modelTypeFilter = 'all';
  }
  var counts = {};
  list.forEach(function (m) {
    var t = modelOutputType(m);
    counts[t] = (counts[t] || 0) + 1;
  });
  var html = '<button type="button" class="model-type-tab" role="tab" data-model-type="all" aria-selected="' + (state.modelTypeFilter === 'all') + '">전체<span class="model-type-count">' + list.length + '</span></button>';
  types.forEach(function (t) {
    html += '<button type="button" class="model-type-tab" role="tab" data-model-type="' + esc(t) + '" aria-selected="' + (state.modelTypeFilter === t) + '">' + esc(modalityLabel(t)) + '<span class="model-type-count">' + counts[t] + '</span></button>';
  });
  host.hidden = false;
  host.innerHTML = html;
  host.querySelectorAll('[data-model-type]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      state.modelTypeFilter = btn.getAttribute('data-model-type');
      renderModelSheetList(el('modelSearch').value);
    });
  });
}
function renderModelSheetList(query) {
  var host = el('modelList');
  var q = (query || '').trim().toLowerCase();
  var list = state.selectedKey ? state.models : [];
  renderModelTypeTabs(list);
  var typeFilter = state.modelTypeFilter;
  var filtered = list.filter(function (m) {
    if (typeFilter !== 'all' && modelOutputType(m) !== typeFilter) return false;
    if (!q) return true;
    return (m.id + ' ' + (m.name || '')).toLowerCase().indexOf(q) !== -1;
  });
  if (!filtered.length) {
    host.innerHTML = '<div class="empty">' + (q ? '검색 결과가 없어요.' : '선택할 수 있는 모델이 없어요') + '</div>';
    return;
  }
  host.innerHTML = filtered
    .map(function (m) {
      var out = modelOutputType(m);
      return (
        '<button type="button" class="model-item' +
        (m.id === state.modelId ? ' sel' : '') +
        '" data-model-id="' +
        esc(m.id) +
        '"><span class="nm">' +
        esc(m.name || m.id) +
        ' · ' +
        modalityLabel(out) +
        ' 출력</span>' +
        intelligenceBadge(m) +
        '</button>'
      );
    })
    .join('');
  host.querySelectorAll('[data-model-id]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      pickModel(btn.getAttribute('data-model-id'));
    });
  });
}

function openModelSheet() {
  closeKeySheet();
  closeOptionsSheet();
  var search = el('modelSearch');
  search.value = '';
  state.modelTypeFilter = 'all';
  renderModelSheetList('');
  el('modelSheet').classList.add('open');
  // 검색창에 자동 포커스를 주지 않는다. 모바일에서 키보드가 딸려 올라와 목록이 가려지므로,
  // 검색이 필요할 때만 사용자가 직접 입력창을 탭해 포커스한다.
}

function closeModelSheet() {
  var sheet = el('modelSheet');
  if (sheet) sheet.classList.remove('open');
  var search = el('modelSearch');
  if (search && document.activeElement === search) search.blur();
}

function syncKeyPickerLabel(key) {
  var label = el('keyPickerLabel');
  var dot = el('keyPickerDot');
  if (dot) dot.className = key ? keyStatusDot(key) : 'dot';
  if (!label) return;
  if (!key) {
    label.textContent = !hasCredential()
      ? '키를 선택해 주세요'
      : state.keysLoadFailed
        ? '키 목록을 불러오지 못했어요'
        : '키 선택하기';
    return;
  }
  label.textContent = providerLabel(key.provider) + ' · ' + keyTitle(key);
}

function openKeySheet() {
  if (window.innerWidth > 900) return;
  closeModelSheet();
  closeOptionsSheet();
  el('providerList').classList.add('sheet-open');
  el('keySheetScrim').classList.add('show');
}

function closeKeySheet() {
  el('providerList').classList.remove('sheet-open');
  el('keySheetScrim').classList.remove('show');
}

function syncApiPickerLabel(ep) {
  var label = el('apiPickerLabel');
  if (!label || !ep) return;
  label.textContent = ep.method + ' ' + ep.path;
}

function openApiSheet() {
  if (window.innerWidth > 900) return;
  closeAllSheets();
  el('apiEndpointList').classList.add('sheet-open');
  el('apiSheetScrim').classList.add('show');
}

function closeApiSheet() {
  el('apiEndpointList').classList.remove('sheet-open');
  el('apiSheetScrim').classList.remove('show');
}

function openOptionsSheet() {
  if (window.innerWidth > 900) return;
  closeKeySheet();
  closeModelSheet();
  el('headDetails').classList.add('sheet-open');
  el('optionsSheetScrim').classList.add('show');
}

function closeOptionsSheet() {
  var details = el('headDetails');
  if (details) details.classList.remove('sheet-open');
  var scrim = el('optionsSheetScrim');
  if (scrim) scrim.classList.remove('show');
}

function closeAllSheets() {
  closeKeySheet();
  closeModelSheet();
  closeOptionsSheet();
  closeApiSheet();
}

function renderMobileSummary() {
  var bar = el('mobileSummaryBar');
  var optBtn = el('optionsSheetBtn');
  if (!bar) return;
  var key = state.selectedKey;
  var m = currentModel();
  var hasActiveOpt = false;
  var optText = '';
  if (isVideoModel(m)) {
    var vParts = [
      (state.videoSeconds || 3) + '초',
      state.videoAspectRatio || '16:9',
      state.videoQuality === 'high' ? '고화질' : '표준'
    ];
    if (state.videoLoop) vParts.push('루프');
    if (state.videoEnhancePrompt) vParts.push('보강');
    optText = vParts.join(' · ');
    hasActiveOpt = !!(state.videoLoop || state.videoEnhancePrompt || state.videoQuality === 'high' || Number(state.videoSeconds) !== 3 || state.videoAspectRatio !== '16:9');
  } else if (isMusicModel(m)) {
    var hasLyrics = !!(state.musicLyrics && state.musicLyrics.trim());
    optText = (state.musicSeconds || 60) + '초 · ' + (hasLyrics ? '가사 있음' : '연주곡');
    hasActiveOpt = !!(hasLyrics || Number(state.musicSeconds) !== 60);
  } else if (isSpeechModel(m) && key && (key.provider === 'openrouter' || key.provider === 'gemini')) {
    var sParts = [state.voice ? state.voice : '기본 음성'];
    if (state.language) sParts.push(state.language);
    optText = sParts.join(' · ');
    hasActiveOpt = !!(state.voice || state.language);
  } else if (m && m.supportsReasoning !== false) {
    var eff = state.effort || 'none';
    optText = '노력도 ' + (EFFORT_LABELS[eff] || eff);
    hasActiveOpt = eff !== 'none';
  }
  if (optBtn) {
    if (hasActiveOpt) optBtn.classList.add('has-active');
    else optBtn.classList.remove('has-active');
  }
  if (state.keysLoadFailed) {
    bar.hidden = false;
    bar.innerHTML = '<button type="button" class="sum-alert" data-open-secret="1">시크릿이 맞지 않아요 · 눌러서 다시 입력하기</button>';
    var alertBtn = bar.querySelector('[data-open-secret]');
    if (alertBtn) alertBtn.addEventListener('click', function () { setSecretBarOpen(true, true); });
    return;
  }
  var html = '';
  if (key && key.provider === 'huggingface') {
    var q = state.hfQuotas[key.hash];
    html += '<span class="sum-gpu-group">';
    if (state.hfQuotaLoading && !q) {
      html += '<span class="sum-gpu">GPU 조회 중…</span>';
    } else if (q && q.ok) {
      var tone = hfQuotaTone(q);
      var remShort = fmtGpuSeconds(q.remainingSeconds).replace(/초$/, '');
      html += '<span class="sum-gpu' + (tone ? ' ' + tone : '') + '">GPU ' + esc(remShort) + '/' + esc(fmtGpuSeconds(q.baseSeconds)) + '</span>';
    } else if ((q && !q.ok) || state.hfQuotaError) {
      html += '<span class="sum-gpu bad">GPU 확인 불가</span>';
    } else {
      html += '<span class="sum-gpu">GPU 확인 전</span>';
    }
    html += '<button type="button" class="btn secondary sum-refresh" data-mobile-hf-refresh="1"' + (state.hfQuotaLoading ? ' disabled' : '') + ' aria-label="GPU 잔여량 새로고침" title="GPU 잔여량 새로고침">' + (state.hfQuotaLoading ? '<span class="spin" style="width:12px;height:12px"></span>' : REFRESH_ICON) + '</button>';
    html += '</span>';
  }
  if (optText) {
    html += '<button type="button" class="sum-opts' + (hasActiveOpt ? ' active' : '') + '" data-open-options="1" aria-label="모델 옵션 열기"><span class="sum-opts-text">' + esc(optText) + '</span>' + CHEV_DOWN_ICON + '</button>';
  }
  if (!html) {
    bar.hidden = true;
    bar.innerHTML = '';
    return;
  }
  bar.hidden = false;
  bar.innerHTML = html;
  var refBtn = bar.querySelector('[data-mobile-hf-refresh]');
  if (refBtn) {
    refBtn.addEventListener('click', function () {
      loadHfQuotas(true).then(function (ok) { if (ok) toast('ZeroGPU 잔여량을 새로고침했어요'); });
    });
  }
  var openBtn = bar.querySelector('[data-open-options]');
  if (openBtn) openBtn.addEventListener('click', openOptionsSheet);
}

function resizeChatInput() {
  var input = el('chatInput');
  if (!input) return;
  if (window.innerWidth > 900) {
    input.style.height = '';
    return;
  }
  if (!input.value) {
    input.style.height = '36px';
    return;
  }
  input.style.height = '0px';
  var next = Math.min(120, Math.max(36, input.scrollHeight));
  input.style.height = next + 'px';
}

function syncLogFilterBadge() {
  var countEl = el('logFilterCount');
  var toggleBtn = el('logFilterToggle');
  if (!countEl || !toggleBtn) return;
  var active = 0;
  if (el('logProvider').value !== 'all') active += 1;
  if (el('logStatus').value !== 'all') active += 1;
  if (el('logAuto').checked) active += 1;
  if (el('logIncludeAuth').checked) active += 1;
  countEl.hidden = active === 0;
  countEl.textContent = active ? String(active) : '';
  if (active > 0) toggleBtn.classList.add('active');
  else toggleBtn.classList.remove('active');
}

function renderModelMeta() {
  var host = el('modelMeta');
  var m = currentModel();
  if (!m) { host.innerHTML = ''; return; }
  var inputs = m.inputModalities && m.inputModalities.length ? m.inputModalities : ['text'];
  var outputs = m.outputModalities && m.outputModalities.length ? m.outputModalities : ['text'];
  var html = '';
  html += '<span>입력</span>';
  inputs.forEach(function (k) { html += '<span class="mod" title="' + modalityLabel(k) + ' 입력">' + modalityIcon(k) + modalityLabel(k) + '</span>'; });
  html += '<span style="margin-left:8px">출력</span>';
  outputs.forEach(function (k) {
    var cls = k === 'image' || k === 'audio' || k === 'speech' || k === 'transcription' || k === 'music' || k === 'video' ? 'badge blue' : 'badge secondary';
    html += '<span class="' + cls + '">' + modalityLabel(k) + ' 출력</span>';
  });
  if (m.contextLengthFormatted) html += '<span class="badge meta-extra">' + esc(m.contextLengthFormatted) + '</span>';
  if (m.intelligenceIndex != null) html += '<span class="badge blue aa-badge" title="Artificial Analysis Intelligence Index">AA 지능 ' + intelligenceValue(m) + '</span>';
  if (m.speedTokensPerSecond) html += '<span class="badge meta-extra">' + Math.round(m.speedTokensPerSecond) + ' tok/s</span>';
  if (m.supportsTools) html += '<span class="badge meta-extra">도구 호출</span>';
  host.innerHTML = html;
}

function isSpeechModel(m) {
  var outputs = m && m.outputModalities && m.outputModalities.length ? m.outputModalities : ['text'];
  return outputs.length === 1 && outputs[0] === 'speech';
}

function isMusicModel(m) {
  var outputs = m && m.outputModalities && m.outputModalities.length ? m.outputModalities : ['text'];
  return outputs.length === 1 && outputs[0] === 'music';
}

function isVideoModel(m) {
  var outputs = m && m.outputModalities && m.outputModalities.length ? m.outputModalities : ['text'];
  return outputs.length === 1 && outputs[0] === 'video';
}

function renderMusicOptions() {
  var musicRow = el('musicRow');
  var videoRow = el('videoRow');
  var m = currentModel();
  var isMusic = isMusicModel(m);
  var isVideo = isVideoModel(m);
  if (musicRow) musicRow.style.display = isMusic ? 'flex' : 'none';
  if (videoRow) videoRow.style.display = isVideo ? 'flex' : 'none';
  var input = el('chatInput');
  if (input) {
    input.placeholder = isMusic
      ? '만들고 싶은 곡의 분위기·스타일·악기를 설명해 주세요 (예: 잔잔한 새벽 카페의 따뜻한 어쿠스틱 피아노)'
      : isVideo
        ? '만들고 싶은 장면·움직임·소리를 설명해 주세요 (이미지를 첨부하면 이미지→영상으로 만들어요)'
        : '메시지를 입력해 주세요';
  }
  renderMobileSummary();
}

function fetchVoiceCatalog(modelId) {
  return api('/v1/audio/speech/models?model=' + encodeURIComponent(modelId));
}

function renderVoice() {
  var row = el('voiceRow');
  var select = el('voiceSelect');
  var input = el('voiceInput');
  var langSelect = el('langSelect');
  var langLbl = el('langLbl');
  var langField = el('langField');
  var m = currentModel();
  var provider = state.selectedKey ? state.selectedKey.provider : null;
  if (!row || !select || !input || !isSpeechModel(m) || (provider !== 'openrouter' && provider !== 'gemini')) {
    if (row) row.style.display = 'none';
    renderMobileSummary();
    return;
  }
  row.style.display = 'flex';
  renderMobileSummary();
  if (state.voiceCatalogModel === m.id) return; // 이미 이 모델 목록을 그려 둔 상태
  var seq = ++state.voiceSeq;
  select.innerHTML = '<option value="">음성 목록을 불러오는 중이에요…</option>';
  select.style.display = '';
  input.style.display = 'none';
  fetchVoiceCatalog(m.id).then(function (cat) {
    if (seq !== state.voiceSeq) return;
    var cur = currentModel();
    if (!cur || cur.id !== m.id) return;
    state.voiceCatalogModel = m.id;
    var formats = cat.response_formats && cat.response_formats.length ? cat.response_formats : [];
    state.speechFormat = formats.length ? (formats.indexOf('mp3') !== -1 ? 'mp3' : formats[0]) : undefined;
    if (langSelect && langLbl) {
      if (cat.language_option) {
        var known = cat.languages && cat.languages.length ? cat.languages : [];
        var langKnown = state.language === '';
        LANGUAGE_OPTIONS.forEach(function (pair) { if (pair[0] === state.language) langKnown = true; });
        if (known.indexOf(state.language) !== -1) langKnown = true;
        if (!langKnown) state.language = '';
        langSelect.innerHTML = languageOptionsHtml(state.language, known);
        langSelect.value = state.language || '';
        langSelect.style.display = '';
        langLbl.style.display = '';
        if (langField) langField.style.display = '';
      } else {
        state.language = '';
        langSelect.style.display = 'none';
        langLbl.style.display = 'none';
        if (langField) langField.style.display = 'none';
      }
    }
    if (cat.voice_type === 'enum' && cat.voices && cat.voices.length) {
      if (state.voice && cat.voices.indexOf(state.voice) === -1) state.voice = '';
      select.style.display = '';
      input.style.display = 'none';
      var html = '<option value="">모델 기본 음성</option>';
      cat.voices.forEach(function (v) {
        html += '<option value="' + esc(v) + '"' + (v === state.voice ? ' selected' : '') + '>' + esc(v) + '</option>';
      });
      select.innerHTML = html;
      select.value = state.voice || '';
    } else {
      // 정해진 목록이 없는 모델(Fish Audio 등)은 음성 ID를 직접 입력받는다.
      select.style.display = 'none';
      input.style.display = '';
      input.value = state.voice || '';
      input.placeholder = '음성 ID (비워두면 모델 기본 음성)';
    }
    renderMobileSummary();
  }).catch(function () {
    if (seq !== state.voiceSeq) return;
    select.style.display = 'none';
    input.style.display = '';
    input.value = state.voice || '';
    input.placeholder = '음성 목록을 가져오지 못했어요. 음성 ID를 입력하거나 비워두세요';
    if (langSelect) langSelect.style.display = 'none';
    if (langLbl) langLbl.style.display = 'none';
    if (langField) langField.style.display = 'none';
    renderMobileSummary();
  });
}

function renderEffort() {
  var row = el('effortRow');
  var seg = el('effortSeg');
  var m = currentModel();
  if (!m || m.supportsReasoning === false) { row.style.display = 'none'; renderMobileSummary(); return; }
  var efforts = m.supportedEfforts && m.supportedEfforts.length ? m.supportedEfforts : ['none', 'low', 'medium', 'high'];
  if (!state.effort || efforts.indexOf(state.effort) === -1) {
    state.effort = efforts.indexOf('none') !== -1 ? 'none' : efforts[0];
  }
  row.style.display = 'flex';
  seg.innerHTML = efforts.map(function (e) {
    return '<button type="button" data-effort="' + esc(e) + '" class="' + (state.effort === e ? 'on' : '') + '">' + esc(EFFORT_LABELS[e] || e) + '</button>';
  }).join('');
  seg.querySelectorAll('[data-effort]').forEach(function (btn) {
    btn.addEventListener('click', function () { state.effort = btn.getAttribute('data-effort'); renderEffort(); });
  });
  renderMobileSummary();
}

function attachKinds() {
  var m = currentModel();
  if (!m) return ['text'];
  return m.inputModalities && m.inputModalities.length ? m.inputModalities : ['text'];
}
function renderAttachState() {
  var btn = el('attachBtn');
  var micBtn = el('micBtn');
  var hint = el('attachHint');
  var kinds = attachKinds();
  var attachable = kinds.filter(function (k) { return k !== 'text'; });
  if (!state.selectedKey) {
    btn.disabled = true; hint.textContent = '키를 선택하면 첨부 가능 여부를 알려드려요.';
  } else if (attachable.length === 0) {
    btn.disabled = true; hint.textContent = '선택한 모델은 텍스트만 입력받아요.';
  } else {
    btn.disabled = false;
    var prefix = kinds.indexOf('audio') !== -1 ? '녹음·첨부 가능: ' : '첨부 가능: ';
    hint.innerHTML = esc(prefix + attachable.map(modalityLabel).join(', ')) + '<span class="hint-extra"> (텍스트 파일은 내용으로 넣어드려요)</span>';
  }
  // 녹음 중에는 마이크 버튼만 눌러 멈출 수 있게 하고, 첨부와 전송은 막아요.
  var canRecord = !!state.selectedKey && kinds.indexOf('audio') !== -1;
  micBtn.disabled = micRec ? false : (!canRecord || state.sending);
  if (micRec) btn.disabled = true;
  renderAttachChips();
}
function renderAttachChips() {
  var host = el('attachChips');
  host.innerHTML = state.attachments.map(function (a, i) {
    return '<span class="chip"><span class="chip-name" title="' + esc(a.name) + '">' + esc(a.name) + '</span><button type="button" data-att-idx="' + i + '" aria-label="첨부 제거" title="첨부 제거">' + X_ICON + '</button></span>';
  }).join('');
  host.querySelectorAll('[data-att-idx]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      state.attachments.splice(Number(btn.getAttribute('data-att-idx')), 1);
      renderAttachChips();
    });
  });
}

function readFileAs(part) {
  return function () {
    if (part.kind === 'text') {
      return part.file.text().then(function (text) {
        return { kind: 'text', name: part.name, text: text };
      });
    }
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () { resolve({ kind: part.kind, name: part.name, format: part.format, dataUrl: String(reader.result || '') }); };
      reader.onerror = function () { reject(new Error('파일을 읽지 못했어요')); };
      reader.readAsDataURL(part.file);
    });
  };
}

function onFilesPicked(fileList) {
  var kinds = attachKinds();
  var jobs = [];
  Array.prototype.forEach.call(fileList, function (file) {
    var type = file.type || '';
    var ext = (file.name.split('.').pop() || '').toLowerCase();
    var isText = type.indexOf('text/') === 0 || ['txt', 'md', 'json', 'csv', 'log'].indexOf(ext) !== -1;
    if (type.indexOf('image/') === 0 && kinds.indexOf('image') !== -1) {
      if (file.size > 8 * 1024 * 1024) { toast(file.name + '은(는) 너무 커요. 8MB 이하로 보내 주세요.', true); return; }
      jobs.push(readFileAs({ kind: 'image', name: file.name, file: file }));
    } else if (type.indexOf('audio/') === 0 && kinds.indexOf('audio') !== -1) {
      jobs.push(readFileAs({ kind: 'audio', name: file.name, format: ext || 'mp3', file: file }));
    } else if (type.indexOf('video/') === 0 && kinds.indexOf('video') !== -1) {
      jobs.push(readFileAs({ kind: 'video', name: file.name, file: file }));
    } else if (isText) {
      jobs.push(readFileAs({ kind: 'text', name: file.name, file: file }));
    } else {
      toast(file.name + '은(는) 이 모델이 입력받을 수 없는 형식이에요.', true);
    }
  });
  Promise.all(jobs.map(function (job) { return job(); })).then(function (items) {
    state.attachments.push.apply(state.attachments, items);
    renderAttachChips();
  }).catch(function (e) { toast(e.message, true); });
}

var micRec = null;
var MIC_MAX_SECONDS = 120;

function micSupported() {
  return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder);
}
function pickRecordingMime() {
  var candidates = ['audio/webm', 'audio/mp4', 'audio/ogg', 'audio/aac'];
  for (var i = 0; i < candidates.length; i++) {
    if (window.MediaRecorder.isTypeSupported && window.MediaRecorder.isTypeSupported(candidates[i])) return candidates[i];
  }
  return '';
}
function recordingFormat(mime) {
  var base = (mime || '').split(';')[0].split('/')[1] || 'mp3';
  return base === 'mpeg' ? 'mp3' : base;
}
function formatRecTime(totalSeconds) {
  var s = Math.max(0, Math.floor(totalSeconds));
  var m = Math.floor(s / 60);
  var rest = s % 60;
  return m + ':' + (rest < 10 ? '0' : '') + rest;
}
function toggleMicRecording() {
  if (micRec) { stopMicRecording(); return; }
  if (state.sending) { toast('답변을 기다리는 중이에요. 끝나면 녹음할 수 있어요.', true); return; }
  if (!micSupported()) {
    toast(window.isSecureContext ? '이 브라우저에서는 마이크 녹음을 쓸 수 없어요. 파일을 첨부해 주세요.' : '마이크는 HTTPS 주소에서만 쓸 수 있어요. 파일을 첨부해 주세요.', true);
    return;
  }
  if (!state.selectedKey) { toast('키 목록에서 먼저 키를 선택해 주세요.', true); return; }
  if (attachKinds().indexOf('audio') === -1) { toast('선택한 모델은 음성을 입력받지 않아요. 오디오 입력 모델을 골라 주세요.', true); return; }
  var btn = el('micBtn');
  btn.disabled = true;
  navigator.mediaDevices.getUserMedia({ audio: true }).then(function (stream) {
    startMicRecording(stream);
  }).catch(function (e) {
    renderAttachState();
    if (e && e.name === 'NotAllowedError') toast('마이크 권한을 허용해 주세요. 브라우저 설정에서 마이크를 켜면 녹음할 수 있어요.', true);
    else if (e && e.name === 'NotFoundError') toast('쓸 수 있는 마이크가 없어요. 마이크를 연결한 뒤 다시 시도해 주세요.', true);
    else toast('마이크를 열지 못했어요. 조금 뒤 다시 시도해 주세요.', true);
  });
}
function startMicRecording(stream) {
  var mime = pickRecordingMime();
  var recorder;
  try {
    recorder = mime ? new MediaRecorder(stream, { mimeType: mime, audioBitsPerSecond: 128000 }) : new MediaRecorder(stream);
  } catch (e) {
    stream.getTracks().forEach(function (t) { t.stop(); });
    renderAttachState();
    toast('녹음을 시작하지 못했어요. 조금 뒤 다시 시도해 주세요.', true);
    return;
  }
  var chunks = [];
  micRec = { recorder: recorder, stream: stream, chunks: chunks, startedAt: Date.now(), timer: null, discarded: false };
  recorder.ondataavailable = function (ev) { if (ev.data && ev.data.size) chunks.push(ev.data); };
  recorder.onerror = function () {
    if (micRec) micRec.discarded = true;
    toast('녹음 중 문제가 생겼어요. 다시 녹음해 주세요.', true);
    stopMicRecording();
  };
  recorder.onstop = function () { finishMicRecording(); };
  try {
    recorder.start(250);
  } catch (e) {
    stream.getTracks().forEach(function (t) { t.stop(); });
    micRec = null;
    renderAttachState();
    toast('녹음을 시작하지 못했어요. 조금 뒤 다시 시도해 주세요.', true);
    return;
  }
  var btn = el('micBtn');
  btn.classList.add('recording');
  btn.title = '녹음 멈추기';
  btn.setAttribute('aria-label', '녹음 멈추기');
  el('recBar').hidden = false;
  el('recTime').textContent = '0:00';
  el('sendBtn').disabled = true;
  renderAttachState();
  el('clearChatBtn').disabled = true;
  micRec.timer = setInterval(function () {
    if (!micRec) return;
    var sec = (Date.now() - micRec.startedAt) / 1000;
    el('recTime').textContent = formatRecTime(sec);
    if (sec >= MIC_MAX_SECONDS) stopMicRecording();
  }, 250);
}
function stopMicRecording() {
  if (!micRec) return;
  if (micRec.recorder.state !== 'inactive') {
    try { micRec.recorder.stop(); } catch (e) { finishMicRecording(); }
  } else {
    finishMicRecording();
  }
}
function finishMicRecording() {
  if (!micRec) return;
  var rec = micRec;
  micRec = null;
  clearInterval(rec.timer);
  rec.stream.getTracks().forEach(function (t) { t.stop(); });
  var btn = el('micBtn');
  btn.classList.remove('recording');
  btn.title = '음성 녹음하기';
  btn.setAttribute('aria-label', '음성 녹음하기');
  el('recBar').hidden = true;
  el('sendBtn').disabled = state.sending;
  var type = (rec.recorder.mimeType || (rec.chunks.length ? rec.chunks[0].type : '')).split(';')[0].trim();
  var blob = new Blob(rec.chunks, { type: type });
  if (rec.discarded) {
    renderAttachState();
    renderClearChatBtn();
    return;
  }
  if (blob.size === 0) {
    renderAttachState();
    renderClearChatBtn();
    toast('녹음된 소리가 없어요. 마이크에 대고 다시 녹음해 주세요.', true);
    return;
  }
  var duration = Math.max(0, (Date.now() - rec.startedAt) / 1000);
  var format = recordingFormat(type);
  var name = '음성 녹음 ' + formatRecTime(duration) + '.' + format;
  var file = blob;
  try { file = new File([blob], name, { type: type }); } catch (e) { /* Blob 그대로 써요 */ }
  readFileAs({ kind: 'audio', name: name, format: format, file: file })().then(function (item) {
    state.attachments.push(item);
    renderAttachChips();
    if (duration >= MIC_MAX_SECONDS) toast('녹음 시간이 다 돼서 멈췄어요. 첨부했으니 보내기 버튼을 눌러 주세요.');
    else toast('녹음을 첨부했어요. 보내기 버튼을 눌러 주세요.');
  }).catch(function () {
    toast('녹음을 첨부하지 못했어요. 다시 녹음해 주세요.', true);
  }).then(function () {
    renderAttachState();
    renderClearChatBtn();
  });
}

function appendMessage(role, content, images) {
  var area = el('chatArea');
  var empty = el('chatEmpty');
  if (empty) empty.remove();
  var wrap = document.createElement('div');
  wrap.className = 'msg ' + role;
  var bubble = document.createElement('div');
  bubble.className = 'bubble';
  if (typeof content === 'string') bubble.textContent = content;
  if (images && images.length) {
    images.forEach(function (url) {
      var img = document.createElement('img');
      img.src = url;
      img.alt = '생성된 이미지';
      bubble.appendChild(img);
    });
  }
  wrap.appendChild(bubble);
  area.appendChild(wrap);
  area.scrollTop = area.scrollHeight;
  return bubble;
}

function hasChatHistory() {
  // 전송 실패 시에도 화면에 남은 말풍글이 있으면 지울 내역이 있는 것으로 본다.
  return state.messages.length > 0 || !!el('chatArea').querySelector('.msg');
}
function renderClearChatBtn() {
  el('clearChatBtn').disabled = state.sending || !!micRec || !hasChatHistory();
}
function resetChat() {
  if (state.chatObjectUrls && state.chatObjectUrls.length) {
    state.chatObjectUrls.forEach(function (u) { try { URL.revokeObjectURL(u); } catch (e) {} });
    state.chatObjectUrls = [];
  }
  state.messages = [];
  state.attachments = [];
  el('chatArea').innerHTML = '<div class="chat-empty" id="chatEmpty"><div class="big"><svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/></svg></div><div>모델을 고르고 메시지를 보내면<br/>선택한 키로 바로 테스트해요</div></div>';
  renderAttachChips();
  renderClearChatBtn();
}

function isIosBrowser() {
  var ua = (typeof navigator !== 'undefined' && navigator.userAgent) || '';
  if (/iPhone|iPad|iPod|CriOS|FxiOS|EdgiOS/i.test(ua)) return true;
  return typeof navigator !== 'undefined' && navigator.platform === 'MacIntel' && (navigator.maxTouchPoints || 0) > 1;
}

function isMobileBrowser() {
  var ua = (typeof navigator !== 'undefined' && navigator.userAgent) || '';
  return isIosBrowser() || /Android|Mobile/i.test(ua);
}

function dataUrlToBlob(dataUrl) {
  if (typeof dataUrl !== 'string' || dataUrl.indexOf('data:') !== 0) return null;
  var comma = dataUrl.indexOf(',');
  if (comma === -1) return null;
  var header = dataUrl.slice(5, comma);
  var mime = header.split(';')[0] || 'application/octet-stream';
  var isBase64 = header.indexOf(';base64') !== -1;
  var raw = dataUrl.slice(comma + 1);
  try {
    if (!isBase64) return new Blob([decodeURIComponent(raw)], { type: mime });
    var bin = atob(raw);
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: mime });
  } catch (e) {
    return null;
  }
}

function buildVideoFile(blob, filename) {
  if (!blob || typeof File !== 'function') return null;
  try {
    return new File([blob], filename, { type: blob.type || 'video/mp4' });
  } catch (e) {
    return null;
  }
}

function canShareVideoFile(file) {
  if (!file || typeof navigator === 'undefined') return false;
  if (typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') return false;
  try {
    return !!navigator.canShare({ files: [file] });
  } catch (e) {
    return false;
  }
}

function buildVideoActionRow(opts) {
  var filename = opts.filename || ('ltx-video-' + Date.now() + '.mp4');
  var blob = opts.blob || null;
  var blobUrl = opts.blobUrl || '';
  var downloadUrl = opts.downloadUrl || '';
  var ios = isIosBrowser();
  var mobile = isMobileBrowser();
  var file = buildVideoFile(blob, filename);
  var shareSupported = canShareVideoFile(file);

  var actions = document.createElement('div');
  actions.className = 'video-actions';

  var dl = document.createElement('a');
  dl.className = 'btn secondary small';
  dl.textContent = 'MP4 저장하기';
  if (ios && downloadUrl) {
    // iOS Safari/Chrome(WKWebView)은 data:/blob: a[download]를 무반응으로 무시하므로
    // 서버의 Content-Disposition: attachment HTTPS URL로 직접 내려받게 한다.
    dl.href = downloadUrl;
  } else if (blobUrl) {
    dl.href = blobUrl;
    dl.download = filename;
  } else if (downloadUrl) {
    dl.href = downloadUrl;
    if (!ios) dl.download = filename;
  } else if (opts.fallbackDataUrl) {
    dl.href = opts.fallbackDataUrl;
    dl.download = filename;
  }
  if (ios && !downloadUrl && shareSupported && file) {
    dl.addEventListener('click', function (ev) {
      ev.preventDefault();
      navigator.share({ files: [file], title: filename }).catch(function (err) {
        if (err && err.name === 'AbortError') return;
        toast('모바일 저장 시트를 열지 못했어요. 영상 플레이어 메뉴에서 저장해 주세요.', true);
      });
    });
  }
  actions.appendChild(dl);

  if (mobile && shareSupported && file) {
    var shareBtn = document.createElement('button');
    shareBtn.type = 'button';
    shareBtn.className = 'btn secondary small';
    shareBtn.textContent = ios ? '사진첩 · 공유' : '공유하기';
    shareBtn.addEventListener('click', function () {
      navigator.share({ files: [file], title: filename }).catch(function (err) {
        if (err && err.name === 'AbortError') return;
        toast('공유 시트를 열지 못했어요. MP4 저장하기를 이용해 주세요.', true);
      });
    });
    actions.appendChild(shareBtn);
  }
  return actions;
}
function clearChat() {
  if (state.sending) return;
  if (micRec) { toast('녹음이 진행 중이에요. 마이크를 다시 눌러 멈춘 뒤 초기화해 주세요.', true); return; }
  if (!hasChatHistory()) { toast('지울 대화 내역이 없어요'); return; }
  if (!confirm('지금까지의 대화를 모두 지울까요?')) return;
  resetChat();
  el('chatInput').focus();
  toast('대화를 초기화했어요');
}

function buildUserContent(text) {
  var parts = [];
  var textExtra = '';
  state.attachments.forEach(function (a) {
    if (a.kind === 'text') textExtra += '\\n\\n[파일: ' + a.name + ']\\n' + a.text;
    else if (a.kind === 'image') parts.push({ type: 'image_url', image_url: { url: a.dataUrl } });
    else if (a.kind === 'audio') parts.push({ type: 'input_audio', input_audio: { data: a.dataUrl.replace(/^data:[^,]+,/, ''), format: a.format || 'mp3' } });
    else if (a.kind === 'video') parts.push({ type: 'video_url', video_url: { url: a.dataUrl } });
  });
  var fullText = text + textExtra;
  if (parts.length === 0) return fullText;
  if (fullText.trim()) parts.push({ type: 'text', text: fullText });
  return parts;
}

function sendChat() {
  if (state.sending) return;
  if (micRec) { toast('녹음이 진행 중이에요. 마이크를 다시 눌러 멈춘 뒤 보내 주세요.', true); return; }
  var key = state.selectedKey;
  var model = currentModel();
  var text = el('chatInput').value.trim();
  if (!key) { toast('키 목록에서 먼저 키를 선택해 주세요.', true); return; }
  if (!model) { toast('선택할 수 있는 모델이 없어요. 모델 목록을 새로고침해 주세요.', true); return; }
  var outputs = model.outputModalities && model.outputModalities.length ? model.outputModalities : ['text'];
  var isImage = outputs.length === 1 && outputs[0] === 'image';
  var isSpeech = outputs.length === 1 && outputs[0] === 'speech';
  var isMusic = outputs.length === 1 && outputs[0] === 'music';
  var isVideo = outputs.length === 1 && outputs[0] === 'video';
  var isTranscription = outputs.length === 1 && outputs[0] === 'transcription';
  var audioAttachment = null;
  var imageAttachment = null;
  if (isTranscription) {
    for (var ai = 0; ai < state.attachments.length; ai++) {
      if (state.attachments[ai].kind === 'audio') { audioAttachment = state.attachments[ai]; break; }
    }
    if (!audioAttachment) { toast('전사할 음성을 마이크로 녹음하거나 오디오 파일을 첨부해 주세요.', true); return; }
  }
  if (isVideo) {
    for (var vi = 0; vi < state.attachments.length; vi++) {
      if (state.attachments[vi].kind === 'image') { imageAttachment = state.attachments[vi]; break; }
    }
    if (state.videoLoop && !imageAttachment) {
      toast('무한 루프(첫=끝 고정)를 쓰려면 먼저 클립 버튼으로 기준 이미지 1장을 첨부해 주세요.', true);
      return;
    }
  }
  if (isMusic && !text) { toast('만들고 싶은 곡의 분위기나 스타일을 설명해 주세요.', true); return; }
  if (isVideo && !text) { toast('만들고 싶은 영상 장면을 설명해 주세요.', true); return; }
  if (!text && state.attachments.length === 0) { toast('보낼 메시지를 입력해 주세요.', true); return; }

  var userContent = buildUserContent(text);
  appendMessage('user', text || '(첨부 파일)');
  state.messages.push({ role: 'user', content: userContent });

  var btn = el('sendBtn');
  state.sending = true;
  renderClearChatBtn();
  btn.disabled = true;
  el('micBtn').disabled = true;
  btn.innerHTML = '<span class="spin"></span>';
  var pendingText = isMusic
    ? '음악을 만드는 중이에요. GPU에서 한 곡을 만들면 20~60초 정도 걸려요…'
    : isVideo && state.videoLoop
      ? '무한 루프 영상을 만드는 중이에요. 첨부 이미지를 첫·끝 프레임에 똑같이 고정해 만들고 있어요 (20~60초)…'
      : isVideo
        ? '영상을 만드는 중이에요. ZeroGPU(1×)에서 영상과 소리를 함께 만들면 보통 20~60초 정도 걸려요…'
        : '답변을 기다리는 중이에요…';
  var pending = appendMessage('assistant', pendingText);

  api('/gateway/test', {
    method: 'POST',
    body: {
      provider: key.provider,
      keyId: key.id || undefined,
      keyHash: key.hash,
      model: model.id,
      messages: state.messages,
      reasoningEffort: state.effort || undefined,
      imageOutput: isImage,
      speechOutput: isSpeech,
      voice: isSpeech ? (state.voice || undefined) : undefined,
      language: isSpeech ? (state.language || undefined) : undefined,
      speechFormat: isSpeech ? state.speechFormat : undefined,
      transcriptionOutput: isTranscription,
      musicOutput: isMusic,
      musicLyrics: isMusic ? (state.musicLyrics || undefined) : undefined,
      musicSeconds: isMusic ? (Number(state.musicSeconds) || undefined) : undefined,
      videoOutput: isVideo,
      videoSeconds: isVideo ? (Number(state.videoSeconds) || undefined) : undefined,
      videoAspectRatio: isVideo ? state.videoAspectRatio : undefined,
      videoQuality: isVideo ? state.videoQuality : undefined,
      videoEnhancePrompt: isVideo ? !!state.videoEnhancePrompt : undefined,
      videoLoop: isVideo ? !!state.videoLoop : undefined,
      videoImage: isVideo && imageAttachment ? imageAttachment.dataUrl : undefined,
      audio: audioAttachment ? { dataUrl: audioAttachment.dataUrl, format: audioAttachment.format, name: audioAttachment.name } : undefined
    }
  }).then(function (res) {
    if (res.video) {
      pending.textContent = '';
      var vm = res.videoMeta || null;
      if (vm) {
        var vMetaWrap = document.createElement('div');
        vMetaWrap.className = 'music-result-meta';
        var vTitle = document.createElement('div');
        vTitle.className = 'music-result-title';
        var modeLabel = vm.mode === 'loop'
          ? '무한 루프 · 첫=끝 고정'
          : vm.mode === 'flf'
            ? '첫→끝 프레임'
            : vm.mode === 'i2v'
              ? '이미지→영상'
              : '텍스트→영상';
        vTitle.textContent = '영상을 만들었어요 · ' + vm.seconds + '초 · ' + vm.width + '×' + vm.height + ' (' + modeLabel + ')';
        vMetaWrap.appendChild(vTitle);

        var vSub = document.createElement('div');
        vSub.className = 'music-result-sub';
        var vSubParts = [vm.model];
        var vGpu = vm.gpuUsage;
        if (vGpu) {
          if (vGpu.usedSeconds != null) vSubParts.push('GPU ' + fmtGpuSeconds(vGpu.usedSeconds) + ' 사용');
          if (vGpu.remainingSeconds != null) {
            vSubParts.push('남은 GPU ' + fmtGpuSeconds(vGpu.remainingSeconds) + (vGpu.baseSeconds != null ? ' / ' + fmtGpuSeconds(vGpu.baseSeconds) : ''));
          }
        }
        if (vm.seed != null) vSubParts.push('seed ' + vm.seed);
        vSub.textContent = vSubParts.join(' · ');
        vMetaWrap.appendChild(vSub);
        if (vm.mode === 'loop') {
          var vLoopNote = document.createElement('div');
          vLoopNote.className = 'music-result-note';
          vLoopNote.textContent = '반복 재생이 켜져 있어요. 재생해서 첫·끝 이음새를 바로 확인해 보세요.';
          vMetaWrap.appendChild(vLoopNote);
        }
        pending.appendChild(vMetaWrap);
        if (vGpu) applyLocalHfQuotaUpdate(vGpu);
      }
      var vBlob = dataUrlToBlob(res.video);
      var vBlobUrl = vBlob ? URL.createObjectURL(vBlob) : '';
      if (vBlobUrl) state.chatObjectUrls.push(vBlobUrl);
      var vPlayer = document.createElement('video');
      vPlayer.controls = true;
      vPlayer.playsInline = true;
      vPlayer.preload = 'metadata';
      if (vm && (vm.loop || vm.mode === 'loop')) vPlayer.loop = true;
      vPlayer.src = vBlobUrl || res.video;
      pending.appendChild(vPlayer);
      var vFilename = res.videoFilename || ('ltx-video-' + (vm && vm.seed != null ? vm.seed : Date.now()) + '.mp4');
      pending.appendChild(buildVideoActionRow({
        blob: vBlob,
        blobUrl: vBlobUrl,
        downloadUrl: res.videoDownloadUrl || '',
        fallbackDataUrl: res.video,
        filename: vFilename
      }));
      state.messages.push({ role: 'assistant', content: '(영상을 만들었어요)' });
    } else if (res.audio) {
      pending.textContent = '';
      if (res.music) {
        var metaWrap = document.createElement('div');
        metaWrap.className = 'music-result-meta';
        var title = document.createElement('div');
        title.className = 'music-result-title';
        var actualSec = res.music.actualSeconds;
        var reqSec = res.music.requestedSeconds != null ? res.music.requestedSeconds : res.music.seconds;
        if (actualSec != null && reqSec != null && actualSec !== reqSec) {
          title.textContent = '음악을 만들었어요 · 실제 ' + fmtClockSec(actualSec) + ' (' + actualSec + '초) / 요청 ' + fmtClockSec(reqSec) + ' (' + reqSec + '초)';
        } else {
          var shownSec = actualSec != null ? actualSec : res.music.seconds;
          title.textContent = '음악을 만들었어요 (' + fmtClockSec(shownSec) + ' · ' + shownSec + '초 · ' + res.music.model + ')';
        }
        metaWrap.appendChild(title);

        var sub = document.createElement('div');
        sub.className = 'music-result-sub';
        var subParts = [res.music.model];
        var gpu = res.music.gpuUsage;
        if (gpu) {
          if (gpu.usedSeconds != null) subParts.push('GPU ' + fmtGpuSeconds(gpu.usedSeconds) + ' 사용');
          if (gpu.remainingSeconds != null) {
            subParts.push('남은 GPU ' + fmtGpuSeconds(gpu.remainingSeconds) + (gpu.baseSeconds != null ? ' / ' + fmtGpuSeconds(gpu.baseSeconds) : ''));
          }
        }
        if (res.music.seed != null) subParts.push('seed ' + res.music.seed);
        sub.textContent = subParts.join(' · ');
        metaWrap.appendChild(sub);

        if (actualSec != null && reqSec != null && actualSec < reqSec - 10) {
          var note = document.createElement('div');
          note.className = 'music-result-note';
          note.textContent = '모델이 곡을 자연스럽게 마무리해 요청한 최대 길이보다 짧게 끝났어요.';
          metaWrap.appendChild(note);
        }
        pending.appendChild(metaWrap);
        if (gpu) applyLocalHfQuotaUpdate(gpu);
      }
      var player = document.createElement('audio');
      player.controls = true;
      player.src = res.audio;
      pending.appendChild(player);
      state.messages.push({ role: 'assistant', content: res.music ? '(음악을 만들었어요)' : '(음성을 만들었어요)' });
    } else if (res.images && res.images.length) {
      pending.textContent = '';
      res.images.forEach(function (url) {
        var img = document.createElement('img');
        img.src = url; img.alt = '생성된 이미지';
        pending.appendChild(img);
      });
      state.messages.push({ role: 'assistant', content: '(이미지를 만들었어요)' });
    } else {
      var content = res.content || '(빈 응답이에요)';
      pending.textContent = content;
      state.messages.push({ role: 'assistant', content: content });
    }
  }).catch(function (e) {
    pending.textContent = '요청에 실패했어요. ' + e.message;
    state.messages.pop();
    if (isMusic || isVideo) loadHfQuotas(true);
  }).then(function () {
    state.sending = false;
    btn.disabled = false;
    btn.innerHTML = SEND_ICON;
    state.attachments = [];
    el('chatInput').value = '';
    resizeChatInput();
    renderAttachChips();
    renderAttachState();
    renderClearChatBtn();
  });
}

function loadKeys() {
  return api('/gateway/keys').then(function (res) {
    state.keysLoadFailed = false;
    // UI가 모르는 예전 제공사 키는 무시해 기본 선택·모델 조회에 끼지 않게 한다.
    state.keys = (res.keys || []).filter(function (k) {
      return PROVIDERS.some(function (p) { return p.id === k.provider; });
    });
    if (!res.supabaseConfigured) {
      toast('아직 DB 키 저장소가 없어요. migration SQL을 적용한 뒤 키를 등록해 주세요.', false);
    }
    if (!state.selectedKey && state.keys.length) {
      var first = state.keys[0];
      state.selectedKey = first;
    } else if (state.selectedKey) {
      // 키 값을 바꾼 경우 해시·마스킹이 달라지므로 id를 먼저 보고, 없으면 해시로 찾는다.
      var byId = null;
      if (state.selectedKey.id) {
        for (var i = 0; i < state.keys.length; i++) {
          if (state.keys[i].id === state.selectedKey.id) { byId = state.keys[i]; break; }
        }
      }
      var found = byId || findKey(state.selectedKey.provider, state.selectedKey.hash, state.selectedKey.masked);
      state.selectedKey = found || state.keys[0] || null;
    }
    renderProviders();
    renderContext();
    loadModels(false);
    loadHfQuotas(false);
    return true;
  }).catch(function (e) {
    state.keysLoadFailed = true;
    // 실패해도 사이드바 구조는 항상 그려서 화면이 멈춘 것처럼 보이지 않게 한다.
    renderProviders();
    renderContext();
    // 시크릿 없는 읽기 전용 조회는 성공하므로, 여기서 401이 오면 저장된 시크릿이 틀린 경우뿐이다.
    // 시크릿이 없을 때의 401은 첫 화면에서 토스트 없이 조용히 넘어간다.
    if (e.status === 401 && !hasCredential()) return false;
    toast(e.message, true);
    return false;
  });
}

function loadMatrix() {
  return fetch('/v1/models/key-matrix').then(function (r) { return r.json(); }).then(function (json) {
    state.matrix = {};
    (json.providers || []).forEach(function (block) {
      (block.rows || []).forEach(function (row) {
        state.matrix[row.provider + ':' + row.keyHash] = row;
      });
    });
    renderProviders();
    syncKeyPickerLabel(state.selectedKey);
  }).catch(function () { /* 상태 조회 실패는 조용히 넘어가요 */ });
}

function loadModels(forceRefresh) {
  var key = state.selectedKey;
  if (!key || !PROVIDERS.some(function (p) { return p.id === key.provider; })) {
    state.models = [];
    renderModels();
    return Promise.resolve();
  }
  var path =
    '/gateway/models?provider=' + encodeURIComponent(key.provider) +
    '&keyHash=' + encodeURIComponent(key.hash) +
    (forceRefresh ? '&refresh=1' : '');
  return api(path).then(function (res) {
    state.models = sortModelsByIntelligence(res.models || []);
    state.modelId = null;
    renderModels();
  }).catch(function (e) {
    state.models = [];
    renderModels();
    if (e.status !== 401 || hasCredential()) toast(e.message || '모델 목록을 불러오지 못했어요.', true);
  });
}

function addKey(provider) {
  var aliasEl = el('alias-' + provider);
  var keyEl = el('newkey-' + provider);
  var apiKey = keyEl.value.trim();
  if (!apiKey) { toast('API 키를 붙여넣어 주세요.', true); return; }
  api('/gateway/keys', { method: 'POST', body: { provider: provider, alias: aliasEl.value.trim() || undefined, apiKey: apiKey } })
    .then(function () {
      keyEl.value = ''; aliasEl.value = '';
      toast('키를 저장했어요');
      return loadKeys().then(function () { return loadMatrix(); });
    })
    .then(function () {
      // 다시 렌더링된 뒤에도 폼이 열려 있으면 키 입력란에 포커스를 돌려 연속 추가를 잇는다.
      var nextKeyEl = el('newkey-' + provider);
      if (nextKeyEl) nextKeyEl.focus();
    })
    .catch(function (e) { toast(e.message, true); });
}

function saveKeyEdit(id) {
  var host = el('providerList');
  var aliasInput = host.querySelector('[data-edit-alias="' + id + '"]');
  var apiKeyInput = host.querySelector('[data-edit-apikey="' + id + '"]');
  if (!aliasInput) return;
  var alias = aliasInput.value;
  var apiKey = apiKeyInput ? apiKeyInput.value.trim() : '';
  if (apiKey && apiKey.length < 8) {
    toast('새 키가 너무 짧아요. 전체 키를 붙여넣어 주세요.', true);
    return;
  }
  var body = { alias: alias };
  if (apiKey) body.apiKey = apiKey;
  api('/gateway/keys/' + encodeURIComponent(id), { method: 'PATCH', body: body })
    .then(function () {
      state.editingKeyId = null;
      toast(apiKey ? '키와 별칭을 바꿨어요' : '별칭을 바꿨어요');
      return loadKeys().then(function () { return loadMatrix(); });
    })
    .catch(function (e) {
      // 입력 패널은 그대로 열어 두고 메시지만 띄워서 다시 고칠 수 있게 한다.
      toast(e.message, true);
    });
}

function deleteKey(id) {
  if (!confirm('이 키를 삭제할까요?')) return;
  api('/gateway/keys/' + encodeURIComponent(id), { method: 'DELETE' })
    .then(function () {
      toast('키를 삭제했어요');
      return loadKeys().then(function () { return loadMatrix(); });
    })
    .catch(function (e) { toast(e.message, true); });
}

function fmtTime(iso) {
  var d = new Date(iso);
  if (isNaN(d.getTime())) return String(iso || '');
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
}
function fmtLatency(ms) {
  if (ms == null) return '-';
  if (ms < 1000) return ms + 'ms';
  return (ms / 1000).toFixed(1) + '초';
}

var expandedLog = null;
function loadLogs() {
  var provider = el('logProvider').value;
  var status = el('logStatus').value;
  var q = el('logQuery').value.trim();
  var params = '?limit=150&provider=' + encodeURIComponent(provider) + '&status=' + encodeURIComponent(status) + (el('logIncludeAuth').checked ? '&includeAuth=1' : '') + (q ? '&q=' + encodeURIComponent(q) : '');
  api('/gateway/logs' + params).then(function (res) {
    var logs = res.logs || [];
    var baseHint = res.source === 'supabase' ? 'Supabase에 저장된 로그예요' : '최근 요청만 메모리에서 보여드려요 (이 서버 인스턴스 기준)';
    el('logSourceHint').textContent = el('logIncludeAuth').checked ? baseHint : baseHint + ' · 인증 실패(401)는 숨겨요';
    el('logEmpty').style.display = logs.length ? 'none' : 'block';
    var html = '';
    logs.forEach(function (log, idx) {
      var ok = log.status === 'success';
      var aliasText = log.key_alias || (log.key_hash ? '…' + log.key_hash : '-');
      html += '<tr class="data" data-log-idx="' + idx + '">';
      html += '<td style="white-space:nowrap">' + esc(fmtTime(log.ts)) + '</td>';
      html += '<td>' + esc(providerLabel(log.provider || '')) + '</td>';
      html += '<td>' + esc(log.model_id || '-') + '</td>';
      html += '<td>' + esc(aliasText) + '</td>';
      html += '<td><span class="badge ' + (ok ? 'green' : 'red') + '">' + (ok ? '성공' : '실패') + '</span></td>';
      html += '<td>' + (log.http_status == null ? '-' : esc(log.http_status)) + '</td>';
      html += '<td>' + esc(log.category || '-') + '</td>';
      html += '<td style="white-space:nowrap">' + esc(fmtLatency(log.latency_ms)) + '</td>';
      html += '</tr>';
      if (expandedLog === idx) {
        html += '<tr class="detail"><td colspan="8">';
        html += '제공자: ' + esc(log.provider || '-') + ' · 모델: ' + esc(log.model_id || '-') + ' · 출처: ' + esc(log.source || '-') + ' · 키 해시: ' + esc(log.key_hash || '-');
        if (log.detail) html += '<br/>상세: ' + esc(log.detail);
        html += '</td></tr>';
      }
    });
    el('logRows').innerHTML = html;
    el('logRows').querySelectorAll('[data-log-idx]').forEach(function (row) {
      row.addEventListener('click', function () {
        var idx = Number(row.getAttribute('data-log-idx'));
        expandedLog = expandedLog === idx ? null : idx;
        loadLogs();
      });
    });
  }).catch(function (e) { toast(e.message, true); });
}

var API_ENDPOINTS = [
  { id: 'chat', group: 'LLM API', method: 'POST', path: '/v1/chat/completions', title: '채팅 완성', desc: 'OpenAI 호환 채팅 완성 API예요. tools와 stream도 본문에서 바로 테스트할 수 있어요.', auth: true, params: [], body: { model: 'gemini-3.5-flash-lite', messages: [{ role: 'user', content: '안녕이라고 답해줘' }], stream: false } },
  { id: 'images-generations', group: 'LLM API', method: 'POST', path: '/v1/images/generations', title: '이미지 생성 (OpenAI 표준)', desc: 'OpenAI 표준 이미지 생성 API예요. size/response_format을 쓰며 기본 모델이 없어 model 명시가 필요할 수 있어요.', auth: true, params: [], body: { prompt: '파란 배경의 고양이 일러스트', size: '1024x1024', n: 1, response_format: 'b64_json' } },
  { id: 'images', group: 'LLM API', method: 'POST', path: '/v1/images', title: '이미지 생성 (레거시)', desc: '텍스트→이미지 생성 API예요. 결과는 data URL로 반환돼요.', auth: true, params: [], body: { prompt: '파란 배경의 고양이 일러스트', aspect_ratio: '1:1', n: 1 } },
  { id: 'messages', group: 'LLM API', method: 'POST', path: '/v1/messages', title: '메시지 (Anthropic 표준)', desc: 'Claude Messages API 표준이에요. x-api-key 또는 Bearer 인증을 받고 stream도 변환해 줘요.', auth: true, params: [], body: { model: 'gemini-3.5-flash-lite', max_tokens: 1024, messages: [{ role: 'user', content: '안녕이라고 답해줘' }], stream: false } },
  { id: 'audio-speech', group: 'LLM API', method: 'POST', path: '/v1/audio/speech', title: '음성 합성', desc: 'OpenAI 표준 TTS 엔드포인트예요. model이 없으면 무료 TTS 모델을 자동 선택하고 오디오 바이트를 반환해요. 음성은 아래 선택기나 본문 voice로 골라요.', auth: true, params: [], body: { model: 'fish-audio/s3-pro:free', input: '안녕하세요', response_format: 'mp3' } },
  { id: 'audio-music', group: 'LLM API', method: 'POST', path: '/v1/audio/music', title: '음악 생성', desc: 'Hugging Face ZeroGPU Space(ACE-Music V1 Flash)로 음악을 만들어요. 등록된 Hugging Face 키 중 남은 GPU 시간이 가장 긴 키를 자동으로 골라 실행해요. 기본은 mp3 오디오 바이트, response_format=json이면 data URL JSON을 돌려줘요.', auth: true, params: [], body: { model: 'huggingface/ace-music-v1-flash', prompt: '잔잔한 새벽 카페에서 흐르는 따뜻한 어쿠스틱 피아노', lyrics: '', seconds: 60, response_format: 'mp3' } },
  { id: 'audio-music-quota', group: 'LLM API', method: 'GET', path: '/v1/audio/music/quota', title: '음악 ZeroGPU 잔여량', desc: '등록된 Hugging Face 키별 ZeroGPU 남은 GPU 시간(초)·사용량·초기화 시각과 자동 선택 1순위 키를 조회해요.', auth: true, params: [{ name: 'refresh', kind: 'query', label: 'refresh', placeholder: '1이면 캐시 무시하고 최신 조회', def: '' }] },
  { id: 'videos-generations', group: 'LLM API', method: 'POST', path: '/v1/videos/generations', title: '영상 생성 (LTX-2.3 1× 저차감)', desc: 'Hugging Face ZeroGPU Space(Lightricks LTX-2.3 Distilled 22B · 1× 표준 슬롯)로 동기화 오디오가 포함된 영상을 만들어요. 기본은 768×512 저차감 mp4 바이트(3초, 1~10초)를 반환하고, image + loop=true를 보내면 첨부 이미지를 첫·끝 프레임에 고정한 무한 반복 루프 영상을 만들어요.', auth: true, params: [], body: { model: 'huggingface/ltx-2.3-distilled', prompt: 'Golden sunlight streaming through a cozy forest cabin window, gentle steam rising from a warm cup of tea, soft breeze moving the curtains', seconds: 3, aspect_ratio: '16:9', quality: 'standard', loop: false, enhance_prompt: false, response_format: 'mp4' } },
  { id: 'videos-quota', group: 'LLM API', method: 'GET', path: '/v1/videos/quota', title: '영상 ZeroGPU 잔여량', desc: '영상 생성에 쓰이는 Hugging Face 키별 ZeroGPU 남은 GPU 시간(초)·사용량·초기화 시각과 자동 선택 1순위 키를 조회해요.', auth: true, params: [{ name: 'refresh', kind: 'query', label: 'refresh', placeholder: '1이면 캐시 무시하고 최신 조회', def: '' }] },
  { id: 'audio-voices', group: 'LLM API', method: 'GET', path: '/v1/audio/speech/models', title: '음성 목록', desc: '모델이 쓸 수 있는 음성(voice)·언어와 응답 형식을 조회해요. model 쿼리가 필요해요.', auth: true, params: [{ name: 'model', kind: 'query', label: 'model', placeholder: 'heygen/heygen-voice-1-turbo:free', def: 'heygen/heygen-voice-1-turbo:free' }] },
  { id: 'audio-transcriptions', group: 'LLM API', method: 'POST', path: '/v1/audio/transcriptions', title: '음성 전사', desc: 'OpenAI 표준 STT 엔드포인트예요. multipart(file, model)로 보내고 model이 없으면 무료 전사 모델을 자동 선택해요.', auth: true, params: [], body: { model: 'fish-audio/transcribe-2-pro:free' } },
  { id: 'health', group: '공개 API', method: 'GET', path: '/health', title: '헬스 체크', desc: '게이트웨이 상태와 제공사별 키 유무를 확인해요.', auth: false, params: [] },
  { id: 'models', group: '공개 API', method: 'GET', path: '/v1/models', title: '모델 목록', desc: '게이트웨이가 노출하는 모델 목록을 반환해요.', auth: false, params: [{ name: 'refresh', kind: 'query', label: 'refresh', placeholder: '1이면 캐시 갱신', def: '' }] },
  { id: 'models-status', group: '공개 API', method: 'GET', path: '/v1/models/status', title: '모델 상태', desc: '모델 정책·모달리티 집계예요. scope=all이면 전체 출력을 포함해요.', auth: false, params: [{ name: 'refresh', kind: 'query', label: 'refresh', placeholder: '1이면 캐시 갱신', def: '' }, { name: 'scope', kind: 'query', label: 'scope', placeholder: 'all', def: '' }] },
  { id: 'models-key-matrix', group: '공개 API', method: 'GET', path: '/v1/models/key-matrix', title: '키×모델 상태', desc: '제공자별 키가 각 모델을 지금 쓸 수 있는지 보여줘요.', auth: false, params: [{ name: 'provider', kind: 'query', label: 'provider', placeholder: 'openrouter|kilo|gemini|orcarouter|vaaya|sandbase|tokenharbor|moonmath|xkiro', def: 'gemini' }, { name: 'modelLimit', kind: 'query', label: 'modelLimit', placeholder: '12', def: '12' }] },
  { id: 'opencode-config', group: '공개 API', method: 'GET', path: '/v1/models/opencode-config', title: 'OpenCode 설정 생성', desc: 'opencode.json에 병합할 providers 조각을 만들어줘요.', auth: false, params: [{ name: 'baseUrl', kind: 'query', label: 'baseUrl', placeholder: '비워두면 현재 주소 사용', def: '' }, { name: 'refresh', kind: 'query', label: 'refresh', placeholder: '1이면 캐시 갱신', def: '' }] },
  { id: 'vscode-config', group: '공개 API', method: 'GET', path: '/v1/models/vscode-config', title: 'VS Code 설정 생성', desc: 'chatLanguageModels.json용 Custom Endpoint 배열을 만들어줘요.', auth: false, params: [{ name: 'baseUrl', kind: 'query', label: 'baseUrl', placeholder: '비워두면 현재 주소 사용', def: '' }, { name: 'apiKeyInput', kind: 'query', label: 'apiKeyInput', placeholder: 'chat.lm.secret.기존ID', def: '' }, { name: 'refresh', kind: 'query', label: 'refresh', placeholder: '1이면 캐시 갱신', def: '' }] },
  { id: 'debug-keys', group: '게이트웨이 관리', method: 'GET', path: '/debug/keys', title: '키 인플라이트 현황', desc: '각 제공사 키별 처리 중인 요청 수를 보여줘요.', auth: true, params: [] },
  { id: 'debug-cooldown', group: '게이트웨이 관리', method: 'GET', path: '/debug/cooldown', title: '쿨다운 현황', desc: '지금 쿨다운 중인 키와 모델을 보여줘요.', auth: true, params: [] },
  { id: 'debug-quota', group: '게이트웨이 관리', method: 'GET', path: '/debug/quota', title: '일일 소진 현황', desc: '일일 한도가 소진된 키를 보여줘요.', auth: true, params: [] },
  { id: 'gw-keys', group: '게이트웨이 관리', method: 'GET', path: '/gateway/keys', title: '등록 키 목록', desc: 'DB에 등록된 키 목록을 반환해요. 키 원문은 응답에 싣지 않고 마스킹·해시만 내려줘요.', auth: true, params: [] },
  { id: 'gw-key-reveal', group: '게이트웨이 관리', method: 'POST', path: '/gateway/keys/:id/reveal', title: '키 원문 단건 조회', desc: '복사 버튼이 쓰는 단건 조회예요. 게이트웨이 시크릿이 필요하고 키 한 개만 반환해요.', auth: true, params: [{ name: 'id', kind: 'path', label: 'id', placeholder: '키 ID', def: '' }], body: {} },
  { id: 'gw-models', group: '게이트웨이 관리', method: 'GET', path: '/gateway/models', title: '제공자별 모델 목록', desc: '선택한 키로 조회한 제공사 실제 모델 목록이에요.', auth: true, params: [{ name: 'provider', kind: 'query', label: 'provider', placeholder: 'openrouter|kilo|gemini|orcarouter|vaaya|sandbase|tokenharbor|moonmath|xkiro', def: 'gemini' }, { name: 'keyHash', kind: 'query', label: 'keyHash', placeholder: '키 해시(뒤 8자)', def: '' }, { name: 'refresh', kind: 'query', label: 'refresh', placeholder: '1이면 캐시 갱신', def: '' }] },
  { id: 'gw-logs', group: '게이트웨이 관리', method: 'GET', path: '/gateway/logs', title: '요청 로그', desc: '최근 게이트웨이 요청 로그를 조회해요. 인증 실패(401)는 기본으로 숨겨요.', auth: true, params: [{ name: 'provider', kind: 'query', label: 'provider', placeholder: 'all', def: '' }, { name: 'status', kind: 'query', label: 'status', placeholder: 'success|failure', def: '' }, { name: 'q', kind: 'query', label: 'q', placeholder: '모델·별칭·해시 검색', def: '' }, { name: 'includeAuth', kind: 'query', label: 'includeAuth', placeholder: '1이면 인증 실패(401) 포함', def: '' }, { name: 'limit', kind: 'query', label: 'limit', placeholder: '100', def: '100' }] },
  { id: 'gw-test', group: '게이트웨이 관리', method: 'POST', path: '/gateway/test', title: '키·모델 테스트', desc: '키 테스트 탭이 내부적으로 쓰는 API예요. keyId나 keyHash를 본문에 채워 주세요.', auth: true, params: [], body: { provider: 'gemini', model: 'gemini-3.5-flash-lite', keyId: '', keyHash: '', messages: [{ role: 'user', content: '안녕' }] } },
];

function apiEpById(id) {
  for (var i = 0; i < API_ENDPOINTS.length; i++) if (API_ENDPOINTS[i].id === id) return API_ENDPOINTS[i];
  return API_ENDPOINTS[0];
}

function renderApiEndpoints() {
  var host = el('apiEndpointList');
  if (!host) return;
  var html =
    '<div class="sheet-bar mobile-only">' +
    '<div class="sheet-handle" aria-hidden="true"></div>' +
    '<div class="sheet-bar-row"><strong class="sheet-title">엔드포인트 선택</strong><button type="button" class="btn secondary small" data-close-api-sheet="1">닫기</button></div>' +
    '</div><div class="api-list-items">';
  var lastGroup = '';
  API_ENDPOINTS.forEach(function (ep) {
    if (ep.group !== lastGroup) {
      lastGroup = ep.group;
      html += '<div class="api-group">' + esc(ep.group) + '</div>';
    }
    html += '<button type="button" class="api-ep' + (ep.id === state.apiEpId ? ' sel' : '') + '" data-api-ep="' + esc(ep.id) + '">'
      + '<span class="m-badge ' + (ep.method === 'GET' ? 'm-get' : 'm-post') + '">' + esc(ep.method) + '</span>'
      + '<span class="path">' + esc(ep.path) + '</span></button>';
  });
  html += '</div>';
  host.innerHTML = html;
  var closeApiBtn = host.querySelector('[data-close-api-sheet]');
  if (closeApiBtn) closeApiBtn.addEventListener('click', closeApiSheet);
  host.querySelectorAll('[data-api-ep]').forEach(function (btn) {
    btn.addEventListener('click', function () { selectApiEndpoint(this.getAttribute('data-api-ep')); });
  });
}

function apiParamValue(ep, name) {
  var input = el('api-param-' + name);
  return input ? input.value.trim() : '';
}

function buildApiPath(ep) {
  var path = ep.path;
  (ep.params || []).forEach(function (p) {
    if (p.kind !== 'path') return;
    var v = apiParamValue(ep, p.name) || p.def || '';
    path = path.replace(':' + p.name, encodeURIComponent(v));
  });
  var qs = [];
  (ep.params || []).forEach(function (p) {
    if (p.kind !== 'query') return;
    var v = apiParamValue(ep, p.name);
    if (v !== '') qs.push(encodeURIComponent(p.name) + '=' + encodeURIComponent(v));
  });
  return qs.length ? path + '?' + qs.join('&') : path;
}

function updateApiBodyState() {
  var ep = apiEpById(state.apiEpId);
  var stateEl = el('apiBodyState');
  if (!stateEl) return;
  if (ep.method === 'GET') { stateEl.textContent = ''; return; }
  var text = el('apiBody').value.trim();
  if (!text) { stateEl.textContent = '본문이 비어 있어요'; stateEl.style.color = 'var(--red)'; return; }
  try {
    JSON.parse(text);
    stateEl.textContent = 'JSON 형식이 맞아요';
    stateEl.style.color = 'var(--green)';
  } catch (e) {
    stateEl.textContent = 'JSON 형식이 맞지 않아요: ' + e.message;
    stateEl.style.color = 'var(--red)';
  }
}

function parseApiBody() {
  try {
    var parsed = JSON.parse(el('apiBody').value);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch (e) {
    return null;
  }
}

function syncApiBodyField(patch) {
  var body = parseApiBody();
  if (!body) return null;
  Object.keys(patch).forEach(function (k) {
    if (patch[k] == null || patch[k] === '') delete body[k];
    else body[k] = patch[k];
  });
  el('apiBody').value = JSON.stringify(body, null, 2);
  updateApiBodyState();
  return body;
}

// 원본 PCM은 <audio>가 재생하지 못하므로 WAV 헤더를 씌워 Blob으로 만든다.
function pcmBlobToWav(blob, sampleRate) {
  return blob.arrayBuffer().then(function (buf) {
    var pcm = new Uint8Array(buf);
    var out = new ArrayBuffer(44 + pcm.byteLength);
    var dv = new DataView(out);
    function writeStr(off, s) { for (var i = 0; i < s.length; i++) dv.setUint8(off + i, s.charCodeAt(i)); }
    writeStr(0, 'RIFF');
    dv.setUint32(4, 36 + pcm.byteLength, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    dv.setUint32(16, 16, true);
    dv.setUint16(20, 1, true);
    dv.setUint16(22, 1, true);
    dv.setUint32(24, sampleRate, true);
    dv.setUint32(28, sampleRate * 2, true);
    dv.setUint16(32, 2, true);
    dv.setUint16(34, 16, true);
    writeStr(36, 'data');
    dv.setUint32(40, pcm.byteLength, true);
    new Uint8Array(out, 44).set(pcm);
    return new Blob([out], { type: 'audio/wav' });
  });
}

function clearApiAudio() {
  var wrap = el('apiAudioWrap');
  if (wrap) { wrap.innerHTML = ''; wrap.style.display = 'none'; }
  if (state.apiAudioUrl) { URL.revokeObjectURL(state.apiAudioUrl); state.apiAudioUrl = null; }
}

function renderApiVoiceControls(cat, curVoice, curLang) {
  var select = el('apiVoiceSelect');
  var input = el('apiVoiceInput');
  var hint = el('apiVoiceHint');
  var langRow = el('apiLangRow');
  var langSelect = el('apiLangSelect');
  var formats = cat && cat.response_formats && cat.response_formats.length ? cat.response_formats : [];
  if (langRow && langSelect) {
    if (cat && cat.language_option) {
      langRow.style.display = '';
      langSelect.innerHTML = languageOptionsHtml(curLang || '', cat.languages || []);
      langSelect.value = curLang || '';
    } else {
      langRow.style.display = 'none';
    }
  }
  var langNote = cat && cat.language_option ? ' 언어도 고를 수 있어요.' : '';
  if (cat && cat.voice_type === 'enum' && cat.voices && cat.voices.length) {
    select.style.display = '';
    input.style.display = 'none';
    var html = '<option value="">모델 기본 음성</option>';
    cat.voices.forEach(function (v) {
      html += '<option value="' + esc(v) + '"' + (v === curVoice ? ' selected' : '') + '>' + esc(v) + '</option>';
    });
    if (curVoice && cat.voices.indexOf(curVoice) === -1) {
      html += '<option value="' + esc(curVoice) + '" selected>' + esc(curVoice) + ' (본문에 직접 입력됨)</option>';
    }
    select.innerHTML = html;
    select.value = curVoice || '';
    hint.textContent = '이 모델의 음성 목록이에요.' + (formats.length ? ' 응답 형식은 ' + formats.join(', ') + '만 지원해요.' : '') + ' 기본값을 쓰려면 비워두세요.' + langNote;
  } else {
    select.style.display = 'none';
    input.style.display = '';
    input.value = curVoice || '';
    hint.textContent = '이 모델은 정해진 음성 목록이 없어요. 음성 ID를 직접 입력해 주세요.' + (formats.length ? ' 응답 형식은 ' + formats.join(', ') + '만 지원해요.' : '') + ' 비워두면 기본 음성이에요.' + langNote;
  }
}

function loadApiVoices(force) {
  var wrap = el('apiVoiceWrap');
  if (!wrap) return;
  if (state.apiEpId !== 'audio-speech') { wrap.style.display = 'none'; return; }
  wrap.style.display = '';
  var body = parseApiBody();
  var model = body && typeof body.model === 'string' ? body.model.trim() : '';
  var hint = el('apiVoiceHint');
  if (!model) {
    state.apiVoiceModel = null;
    var langRow0 = el('apiLangRow');
    if (langRow0) langRow0.style.display = 'none';
    el('apiVoiceSelect').style.display = 'none';
    el('apiVoiceInput').style.display = '';
    el('apiVoiceInput').value = body && typeof body.voice === 'string' ? body.voice : '';
    hint.textContent = '본문에 model을 입력하면 그 모델의 음성 목록을 불러와요.';
    return;
  }
  if (!force && state.apiVoiceModel === model) return;
  state.apiVoiceModel = model;
  var seq = state.apiVoiceSeq = (state.apiVoiceSeq || 0) + 1;
  hint.textContent = '음성 목록을 불러오는 중이에요…';
  fetchVoiceCatalog(model).then(function (cat) {
    if (seq !== state.apiVoiceSeq || state.apiEpId !== 'audio-speech') return;
    var cur = parseApiBody();
    var curVoice = cur && typeof cur.voice === 'string' ? cur.voice : '';
    var curLang = cur && typeof cur.language === 'string' ? cur.language : '';
    var formats = cat.response_formats && cat.response_formats.length ? cat.response_formats : [];
    var patchedFormat = false;
    if (formats.length && (!cur || formats.indexOf(cur.response_format) === -1)) {
      var synced = syncApiBodyField({ response_format: formats[0] });
      patchedFormat = !!synced;
      if (synced && typeof synced.voice === 'string') curVoice = synced.voice;
      if (synced && typeof synced.language === 'string') curLang = synced.language;
    }
    renderApiVoiceControls(cat, curVoice, curLang);
    if (patchedFormat) hint.textContent += ' 본문 response_format을 지원 형식으로 맞췄어요.';
  }).catch(function () {
    if (seq !== state.apiVoiceSeq || state.apiEpId !== 'audio-speech') return;
    var cur = parseApiBody();
    var langRow1 = el('apiLangRow');
    if (langRow1) langRow1.style.display = 'none';
    el('apiVoiceSelect').style.display = 'none';
    el('apiVoiceInput').style.display = '';
    el('apiVoiceInput').value = cur && typeof cur.voice === 'string' ? cur.voice : '';
    hint.textContent = '음성 목록을 가져오지 못했어요. 음성 ID를 직접 입력하거나 본문에 voice를 써 주세요.';
  });
}

var apiVoiceTimer = null;
function onApiBodyInput() {
  updateApiBodyState();
  if (state.apiEpId !== 'audio-speech') return;
  clearTimeout(apiVoiceTimer);
  apiVoiceTimer = setTimeout(function () { loadApiVoices(false); }, 600);
}

/* 응답 표 보기: data/models 같은 배열이 든 JSON은 행·열이 있는 표로도 보여줘요. */
function apiRespRows(parsed) {
  function objectRows(value) {
    if (!Array.isArray(value)) return null;
    var rows = value.filter(function (row) {
      return row && typeof row === 'object' && !Array.isArray(row);
    });
    return rows.length ? rows : null;
  }
  if (Array.isArray(parsed)) {
    var top = objectRows(parsed);
    return top ? { rows: top, sourceKey: null } : null;
  }
  if (!parsed || typeof parsed !== 'object') return null;
  var preferred = ['data', 'models', 'items', 'results'];
  for (var i = 0; i < preferred.length; i++) {
    var preferredRows = objectRows(parsed[preferred[i]]);
    if (preferredRows) return { rows: preferredRows, sourceKey: preferred[i] };
  }
  for (var key in parsed) {
    var found = objectRows(parsed[key]);
    if (found) return { rows: found, sourceKey: key };
  }
  return null;
}

function apiCellText(value) {
  if (value === null || value === undefined) return '-';
  if (typeof value === 'boolean') return value ? '예' : '아니오';
  if (typeof value === 'number') return value.toLocaleString('ko-KR');
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(apiCellText).join(', ');
  var text = '';
  try { text = JSON.stringify(value); } catch (e) { text = String(value); }
  return text.length > 120 ? text.slice(0, 120) + '…' : text;
}

function setApiRespView(view) {
  state.apiRespView = view;
  var isTable = view === 'table';
  el('apiResponse').style.display = isTable ? 'none' : '';
  el('apiRespTableWrap').style.display = isTable ? '' : 'none';
  var btn = el('apiRespViewToggle');
  btn.textContent = isTable ? 'JSON으로 보기' : '표로 보기';
  btn.setAttribute('aria-label', isTable ? '응답을 JSON으로 보기' : '응답을 표로 보기');
  btn.setAttribute('aria-pressed', isTable ? 'true' : 'false');
}

/* 표로 만들 수 있으면 표를 그리고 토글을 보여줘요. 기본으로 표를 보여줄지는 호출부가 정해요. */
function renderApiResponseTable(parsed) {
  var wrap = el('apiRespTableWrap');
  var btn = el('apiRespViewToggle');
  wrap.innerHTML = '';
  var found = apiRespRows(parsed);
  if (!found) {
    state.apiRespParsed = null;
    btn.style.display = 'none';
    return null;
  }
  var columns = [];
  found.rows.forEach(function (row) {
    Object.keys(row).forEach(function (key) {
      if (columns.indexOf(key) === -1) columns.push(key);
    });
  });
  columns = columns.slice(0, 24);
  if (!columns.length) {
    state.apiRespParsed = null;
    btn.style.display = 'none';
    return null;
  }
  state.apiRespParsed = parsed;
  btn.style.display = '';

  var metaParts = [];
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    Object.keys(parsed).forEach(function (key) {
      var value = parsed[key];
      if (key === found.sourceKey) return;
      if (value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
        metaParts.push(key + ': ' + apiCellText(value));
      }
    });
  }
  metaParts.push((found.sourceKey ? found.sourceKey + ' ' : '') + found.rows.length + '행');
  var meta = document.createElement('div');
  meta.className = 'api-tbl-meta';
  meta.textContent = metaParts.join(' · ');
  wrap.appendChild(meta);

  var table = document.createElement('table');
  var headRow = document.createElement('tr');
  columns.forEach(function (col) {
    var th = document.createElement('th');
    th.textContent = col;
    headRow.appendChild(th);
  });
  var thead = document.createElement('thead');
  thead.appendChild(headRow);
  table.appendChild(thead);
  var tbody = document.createElement('tbody');
  found.rows.forEach(function (row) {
    var tr = document.createElement('tr');
    columns.forEach(function (col) {
      var td = document.createElement('td');
      var text = apiCellText(row[col]);
      td.textContent = text;
      if (text.length > 60) td.title = text;
      tr.appendChild(td);
    });
    tbody.appendChild(tr);
  });
  table.appendChild(tbody);
  wrap.appendChild(table);

  return !found.sourceKey || found.sourceKey === 'data' || found.sourceKey === 'models'
    ? 'table'
    : 'json';
}

function resetApiResponse() {
  // 엔드포인트를 바꾸면 이전 응답을 지우고, 진행 중인 요청의 늦은 응답도 버린다.
  state.apiRequestSeq = (state.apiRequestSeq || 0) + 1;
  if (state.apiSending) {
    state.apiSending = false;
    var sendBtn = el('apiSend');
    sendBtn.disabled = false;
    sendBtn.innerHTML = API_SEND_HTML;
  }
  el('apiResponse').textContent = '응답이 여기에 표시돼요.';
  state.apiRespParsed = null;
  state.apiRespPretty = null;
  el('apiRespTableWrap').innerHTML = '';
  el('apiRespViewToggle').style.display = 'none';
  setApiRespView('json');
  clearApiAudio();
  var meta = el('apiRespMeta');
  meta.textContent = '';
  meta.style.color = 'var(--muted)';
  el('apiRespCopy').style.display = 'none';
}

function selectApiEndpoint(id) {
  var endpointChanged = state.apiEpId !== id;
  state.apiEpId = id;
  var ep = apiEpById(id);
  syncApiPickerLabel(ep);
  closeApiSheet();
  renderApiEndpoints();
  el('apiTitle').innerHTML = '<span class="m-badge ' + (ep.method === 'GET' ? 'm-get' : 'm-post') + '">' + esc(ep.method) + '</span>'
    + '<span class="api-route">' + esc(ep.path) + '</span>'
    + '<span style="font-size:14px">' + esc(ep.title) + '</span>';
  el('apiDesc').textContent = ep.desc || '';
  var badge = el('apiAuthBadge');
  badge.textContent = ep.auth ? 'Bearer 자동 첨부' : '인증 불필요';
  badge.className = 'badge ' + (ep.auth ? 'blue' : 'green');
  var paramsHost = el('apiParams');
  var html = '';
  (ep.params || []).forEach(function (p) {
    html += '<div class="api-param"><label>' + esc(p.label) + ' <span class="kind">' + (p.kind === 'path' ? '경로' : '쿼리') + '</span></label>'
      + '<input id="api-param-' + esc(p.name) + '" class="input" type="text" value="' + esc(p.def || '') + '" placeholder="' + esc(p.placeholder || '') + '" /></div>';
  });
  paramsHost.innerHTML = html;
  paramsHost.style.display = (ep.params && ep.params.length) ? 'flex' : 'none';
  el('apiBodyWrap').style.display = ep.method === 'POST' ? '' : 'none';
  el('apiBody').value = ep.body ? JSON.stringify(ep.body, null, 2) : '';
  updateApiBodyState();
  state.apiVoiceModel = null;
  loadApiVoices(true);
  el('apiSendHint').textContent = ep.auth && !hasCredential() ? '인증이 필요한 엔드포인트예요. Auth로 로그인하거나 상단에 게이트웨이 시크릿을 입력하고 저장한 뒤 보내 주세요.' : '';
  if (endpointChanged) resetApiResponse();
}

function buildApiCurl(ep) {
  var url = window.location.origin + buildApiPath(ep);
  var lines = ["curl -s -X " + ep.method + " '" + url.replace(/'/g, "'\\''") + "'"];
  if (ep.auth) lines.push("-H 'Authorization: Bearer " + (currentBearerToken() || 'GATEWAY_SECRET') + "'");
  if (ep.method === 'POST') {
    lines.push("-H 'Content-Type: application/json'");
    lines.push("-d '" + el('apiBody').value.trim().replace(/'/g, "'\\''") + "'");
  }
  return lines.join(' \\\\' + String.fromCharCode(10) + '  ');
}

function sendApiRequest() {
  if (state.apiSending) return;
  var ep = apiEpById(state.apiEpId);
  var bodyText = '';
  if (ep.method === 'POST') {
    bodyText = el('apiBody').value.trim();
    try { JSON.parse(bodyText); } catch (e) {
      toast('요청 본문 JSON 형식이 맞지 않아요', true);
      updateApiBodyState();
      return;
    }
  }
  state.apiSending = true;
  var reqSeq = state.apiRequestSeq = (state.apiRequestSeq || 0) + 1;
  var sendBtn = el('apiSend');
  sendBtn.disabled = true;
  sendBtn.textContent = '보내는 중…';
  el('apiRespMeta').textContent = '요청 중…';
  el('apiRespMeta').style.color = 'var(--muted)';
  clearApiAudio();
  el('apiResponse').textContent = '요청을 보내고 있어요. 모델 호출이 포함된 엔드포인트는 시간이 걸릴 수 있어요.';
  var headers = {};
  var bearer = currentBearerToken();
  if (bearer) headers['Authorization'] = 'Bearer ' + bearer;
  if (ep.method === 'POST') headers['Content-Type'] = 'application/json';
  var startedAt = Date.now();
  fetch(buildApiPath(ep), { method: ep.method, headers: headers, body: ep.method === 'POST' ? bodyText : undefined })
    .then(function (res) {
      var ct = res.headers.get('content-type') || '';
      var musicMeta = {
        seconds: res.headers.get('x-music-seconds'),
        requestedSeconds: res.headers.get('x-music-requested-seconds'),
        actualSeconds: res.headers.get('x-music-actual-seconds'),
        videoSeconds: res.headers.get('x-video-seconds'),
        videoWidth: res.headers.get('x-video-width'),
        videoHeight: res.headers.get('x-video-height'),
        videoMode: res.headers.get('x-video-mode'),
        videoLoop: res.headers.get('x-video-loop'),
        videoSeed: res.headers.get('x-video-seed'),
        videoDownloadUrl: res.headers.get('x-video-download-url'),
        gpuUsed: res.headers.get('x-zerogpu-used-seconds'),
        gpuRemaining: res.headers.get('x-zerogpu-remaining-seconds'),
        gpuBase: res.headers.get('x-zerogpu-base-seconds'),
        keyHash: res.headers.get('x-music-key-hash') || res.headers.get('x-video-key-hash')
      };
      if (res.ok && (ct.indexOf('audio/') === 0 || ct.indexOf('video/') === 0)) {
        return res.blob().then(function (blob) { return { status: res.status, ok: res.ok, blob: blob, contentType: ct, musicMeta: musicMeta }; });
      }
      return res.text().then(function (text) { return { status: res.status, ok: res.ok, text: text, contentType: ct, musicMeta: musicMeta }; });
    })
    .then(function (out) {
      if (reqSeq !== state.apiRequestSeq) return;
      var ms = Date.now() - startedAt;
      var meta = el('apiRespMeta');
      meta.style.color = out.ok ? 'var(--green)' : 'var(--red)';
      if (out.blob && out.contentType.indexOf('video/') === 0) {
        var vUrl = URL.createObjectURL(out.blob);
        state.apiAudioUrl = vUrl;
        var vWrap = el('apiAudioWrap');
        vWrap.innerHTML = '';
        var vPlayer = document.createElement('video');
        vPlayer.controls = true;
        vPlayer.playsInline = true;
        if (out.musicMeta && out.musicMeta.videoLoop === 'true') vPlayer.loop = true;
        vPlayer.src = vUrl;
        vPlayer.style.width = '100%';
        vPlayer.style.maxHeight = '420px';
        vPlayer.style.borderRadius = '10px';
        vPlayer.style.background = '#000';
        vWrap.appendChild(vPlayer);
        var apiVideoFilename = 'ltx-video-' + ((out.musicMeta && out.musicMeta.videoSeed) || Date.now()) + '.mp4';
        vWrap.appendChild(buildVideoActionRow({
          blob: out.blob,
          blobUrl: vUrl,
          downloadUrl: (out.musicMeta && out.musicMeta.videoDownloadUrl) || '',
          filename: apiVideoFilename
        }));
        vWrap.style.display = '';
        var vLines = [];
        var vm = out.musicMeta || {};
        if (vm.videoSeconds) vLines.push('길이: ' + vm.videoSeconds + '초');
        if (vm.videoWidth && vm.videoHeight) vLines.push('해상도: ' + vm.videoWidth + '×' + vm.videoHeight);
        if (vm.videoMode) vLines.push('방식: ' + vm.videoMode.toUpperCase());
        if (vm.gpuUsed) vLines.push('GPU 사용: ' + vm.gpuUsed + '초');
        if (vm.gpuRemaining) vLines.push('남은 GPU: ' + vm.gpuRemaining + (vm.gpuBase ? ' / ' + vm.gpuBase + '초' : '초'));
        if (vm.keyHash) vLines.push('선택된 키: …' + vm.keyHash);
        el('apiResponse').textContent =
          '영상 응답이에요 (' + out.contentType + ' · ' + out.blob.size + '바이트). 위 플레이어로 확인해 보세요.' +
          (vLines.length ? String.fromCharCode(10) + vLines.join(' · ') : '');
        state.apiRespParsed = null;
        state.apiRespPretty = null;
        el('apiRespViewToggle').style.display = 'none';
        setApiRespView('json');
        meta.textContent = out.status + ' · ' + ms + 'ms · ' + out.blob.size + '바이트';
        el('apiRespCopy').style.display = 'none';
        return;
      }
      if (out.blob) {
        var isPcm = /pcm/i.test(out.contentType) || out.contentType.indexOf('L16') !== -1;
        var playPromise = Promise.resolve(out.blob);
        if (isPcm) {
          var reqBody = parseApiBody();
          var reqModel = reqBody && typeof reqBody.model === 'string' ? reqBody.model : '';
          var sampleRate = reqModel.indexOf('heygen/') === 0 ? 44100 : 24000;
          playPromise = pcmBlobToWav(out.blob, sampleRate);
        }
        return playPromise.then(function (playBlob) {
          if (reqSeq !== state.apiRequestSeq) return;
          var playType = isPcm ? 'audio/wav' : out.contentType;
          var url = URL.createObjectURL(playBlob);
          state.apiAudioUrl = url;
          var wrap = el('apiAudioWrap');
          wrap.innerHTML = '';
          var player = document.createElement('audio');
          player.controls = true;
          player.src = url;
          player.style.width = '100%';
          wrap.appendChild(player);
          wrap.style.display = '';
          var extraLines = [];
          var mm = out.musicMeta || {};
          if (mm.actualSeconds && mm.requestedSeconds && mm.actualSeconds !== mm.requestedSeconds) {
            extraLines.push('실제 길이: ' + mm.actualSeconds + '초 (요청 ' + mm.requestedSeconds + '초)');
          } else if (mm.seconds) {
            extraLines.push('길이: ' + mm.seconds + '초');
          }
          if (mm.gpuUsed) extraLines.push('GPU 사용: ' + mm.gpuUsed + '초');
          if (mm.gpuRemaining) extraLines.push('남은 GPU: ' + mm.gpuRemaining + (mm.gpuBase ? ' / ' + mm.gpuBase + '초' : '초'));
          if (mm.keyHash) extraLines.push('선택된 키: …' + mm.keyHash);
          el('apiResponse').textContent =
            '오디오 응답이에요 (' + playType + ' · ' + playBlob.size + '바이트). 위 플레이어로 들어보세요.' +
            (extraLines.length ? String.fromCharCode(10) + extraLines.join(' · ') : '');
          state.apiRespParsed = null;
          state.apiRespPretty = null;
          el('apiRespViewToggle').style.display = 'none';
          setApiRespView('json');
          meta.textContent = out.status + ' · ' + ms + 'ms · ' + playBlob.size + '바이트';
          el('apiRespCopy').style.display = 'none';
        });
      }
      var display = out.text;
      var parsed = null;
      try { parsed = JSON.parse(out.text); display = JSON.stringify(parsed, null, 2); } catch (e) {}
      el('apiResponse').textContent = display || '(빈 응답)';
      state.apiRespPretty = display || '(빈 응답)';
      setApiRespView(renderApiResponseTable(parsed) || 'json');
      meta.textContent = out.status + ' · ' + ms + 'ms · ' + out.text.length + '자';
      el('apiRespCopy').style.display = '';
    })
    .catch(function (e) {
      if (reqSeq !== state.apiRequestSeq) return;
      el('apiResponse').textContent = '네트워크 오류: ' + e.message;
      state.apiRespParsed = null;
      state.apiRespPretty = null;
      el('apiRespViewToggle').style.display = 'none';
      setApiRespView('json');
      el('apiRespMeta').textContent = '네트워크 오류';
      el('apiRespMeta').style.color = 'var(--red)';
    })
    .finally(function () {
      if (reqSeq !== state.apiRequestSeq) return;
      state.apiSending = false;
      sendBtn.disabled = false;
      sendBtn.innerHTML = API_SEND_HTML;
    });
}

function setTab(tab) {
  var isTest = tab === 'test';
  var isLogs = tab === 'logs';
  var isApi = tab === 'api';
  el('tabTest').setAttribute('aria-selected', isTest ? 'true' : 'false');
  el('tabLogs').setAttribute('aria-selected', isLogs ? 'true' : 'false');
  el('tabApi').setAttribute('aria-selected', isApi ? 'true' : 'false');
  el('paneTest').style.display = isTest ? 'flex' : 'none';
  el('paneLogs').style.display = isLogs ? 'flex' : 'none';
  el('paneApi').style.display = isApi ? 'flex' : 'none';
  if (isApi && !el('apiEndpointList').children.length) selectApiEndpoint(state.apiEpId);
  if (isLogs) {
    loadLogs();
    if (state.logTimer) { clearInterval(state.logTimer); state.logTimer = null; }
    if (el('logAuto').checked) {
      state.logTimer = setInterval(loadLogs, 10000);
    }
  } else if (state.logTimer) {
    clearInterval(state.logTimer);
    state.logTimer = null;
  }
}

function init() {
  if (state.secret) el('secretInput').value = state.secret;
  syncAuthUi();
  syncSecretToggleState();
  el('authLoginBtn').addEventListener('click', openAuthLogin);
  el('authLogoutBtn').addEventListener('click', logoutAuth);
  window.addEventListener('message', handleAuthMessage);
  el('secretToggleBtn').addEventListener('click', function () {
    var isOpen = el('topHeader').classList.contains('secret-open');
    setSecretBarOpen(!isOpen, !isOpen);
  });
  el('secretSave').addEventListener('click', function () {
    state.secret = el('secretInput').value.trim();
    sessionStorage.setItem('gw_secret', state.secret);
    syncSecretToggleState();
    loadKeys().then(function (ok) {
      syncSecretToggleState();
      if (ok) {
        if (window.innerWidth <= 900) setSecretBarOpen(false, false);
        toast(state.secret ? '시크릿을 저장했어요' : '시크릿 없이 목록을 불러왔어요');
      }
    });
  });
  el('secretInput').addEventListener('keydown', function (ev) {
    if (ev.key === 'Enter') { ev.preventDefault(); el('secretSave').click(); }
    if (ev.key === 'Escape') setSecretBarOpen(false, false);
  });
  el('tabTest').addEventListener('click', function () { closeAllSheets(); setTab('test'); });
  el('tabLogs').addEventListener('click', function () { closeAllSheets(); setTab('logs'); });
  el('tabApi').addEventListener('click', function () { closeAllSheets(); setTab('api'); });
  el('apiSend').addEventListener('click', sendApiRequest);
  el('apiPickerBtn').addEventListener('click', openApiSheet);
  el('apiSheetScrim').addEventListener('click', closeApiSheet);
  el('apiBody').addEventListener('input', onApiBodyInput);
  el('voiceSelect').addEventListener('change', function () { state.voice = this.value; renderMobileSummary(); });
  el('langSelect').addEventListener('change', function () { state.language = this.value; renderMobileSummary(); });
  el('voiceInput').addEventListener('input', function () { state.voice = this.value.trim(); renderMobileSummary(); });
  el('musicSeconds').addEventListener('change', function () { state.musicSeconds = Number(this.value) || 60; renderMobileSummary(); });
  el('musicLyrics').addEventListener('input', function () { state.musicLyrics = this.value; renderMobileSummary(); });
  el('videoSeconds').addEventListener('change', function () { state.videoSeconds = Number(this.value) || 3; renderMobileSummary(); });
  el('videoAspect').addEventListener('change', function () { state.videoAspectRatio = this.value || '16:9'; renderMobileSummary(); });
  el('videoQuality').addEventListener('change', function () { state.videoQuality = this.value || 'standard'; renderMobileSummary(); });
  el('videoLoop').addEventListener('change', function () { state.videoLoop = !!this.checked; renderMobileSummary(); });
  el('videoEnhance').addEventListener('change', function () { state.videoEnhancePrompt = !!this.checked; renderMobileSummary(); });
  el('apiVoiceSelect').addEventListener('change', function () { syncApiBodyField({ voice: this.value || null }); });
  el('apiVoiceInput').addEventListener('input', function () { syncApiBodyField({ voice: this.value.trim() || null }); });
  el('apiLangSelect').addEventListener('change', function () { syncApiBodyField({ language: this.value || null }); });
  el('apiBodyReset').addEventListener('click', function () {
    var ep = apiEpById(state.apiEpId);
    el('apiBody').value = ep.body ? JSON.stringify(ep.body, null, 2) : '';
    updateApiBodyState();
    state.apiVoiceModel = null;
    loadApiVoices(true);
  });
  el('apiCurl').addEventListener('click', function () {
    copyTextToClipboard(buildApiCurl(apiEpById(state.apiEpId)))
      .then(function () { toast('cURL을 복사했어요'); })
      .catch(function () { toast('복사에 실패했어요', true); });
  });
  el('apiRespViewToggle').addEventListener('click', function () {
    setApiRespView(state.apiRespView === 'table' ? 'json' : 'table');
  });
  el('apiRespCopy').addEventListener('click', function () {
    copyTextToClipboard(state.apiRespPretty || el('apiResponse').textContent)
      .then(function () { toast('응답을 복사했어요'); })
      .catch(function () { toast('복사에 실패했어요', true); });
  });
  el('modelSelect').addEventListener('change', function () {
    pickModel(this.value || null);
  });
  el('modelPickerBtn').addEventListener('click', openModelSheet);
  el('keyPickerBtn').addEventListener('click', openKeySheet);
  el('keySheetScrim').addEventListener('click', closeKeySheet);
  el('optionsSheetBtn').addEventListener('click', openOptionsSheet);
  el('optionsSheetClose').addEventListener('click', closeOptionsSheet);
  el('optionsSheetScrim').addEventListener('click', closeOptionsSheet);
  el('optionsModelRefresh').addEventListener('click', function () {
    loadModels(true).then(function () { toast('최신 모델 목록을 불러왔어요'); });
  });
  el('modelSheetScrim').addEventListener('click', closeModelSheet);
  el('modelSheetClose').addEventListener('click', closeModelSheet);
  el('modelSheetRefresh').addEventListener('click', function () {
    loadModels(true).then(function () {
      renderModelSheetList(el('modelSearch').value);
      toast('최신 모델 목록을 불러왔어요');
    });
  });
  el('modelSearch').addEventListener('input', function () {
    renderModelSheetList(this.value);
  });
  el('modelSearch').addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape') closeModelSheet();
  });
  el('modelRefresh').addEventListener('click', function () {
    loadModels(true).then(function () { toast('최신 모델 목록을 불러왔어요'); });
  });
  el('clearChatBtn').addEventListener('click', clearChat);
  renderClearChatBtn();
  el('attachBtn').addEventListener('click', function () { el('fileInput').click(); });
  el('micBtn').addEventListener('click', toggleMicRecording);
  el('fileInput').addEventListener('change', function () {
    onFilesPicked(this.files);
    this.value = '';
  });
  el('sendBtn').addEventListener('click', sendChat);
  el('chatInput').addEventListener('input', resizeChatInput);
  el('chatInput').addEventListener('keydown', function (ev) {
    if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing && ev.keyCode !== 229) { ev.preventDefault(); sendChat(); }
  });
  window.addEventListener('resize', resizeChatInput);
  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape') {
      closeAllSheets();
      setSecretBarOpen(false, false);
    }
  });
  el('logFilterToggle').addEventListener('click', function () {
    var filters = el('logFilters');
    var open = filters.classList.toggle('filters-open');
    this.setAttribute('aria-expanded', open ? 'true' : 'false');
    this.setAttribute('aria-label', open ? '필터 접기' : '필터 열기');
  });
  el('logRefresh').addEventListener('click', loadLogs);
  el('logProvider').addEventListener('change', function () { syncLogFilterBadge(); loadLogs(); });
  el('logStatus').addEventListener('change', function () { syncLogFilterBadge(); loadLogs(); });
  el('logQuery').addEventListener('input', loadLogs);
  el('logIncludeAuth').addEventListener('change', function () { syncLogFilterBadge(); loadLogs(); });
  el('logAuto').addEventListener('change', function () { syncLogFilterBadge(); setTab(el('paneLogs').style.display === 'none' ? 'test' : 'logs'); });

  syncLogFilterBadge();
  resizeChatInput();
  renderProviders();
  renderContext();
  consumeAuthOAuthCallback()
    .then(function () { return loadKeys(); })
    .then(function () { return loadModels(false); })
    .then(function () { return loadMatrix(); });
}
init();
</script>
</body>
</html>`;
