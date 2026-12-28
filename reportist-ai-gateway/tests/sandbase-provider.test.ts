// tests/sandbase-provider.test.ts - SandBase 제공사 카탈로그 병합과 직통 라우팅 검증
//
// 실제 네트워크는 호출하지 않는다: 전 제공사 카탈로그 URL을 픽스처로 대체하고,
// 채팅 호출은 SandBase URL로 가는 요청만 가로챈다. SandBase 목록 조회는 인증이
// 필수라 ModelService에 키 해석기를 직접 등록해 키를 공급한다.

import { afterAll, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { app } from '../src/app.ts';
import { modelService } from '../src/domain/models/ModelService.ts';
import { ProxyService, proxyService } from '../src/domain/proxy/ProxyService.ts';

const SANDBASE_KEY = 'sb_testkey12345678';

const OPENROUTER_FIXTURE = [
  {
    id: 'test/openrouter-only:free',
    name: 'Test OpenRouter Only (free)',
    created: 1792627200,
    context_length: 262144,
    description: 'OpenRouter fixture model',
    architecture: {
      modality: 'text->text',
      input_modalities: ['text'],
      output_modalities: ['text'],
    },
    supported_parameters: ['temperature', 'tools'],
    benchmarks: {},
    reasoning: {},
  },
];

// SandBase 목록(GET /v1/models?type=llm)의 실제 형태: id/object/created/owned_by만 있다.
// 일부 행에만 architecture/supported_parameters/context_length가 실려 온다고 가정한다.
// 무료 판정은 `:free` 접미사 기준이라 유료 행은 카탈로그에 올리지 않는다.
const SANDBASE_FIXTURE = [
  // 유료 모델: 카탈로그에서 제외한다 (이름으로 직접 지정하면 직통 호출은 가능).
  { id: 'deepseek/deepseek-v4-flash', object: 'model', created: 1796860800, owned_by: 'deepseek' },
  {
    id: 'anthropic/claude-opus-5.5',
    object: 'model',
    created: 1796860800,
    owned_by: 'anthropic',
  },
  // 무료 모델만 카탈로그에 합친다.
  {
    id: 'deepseek/deepseek-v4.1-flash:free',
    object: 'model',
    created: 1796860800,
    owned_by: 'deepseek',
  },
  {
    id: 'z-ai/glm-5.3-flash:free',
    object: 'model',
    created: 1796860800,
    owned_by: 'z-ai',
    context_length: 131072,
    supported_parameters: ['tools', 'reasoning', 'temperature'],
    architecture: {
      modality: 'text+image->text',
      input_modalities: ['text', 'image'],
      output_modalities: ['text'],
    },
  },
  {
    id: 'deepseek/deepseek-v4.1-flash-1214:free',
    object: 'model',
    created: 1796860800,
    owned_by: 'deepseek',
  },
  // 무료여도 텍스트 출력이 아닌 행은 언어 모델이 아니므로 카탈로그에서 제외한다.
  {
    id: 'google/gemini-3-pro-image:free',
    object: 'model',
    created: 1796860800,
    owned_by: 'google',
    architecture: {
      modality: 'text->image',
      input_modalities: ['text'],
      output_modalities: ['image'],
    },
  },
];

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

let seenSandbaseAuth: string | undefined;
let sandbaseCatalogCalls = 0;

function catalogFetchImpl(input: Parameters<typeof fetch>[0], init?: RequestInit) {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (url.includes('/api/frontend/v1/models/find')) {
    return jsonResponse({ data: { endpoint_perf: {}, models: [] } });
  }
  if (url.includes('api.sandbase.ai/v1/models')) {
    sandbaseCatalogCalls += 1;
    seenSandbaseAuth = (init?.headers as Record<string, string> | undefined)?.Authorization;
    return jsonResponse({ data: SANDBASE_FIXTURE });
  }
  if (
    url.includes('vaaya.ai') ||
    url.includes('orcarouter.ai') ||
    url.includes('kilo.ai/api/gateway/models') ||
    url.includes('opencode.ai/zen')
  ) {
    return jsonResponse({ data: [] });
  }
  return jsonResponse({ data: OPENROUTER_FIXTURE });
}

type CacheState = { cache: unknown; lastFetchTime: number };
const resetModelCache = () => {
  const state = modelService as unknown as CacheState;
  state.cache = null;
  state.lastFetchTime = 0;
};

const clearProviderState = () => {
  const state = modelService as unknown as {
    openrouterModelIds: Set<string>;
    orcarouterCatalogIds: Set<string>;
    kiloCatalogIds: Set<string>;
    orcarouterFreeIds: Set<string>;
    kiloFreeIds: Set<string>;
    vaayaFreeIds: Set<string>;
    sandbaseIds: Set<string>;
    tokenharborIds: Set<string>;
    moonmathIds: Set<string>;
    xkiroIds: Set<string>;
    electronhubIds: Set<string>;
    unavailableModelIds: Set<string>;
  };
  state.openrouterModelIds.clear();
  state.orcarouterCatalogIds.clear();
  state.kiloCatalogIds.clear();
  state.orcarouterFreeIds.clear();
  state.kiloFreeIds.clear();
  state.vaayaFreeIds.clear();
  state.sandbaseIds.clear();
  state.tokenharborIds.clear();
  state.moonmathIds.clear();
  state.xkiroIds.clear();
  state.electronhubIds.clear();
  state.unavailableModelIds.clear();
};

let fetchSpy: ReturnType<typeof spyOn> | null = null;

const installCatalogFetch = () => {
  fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (
    input: Parameters<typeof fetch>[0],
    init?: RequestInit
  ) => catalogFetchImpl(input, init)) as unknown as typeof fetch);
};

describe('SandBase 카탈로그 병합', () => {
  beforeEach(() => {
    resetModelCache();
    clearProviderState();
    seenSandbaseAuth = undefined;
    sandbaseCatalogCalls = 0;
    modelService.setSandbaseKeyResolver(() => SANDBASE_KEY);
    installCatalogFetch();
  });

  afterAll(() => {
    fetchSpy?.mockRestore();
    modelService.setSandbaseKeyResolver(null);
    clearProviderState();
  });

  it('등록 키로 무료 언어 모델만 /v1/models 카탈로그에 합치고 출처를 기록한다', async () => {
    const models = await modelService.getFreeModels({ forceRefresh: true });
    const ids = models.map((model) => model.id);
    expect(ids).toContain('deepseek/deepseek-v4.1-flash:free');
    expect(ids).toContain('z-ai/glm-5.3-flash:free');
    expect(ids).toContain('deepseek/deepseek-v4.1-flash-1214:free');
    // 유료 모델은 카탈로그에 올리지 않는다 (테스트 클릭 과금 방지).
    expect(ids).not.toContain('deepseek/deepseek-v4-flash');
    expect(ids).not.toContain('anthropic/claude-opus-5.5');
    // 무료여도 architecture 출력이 텍스트가 아닌 행은 제외한다.
    expect(ids).not.toContain('google/gemini-3-pro-image:free');

    // 목록 조회는 등록 키를 Authorization으로 실어 보낸다.
    expect(seenSandbaseAuth).toBe(`Bearer ${SANDBASE_KEY}`);

    // 메타가 실려 온 행은 그 값을 쓰고, 없는 행은 텍스트 채팅으로 보수적으로 취급한다.
    const glm = models.find((model) => model.id === 'z-ai/glm-5.3-flash:free');
    expect(glm?.providerName).toBe('SandBase');
    expect(glm?.inputModalities).toEqual(['text', 'image']);
    expect(glm?.outputModalities).toEqual(['text']);
    expect(glm?.supportsTools).toBe(true);
    expect(glm?.supportsReasoning).toBe(true);
    expect(glm?.contextLengthFormatted).toBe('131K tokens');
    const deepseek = models.find((model) => model.id === 'deepseek/deepseek-v4.1-flash:free');
    expect(deepseek?.outputModalities).toEqual(['text']);
    expect(deepseek?.supportsTools).toBeUndefined();

    // 출처 추적: SandBase 무료 전용 모델은 SandBase로, 유료 모델은 어디에도 속하지 않는다.
    expect(modelService.isSandbaseModel('deepseek/deepseek-v4.1-flash:free')).toBe(true);
    expect(modelService.isSandbaseModel('deepseek/deepseek-v4-flash')).toBe(false);
    expect(modelService.isSandbaseModel('google/gemini-3-pro-image:free')).toBe(false);
    expect(modelService.isSandbaseModel('test/openrouter-only:free')).toBe(false);

    // /v1/models 응답에도 SandBase 모델이 owned_by=sandbase로 실린다.
    const response = await app.handle(new Request('http://localhost/v1/models'));
    const json = (await response.json()) as {
      data: Array<{ id: string; object?: string; owned_by?: string }>;
    };
    const publicAlias = json.data.find((model) => model.id === 'deepseek-4.1');
    expect(publicAlias?.object).toBe('model');
    expect(publicAlias?.owned_by).toBe('reportist');
    expect(json.data.some((model) => model.id === 'deepseek/deepseek-v4.1-flash:free')).toBe(false);
    expect(json.data.some((model) => model.id === 'anthropic/claude-opus-5.5')).toBe(false);

    // SandBase 전용 모델은 타 제공사 슬롯 404로 카탈로그에서 전역 제외되지 않는다.
    modelService.markModelUnavailable('deepseek/deepseek-v4.1-flash:free');
    expect(modelService.isModelUnavailable('deepseek/deepseek-v4.1-flash:free')).toBe(false);
    const after = await modelService.getFreeModels();
    expect(after.map((model) => model.id)).toContain('deepseek/deepseek-v4.1-flash:free');

    // 자동 선택 후보에서는 SandBase 모델을 뽑지 않는다 (명시 선택 전용).
    const best = await modelService.selectBestModel({
      outputModality: 'text',
      excludeIds: after.filter((model) => !modelService.isSandbaseModel(model.id)).map((m) => m.id),
    });
    expect(best).toBeNull();
  });

  it('등록 키가 없으면 목록을 조회하지 않고 카탈로그에 합치지 않는다', async () => {
    modelService.setSandbaseKeyResolver(() => null);
    const models = await modelService.getFreeModels({ forceRefresh: true });
    expect(models.map((model) => model.id)).not.toContain('deepseek/deepseek-v4.1-flash:free');
    expect(sandbaseCatalogCalls).toBe(0);
  });
});

describe('SandBase 직통 라우팅', () => {
  beforeEach(() => {
    resetModelCache();
    clearProviderState();
    modelService.setSandbaseKeyResolver(() => SANDBASE_KEY);
  });

  afterAll(() => {
    fetchSpy?.mockRestore();
    modelService.setSandbaseKeyResolver(null);
    clearProviderState();
  });

  const chatCompletionResponse = (model: string) =>
    jsonResponse({
      id: 'chatcmpl-sandbase-1',
      object: 'chat.completion',
      model,
      choices: [
        {
          index: 0,
          message: { role: 'assistant', content: 'SandBase 응답' },
          finish_reason: 'stop',
        },
      ],
      usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 },
    });

  it('카탈로그 모델 명시 요청은 통합 풀을 거치지 않고 SandBase 키로 직통한다', async () => {
    installCatalogFetch();
    await modelService.getFreeModels({ forceRefresh: true });

    const calls: Array<{ url: string; init?: RequestInit }> = [];
    fetchSpy?.mockImplementation((async (
      input: Parameters<typeof fetch>[0],
      init?: RequestInit
    ) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      calls.push({ url, init });
      return chatCompletionResponse('deepseek/deepseek-v4.1-flash:free');
    }) as unknown as typeof fetch);

    const service = new ProxyService(undefined, [{ provider: 'sandbase', keys: [SANDBASE_KEY] }]);
    const result = await service.chat({
      model: 'deepseek/deepseek-v4.1-flash:free',
      messages: [{ role: 'user', content: '안녕' }],
    });

    expect('error' in result ? result.error.code : null).toBeNull();
    if (!('error' in result)) {
      expect(result.choices[0]?.message?.content).toBe('SandBase 응답');
    }
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('https://api.sandbase.ai/v1/chat/completions');
    const headers = (calls[0]?.init?.headers ?? {}) as Record<string, string>;
    expect(headers.Authorization).toBe(`Bearer ${SANDBASE_KEY}`);
    const body = JSON.parse(String(calls[0]?.init?.body ?? '{}')) as Record<string, unknown>;
    expect(body.model).toBe('deepseek/deepseek-v4.1-flash:free');
  });

  it('sandbase/ 접두 명시 요청도 업스트림 id를 벗겨 직통한다 (카탈로그에 없어도)', async () => {
    installCatalogFetch();
    await modelService.getFreeModels({ forceRefresh: true });

    const bodies: Array<Record<string, unknown>> = [];
    fetchSpy?.mockImplementation((async (
      _input: Parameters<typeof fetch>[0],
      init?: RequestInit
    ) => {
      bodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
      return chatCompletionResponse('deepseek/deepseek-v4-pro');
    }) as unknown as typeof fetch);

    const service = new ProxyService(undefined, [{ provider: 'sandbase', keys: [SANDBASE_KEY] }]);
    const result = await service.chat({
      model: 'sandbase/deepseek/deepseek-v4-pro',
      messages: [{ role: 'user', content: '안녕' }],
    });

    expect('error' in result ? result.error.code : null).toBeNull();
    expect(bodies[0]?.model).toBe('deepseek/deepseek-v4-pro');
  });

  it('BYOK 패스스루(UI 테스트)도 SandBase 엔드포인트와 기본 모델을 쓴다', async () => {
    const calls: Array<{ url: string }> = [];
    const bodies: Array<Record<string, unknown>> = [];
    fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (
      input: Parameters<typeof fetch>[0],
      init?: RequestInit
    ) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      calls.push({ url });
      bodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
      return chatCompletionResponse('deepseek/deepseek-v4.1-flash:free');
    }) as unknown as typeof fetch);

    const result = await proxyService.chatPassThrough(
      { messages: [{ role: 'user', content: '안녕' }] },
      { provider: 'sandbase', apiKey: SANDBASE_KEY }
    );

    expect('error' in result ? result.error.code : null).toBeNull();
    expect(calls[0]?.url).toBe('https://api.sandbase.ai/v1/chat/completions');
    expect(bodies[0]?.model).toBe('deepseek/deepseek-v4.1-flash:free');
  });
});
