// tests/additional-providers.test.ts - TokenHarbor/MoonMath/Naga/xKiro 제공사 검증
//
// 실제 네트워크는 호출하지 않는다: 카탈로그 URL을 픽스처로 대체하고,
// 채팅 호출은 각 제공사 URL로 가는 요청만 가로챈다. TokenHarbor/MoonMath는
// 목록 조회에 인증이 필요하므로 ModelService에 키 해석기를 직접 등록한다.

import { afterAll, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { app } from '../src/app.ts';
import { modelService } from '../src/domain/models/ModelService.ts';
import { ProviderModelCatalog } from '../src/domain/models/ProviderModelCatalog.ts';
import { ProxyService, proxyService } from '../src/domain/proxy/ProxyService.ts';

const TOKENHARBOR_KEY = 'th_testkey12345678';
const MOONMATH_KEY = 'mm_testkey12345678';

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

// TokenHarbor 목록의 실제 형태(id/label/priceIn/priceOut/isFree/contextWindow).
const TOKENHARBOR_FIXTURE = [
  {
    id: 'deepseek/deepseek-v4.1-flash:free',
    label: 'DeepSeek V4.1 Flash Free',
    isFree: true,
    priceIn: 0,
    priceOut: 0,
    contextWindow: 131072,
    supported_parameters: ['tools', 'reasoning'],
    architecture: {
      modality: 'text->text',
      input_modalities: ['text'],
      output_modalities: ['text'],
    },
  },
  // isFree만 있고 가격은 없는 행도 무료로 본다.
  {
    id: 'qwen/qwen3.5-flash:free',
    label: 'Qwen3.5 Flash Free',
    isFree: true,
    priceIn: 0,
    priceOut: 0,
  },
  // 유료 모델은 카탈로그에서 제외한다 (이름으로 지정하면 직통 호출은 가능).
  {
    id: 'anthropic/claude-opus-5.5',
    label: 'Claude Opus 5.5',
    isFree: false,
    priceIn: 5,
    priceOut: 25,
  },
  // 무료여도 텍스트 출력이 아닌 행은 언어 모델이 아니다.
  {
    id: 'black-forest-labs/flux:free',
    label: 'Flux Free',
    isFree: true,
    priceIn: 0,
    priceOut: 0,
    architecture: {
      modality: 'text->image',
      input_modalities: ['text'],
      output_modalities: ['image'],
    },
  },
];

// MoonMath(Zro) 목록의 실제 형태. 무료 모델이 없어 전 모델을 노출하되
// zro/ 접두 별칭은 원본 id가 있을 때 제외한다.
const MOONMATH_FIXTURE = [
  {
    id: 'deepseek-v4.1-flash',
    name: 'DeepSeek V4.1 Flash',
    context_length: 131072,
    supported_parameters: ['tools', 'reasoning'],
    architecture: {
      modality: 'text->text',
      input_modalities: ['text'],
      output_modalities: ['text'],
    },
  },
  { id: 'zro/deepseek-v4.1-flash', name: 'DeepSeek V4.1 Flash (Zro alias)' },
  { id: 'auto', name: 'Auto' },
  {
    id: 'image-model',
    name: 'Image Model',
    architecture: {
      modality: 'text->image',
      input_modalities: ['text'],
      output_modalities: ['image'],
    },
  },
];

// Naga 공개 목록의 실제 형태. 가격은 문자열('0')로 내려온다.
const NAGA_FIXTURE = [
  {
    id: 'z-ai/glm-5.3:free',
    display_name: 'GLM 5.3 Free',
    kinds: ['chat'],
    primary_operation: 'chat',
    availability: { status: 'served' },
    pricing: [
      { meter: 'input_token', price: '0' },
      { meter: 'output_token', price: '0' },
    ],
    operations: [
      {
        operation: 'chat',
        parameters: { tools: {}, reasoning_effort: {} },
        limits: { context_window: 131072 },
      },
    ],
  },
  // 유료 채팅 모델은 제외한다.
  {
    id: 'openai/gpt-6.1-sol',
    kinds: ['chat'],
    primary_operation: 'chat',
    availability: { status: 'served' },
    pricing: [
      { meter: 'input_token', price: '0.002' },
      { meter: 'output_token', price: '0.01' },
    ],
  },
  // price가 0이어도 max_price가 있으면 호출 때 과금될 수 있어 제외한다 (실측 사례).
  {
    id: 'google/gemini-2.5-pro',
    kinds: ['chat'],
    primary_operation: 'chat',
    availability: { status: 'served' },
    pricing: [
      { meter: 'input_token', price: '0', max_price: '0.0000112237668560567' },
      { meter: 'output_token', price: '0', max_price: '0.0000897901348484569' },
    ],
  },
  // 무료여도 서빙 중이 아니면 제외한다.
  {
    id: 'nvidia/nemotron-3:free',
    kinds: ['chat'],
    availability: { status: 'degraded' },
    pricing: [{ meter: 'input_token', price: '0' }],
  },
  // 채팅이 아닌 모델은 제외한다.
  {
    id: 'text-embedding-3:free',
    kinds: ['embedding'],
    availability: { status: 'served' },
    pricing: [{ meter: 'input_token', price: '0' }],
  },
];

// xKiro 공개 목록의 실제 형태(access_tier/pricing/capabilities).
const XKIRO_FIXTURE = [
  {
    id: 'deepseek/deepseek-v4.1-flash-free',
    display_name: 'DeepSeek V4.1 Flash Free',
    modality: 'chat',
    access_tier: 'free',
    pricing: { input: 0, output: 0 },
    capabilities: { vision: false, tools: true, reasoning: true },
    reasoning_efforts: { levels: ['low', 'high'], default: 'low' },
    context_length: 131072,
  },
  // access_tier가 free여도 가격이 붙으면 무료가 아니다.
  {
    id: 'qwen/qwen3.8-max:free',
    modality: 'chat',
    access_tier: 'free',
    pricing: { input: 0.5, output: 2 },
    capabilities: { tools: true, reasoning: true },
  },
  {
    id: 'openai/gpt-6.1-sol',
    modality: 'chat',
    access_tier: 'paid',
    pricing: { input: 2, output: 10 },
    capabilities: { vision: true, tools: true, reasoning: true },
  },
  // 채팅이 아닌 무료 행은 제외한다.
  {
    id: 'image-gen-free',
    modality: 'image',
    access_tier: 'free',
    pricing: { input: 0, output: 0 },
  },
];

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

let seenTokenharborAuth: string | undefined;
let seenMoonmathAuth: string | undefined;
let tokenharborCatalogCalls = 0;
let moonmathCatalogCalls = 0;

function catalogFetchImpl(input: Parameters<typeof fetch>[0], init?: RequestInit) {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (url.includes('/api/frontend/v1/models/find')) {
    return jsonResponse({ data: { endpoint_perf: {}, models: [] } });
  }
  if (url.includes('tokenharbor.ai/v1/models')) {
    tokenharborCatalogCalls += 1;
    seenTokenharborAuth = (init?.headers as Record<string, string> | undefined)?.Authorization;
    return jsonResponse({ data: TOKENHARBOR_FIXTURE });
  }
  if (url.includes('moonmath.ai/v1/models')) {
    moonmathCatalogCalls += 1;
    seenMoonmathAuth = (init?.headers as Record<string, string> | undefined)?.Authorization;
    return jsonResponse({ data: MOONMATH_FIXTURE });
  }
  if (url.includes('api.naga.ac/v1/models')) {
    return jsonResponse({ data: NAGA_FIXTURE });
  }
  if (url.includes('api.xkiro.com/v1/models')) {
    return jsonResponse({ data: XKIRO_FIXTURE });
  }
  if (
    url.includes('vaaya.ai') ||
    url.includes('orcarouter.ai') ||
    url.includes('kilo.ai/api/gateway/models') ||
    url.includes('api.sandbase.ai') ||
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

// 다른 테스트 파일이 남긴 출처 집합(sandbaseIds 등)·사용 불가 집합 오염을 지운다.
// provider-model-catalog.test.ts의 SandBase 케이스가 noteSandbaseModels로 같은 id를
// 남겨 두면, 실행 순서에 따라 이 파일의 TokenHarbor 모델이 SandBase로 오인된다.
const clearNewProviderIds = () => {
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
    nagaIds: Set<string>;
    xkiroIds: Set<string>;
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
  state.nagaIds.clear();
  state.xkiroIds.clear();
  state.unavailableModelIds.clear();
};

let fetchSpy: ReturnType<typeof spyOn> | null = null;

const installCatalogFetch = () => {
  fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (
    input: Parameters<typeof fetch>[0],
    init?: RequestInit
  ) => catalogFetchImpl(input, init)) as unknown as typeof fetch);
};

const registerResolvers = () => {
  modelService.setTokenharborKeyResolver(() => TOKENHARBOR_KEY);
  modelService.setMoonmathKeyResolver(() => MOONMATH_KEY);
};

describe('추가 제공사 카탈로그 병합 (/v1/models)', () => {
  beforeEach(() => {
    resetModelCache();
    clearNewProviderIds();
    seenTokenharborAuth = undefined;
    seenMoonmathAuth = undefined;
    tokenharborCatalogCalls = 0;
    moonmathCatalogCalls = 0;
    registerResolvers();
    installCatalogFetch();
  });

  afterAll(() => {
    fetchSpy?.mockRestore();
    modelService.setTokenharborKeyResolver(null);
    modelService.setMoonmathKeyResolver(null);
    clearNewProviderIds();
  });

  it('TokenHarbor 무료 텍스트 모델만 합치고 출처를 기록한다', async () => {
    const models = await modelService.getFreeModels({ forceRefresh: true });
    const ids = models.map((model) => model.id);
    expect(ids).toContain('deepseek/deepseek-v4.1-flash:free');
    expect(ids).toContain('qwen/qwen3.5-flash:free');
    expect(ids).not.toContain('anthropic/claude-opus-5.5');
    expect(ids).not.toContain('black-forest-labs/flux:free');
    expect(seenTokenharborAuth).toBe(`Bearer ${TOKENHARBOR_KEY}`);

    const deepseek = models.find((model) => model.id === 'deepseek/deepseek-v4.1-flash:free');
    expect(deepseek?.providerName).toBe('TokenHarbor');
    expect(deepseek?.supportsTools).toBe(true);
    expect(deepseek?.supportsReasoning).toBe(true);
    expect(deepseek?.contextLengthFormatted).toBe('131K tokens');

    expect(modelService.isTokenharborModel('deepseek/deepseek-v4.1-flash:free')).toBe(true);
    expect(modelService.isTokenharborModel('anthropic/claude-opus-5.5')).toBe(false);
    expect(modelService.isTokenharborModel('test/openrouter-only:free')).toBe(false);
  });

  it('MoonMath는 전 모델을 노출하되 zro/ 별칭과 비텍스트 출력을 제외한다', async () => {
    const models = await modelService.getFreeModels({ forceRefresh: true });
    const ids = models.map((model) => model.id);
    expect(ids).toContain('deepseek-v4.1-flash');
    expect(ids).toContain('auto');
    expect(ids).not.toContain('zro/deepseek-v4.1-flash');
    expect(ids).not.toContain('image-model');
    expect(seenMoonmathAuth).toBe(`Bearer ${MOONMATH_KEY}`);

    expect(modelService.isMoonmathModel('deepseek-v4.1-flash')).toBe(true);
    expect(modelService.isMoonmathModel('zro/deepseek-v4.1-flash')).toBe(false);
  });

  it('Naga는 문자열 가격 0인 서빙 중 무료 채팅 모델만 합친다', async () => {
    const models = await modelService.getFreeModels({ forceRefresh: true });
    const ids = models.map((model) => model.id);
    expect(ids).toContain('z-ai/glm-5.3:free');
    expect(ids).not.toContain('openai/gpt-6.1-sol');
    // price 0 + max_price > 0인 마켓플레이스 모델은 과금될 수 있어 제외한다.
    expect(ids).not.toContain('google/gemini-2.5-pro');
    expect(modelService.isNagaModel('google/gemini-2.5-pro')).toBe(false);
    expect(ids).not.toContain('nvidia/nemotron-3:free');
    expect(ids).not.toContain('text-embedding-3:free');

    const glm = models.find((model) => model.id === 'z-ai/glm-5.3:free');
    expect(glm?.providerName).toBe('Naga');
    expect(glm?.supportsTools).toBe(true);
    expect(glm?.contextLengthFormatted).toBe('131K tokens');
    expect(modelService.isNagaModel('z-ai/glm-5.3:free')).toBe(true);
  });

  it('xKiro는 access_tier=free이면서 가격 0인 채팅 모델만 합친다', async () => {
    const models = await modelService.getFreeModels({ forceRefresh: true });
    const ids = models.map((model) => model.id);
    expect(ids).toContain('deepseek/deepseek-v4.1-flash-free');
    expect(ids).not.toContain('qwen/qwen3.8-max:free');
    expect(ids).not.toContain('openai/gpt-6.1-sol');
    expect(ids).not.toContain('image-gen-free');

    const deepseek = models.find((model) => model.id === 'deepseek/deepseek-v4.1-flash-free');
    expect(deepseek?.providerName).toBe('xKiro');
    expect(deepseek?.supportsTools).toBe(true);
    expect(deepseek?.supportsReasoning).toBe(true);
    expect(modelService.isXkiroModel('deepseek/deepseek-v4.1-flash-free')).toBe(true);
  });

  it('/v1/models 응답에 owned_by가 실리고 자동 선택 후보에서는 제외된다', async () => {
    await modelService.getFreeModels({ forceRefresh: true });
    const response = await app.handle(new Request('http://localhost/v1/models'));
    const json = (await response.json()) as {
      data: Array<{ id: string; owned_by?: string }>;
    };
    expect(json.data.find((m) => m.id === 'deepseek-4.1')?.owned_by).toBe('reportist');
    expect(json.data.some((m) => m.id === 'deepseek/deepseek-v4.1-flash:free')).toBe(false);
    expect(json.data.some((m) => m.id === 'deepseek-v4.1-flash')).toBe(false);
    expect(json.data.some((m) => m.id === 'deepseek/deepseek-v4.1-flash-free')).toBe(false);
    expect(
      json.data.filter((m) => m.id.toLowerCase().includes('deepseek')).map((m) => m.id)
    ).toEqual(['deepseek-4.1']);
    expect(json.data.find((m) => m.id === 'z-ai/glm-5.3:free')?.owned_by).toBe('naga');

    // 출처가 기록된 모델은 타 제공사 슬롯 404로 전역 제외되지 않는다.
    modelService.markModelUnavailable('z-ai/glm-5.3:free');
    expect(modelService.isModelUnavailable('z-ai/glm-5.3:free')).toBe(false);

    // 명시 선택 전용이라 자동 후보에서 뽑지 않는다.
    const free = await modelService.getFreeModels();
    const best = await modelService.selectBestModel({
      outputModality: 'text',
      excludeIds: free
        .filter(
          (model) =>
            !modelService.isTokenharborModel(model.id) &&
            !modelService.isMoonmathModel(model.id) &&
            !modelService.isNagaModel(model.id) &&
            !modelService.isXkiroModel(model.id)
        )
        .map((m) => m.id),
    });
    expect(best).toBeNull();
  });

  it('TokenHarbor/MoonMath 키가 없으면 목록을 조회하지 않는다', async () => {
    modelService.setTokenharborKeyResolver(() => null);
    modelService.setMoonmathKeyResolver(() => null);
    const models = await modelService.getFreeModels({ forceRefresh: true });
    const ids = models.map((model) => model.id);
    expect(ids).not.toContain('deepseek/deepseek-v4.1-flash:free');
    expect(ids).not.toContain('deepseek-v4.1-flash');
    expect(tokenharborCatalogCalls).toBe(0);
    expect(moonmathCatalogCalls).toBe(0);
    // 공개 목록 제공사는 키 없이도 합쳐진다.
    expect(ids).toContain('z-ai/glm-5.3:free');
    expect(ids).toContain('deepseek/deepseek-v4.1-flash-free');
  });
});

describe('추가 제공사 직통 라우팅', () => {
  beforeEach(() => {
    resetModelCache();
    clearNewProviderIds();
    registerResolvers();
  });

  afterAll(() => {
    fetchSpy?.mockRestore();
    modelService.setTokenharborKeyResolver(null);
    modelService.setMoonmathKeyResolver(null);
    clearNewProviderIds();
  });

  const chatCompletionResponse = (model: string) =>
    jsonResponse({
      id: 'chatcmpl-additional-1',
      object: 'chat.completion',
      model,
      choices: [
        {
          index: 0,
          message: { role: 'assistant', content: '추가 제공사 응답' },
          finish_reason: 'stop',
        },
      ],
      usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 },
    });

  const captureChat = () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    fetchSpy?.mockImplementation((async (
      input: Parameters<typeof fetch>[0],
      init?: RequestInit
    ) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      calls.push({ url, init });
      return chatCompletionResponse('upstream-model');
    }) as unknown as typeof fetch);
    return calls;
  };

  it('카탈로그 모델 명시 요청은 각 제공사 키로 직통한다', async () => {
    installCatalogFetch();
    await modelService.getFreeModels({ forceRefresh: true });
    const calls = captureChat();

    const cases = [
      {
        provider: 'tokenharbor' as const,
        key: TOKENHARBOR_KEY,
        model: 'deepseek/deepseek-v4.1-flash:free',
        url: 'https://tokenharbor.ai/v1/chat/completions',
      },
      {
        provider: 'moonmath' as const,
        key: MOONMATH_KEY,
        model: 'deepseek-v4.1-flash',
        url: 'https://zro.moonmath.ai/v1/chat/completions',
      },
      {
        provider: 'naga' as const,
        key: 'naga_testkey12345678',
        model: 'z-ai/glm-5.3:free',
        url: 'https://api.naga.ac/v1/chat/completions',
      },
      {
        provider: 'xkiro' as const,
        key: 'xk_testkey12345678',
        model: 'deepseek/deepseek-v4.1-flash-free',
        url: 'https://api.xkiro.com/v1/chat/completions',
      },
    ];

    for (const testCase of cases) {
      calls.length = 0;
      const service = new ProxyService(undefined, [
        { provider: testCase.provider, keys: [testCase.key] },
      ]);
      const result = await service.chat({
        model: testCase.model,
        messages: [{ role: 'user', content: '안녕' }],
      });
      expect('error' in result ? result.error.code : null).toBeNull();
      expect(calls).toHaveLength(1);
      expect(calls[0]?.url).toBe(testCase.url);
      const headers = (calls[0]?.init?.headers ?? {}) as Record<string, string>;
      expect(headers.Authorization).toBe(`Bearer ${testCase.key}`);
      const body = JSON.parse(String(calls[0]?.init?.body ?? '{}')) as Record<string, unknown>;
      expect(body.model).toBe(testCase.model);
    }
  });

  it('제공사 접두 명시 요청도 업스트림 id를 벗겨 직통한다 (카탈로그에 없어도)', async () => {
    installCatalogFetch();
    await modelService.getFreeModels({ forceRefresh: true });
    const calls = captureChat();

    const prefixed = [
      {
        provider: 'tokenharbor' as const,
        key: TOKENHARBOR_KEY,
        model: 'tokenharbor/deepseek/deepseek-v4-pro',
        upstream: 'deepseek/deepseek-v4-pro',
      },
      {
        provider: 'moonmath' as const,
        key: MOONMATH_KEY,
        model: 'moonmath/deepseek-v4-pro',
        upstream: 'deepseek-v4-pro',
      },
      {
        provider: 'naga' as const,
        key: 'naga_testkey12345678',
        model: 'naga/z-ai/glm-5.3',
        upstream: 'z-ai/glm-5.3',
      },
      {
        provider: 'xkiro' as const,
        key: 'xk_testkey12345678',
        model: 'xkiro/deepseek/deepseek-v4-pro',
        upstream: 'deepseek/deepseek-v4-pro',
      },
    ];

    for (const testCase of prefixed) {
      calls.length = 0;
      const service = new ProxyService(undefined, [
        { provider: testCase.provider, keys: [testCase.key] },
      ]);
      const result = await service.chat({
        model: testCase.model,
        messages: [{ role: 'user', content: '안녕' }],
      });
      expect('error' in result ? result.error.code : null).toBeNull();
      expect(calls).toHaveLength(1);
      const body = JSON.parse(String(calls[0]?.init?.body ?? '{}')) as Record<string, unknown>;
      expect(body.model).toBe(testCase.upstream);
    }
  });

  it('BYOK 패스스루(UI 테스트)는 제공사 엔드포인트와 기본 모델을 쓴다', async () => {
    const urls: string[] = [];
    const bodies: Array<Record<string, unknown>> = [];
    fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (
      input: Parameters<typeof fetch>[0],
      init?: RequestInit
    ) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      urls.push(url);
      bodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
      return chatCompletionResponse('upstream-model');
    }) as unknown as typeof fetch);

    const cases = [
      {
        provider: 'tokenharbor',
        key: TOKENHARBOR_KEY,
        url: 'https://tokenharbor.ai/v1/chat/completions',
        defaultModel: 'deepseek-v4.1-flash:free',
      },
      {
        provider: 'moonmath',
        key: MOONMATH_KEY,
        url: 'https://zro.moonmath.ai/v1/chat/completions',
        defaultModel: 'deepseek-v4.1-flash',
      },
      {
        provider: 'naga',
        key: 'naga_testkey12345678',
        url: 'https://api.naga.ac/v1/chat/completions',
        defaultModel: 'z-ai/glm-5.3:free',
      },
      {
        provider: 'xkiro',
        key: 'xk_testkey12345678',
        url: 'https://api.xkiro.com/v1/chat/completions',
        defaultModel: 'deepseek/deepseek-v4.1-flash-free',
      },
    ];

    for (const testCase of cases) {
      urls.length = 0;
      bodies.length = 0;
      const result = await proxyService.chatPassThrough(
        { messages: [{ role: 'user', content: '안녕' }] },
        { provider: testCase.provider, apiKey: testCase.key }
      );
      expect('error' in result ? result.error.code : null).toBeNull();
      expect(urls[0]).toBe(testCase.url);
      expect(bodies[0]?.model).toBe(testCase.defaultModel);
    }
  });
});

describe('ProviderModelCatalog - 추가 제공사', () => {
  afterAll(() => {
    clearNewProviderIds();
  });

  const catalogFetch = (handler: (url: string) => unknown) =>
    (async (input: Parameters<typeof fetch>[0]) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      return jsonResponse({ data: handler(url) });
    }) as unknown as typeof fetch;

  it('TokenHarbor는 인증 키가 있을 때만 무료 모델을 목록에 올린다', async () => {
    const catalog = new ProviderModelCatalog(
      catalogFetch((url) => (url.includes('tokenharbor.ai') ? TOKENHARBOR_FIXTURE : []))
    );
    const noKey = await catalog.listModels('tokenharbor', { resolveKey: async () => null });
    expect(noKey).toHaveLength(0);

    const models = await catalog.listModels('tokenharbor', {
      resolveKey: async () => TOKENHARBOR_KEY,
      forceRefresh: true,
    });
    expect(models.map((m) => m.id)).toEqual(
      expect.arrayContaining(['deepseek/deepseek-v4.1-flash:free', 'qwen/qwen3.5-flash:free'])
    );
    expect(models.map((m) => m.id)).not.toContain('anthropic/claude-opus-5.5');
    expect(modelService.isTokenharborModel('deepseek/deepseek-v4.1-flash:free')).toBe(true);
  });

  it('MoonMath는 zro/ 별칭을 제외하고 전 모델을 목록에 올린다', async () => {
    const catalog = new ProviderModelCatalog(
      catalogFetch((url) => (url.includes('moonmath.ai') ? MOONMATH_FIXTURE : []))
    );
    const models = await catalog.listModels('moonmath', {
      resolveKey: async () => MOONMATH_KEY,
    });
    expect(models.map((m) => m.id)).toContain('deepseek-v4.1-flash');
    expect(models.map((m) => m.id)).not.toContain('zro/deepseek-v4.1-flash');
    expect(modelService.isMoonmathModel('deepseek-v4.1-flash')).toBe(true);
  });

  it('Naga/xKiro는 공개 목록에서 무료 채팅 모델만 추린다', async () => {
    const catalog = new ProviderModelCatalog(
      catalogFetch((url) => {
        if (url.includes('api.naga.ac')) return NAGA_FIXTURE;
        if (url.includes('api.xkiro.com')) return XKIRO_FIXTURE;
        return [];
      })
    );

    const naga = await catalog.listModels('naga');
    expect(naga.map((m) => m.id)).toEqual(['z-ai/glm-5.3:free']);
    expect(naga[0]?.supportsTools).toBe(true);
    expect(modelService.isNagaModel('z-ai/glm-5.3:free')).toBe(true);

    const xkiro = await catalog.listModels('xkiro');
    expect(xkiro.map((m) => m.id)).toEqual(['deepseek/deepseek-v4.1-flash-free']);
    expect(xkiro[0]?.supportsReasoning).toBe(true);
    expect(modelService.isXkiroModel('deepseek/deepseek-v4.1-flash-free')).toBe(true);
  });
});
