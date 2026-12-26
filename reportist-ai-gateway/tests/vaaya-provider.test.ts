// tests/vaaya-provider.test.ts - Vaaya 제공사 카탈로그 병합과 직통 라우팅 검증
//
// 실제 네트워크는 호출하지 않는다: 전 제공사 카탈로그 URL을 픽스처로 대체하고,
// 채팅 호출은 Vaaya URL로 가는 요청만 가로챈다.

import { afterAll, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { app } from '../src/app.ts';
import { modelService } from '../src/domain/models/ModelService.ts';
import { ProxyService, proxyService } from '../src/domain/proxy/ProxyService.ts';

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

// Vaaya 공개 목록(GET /api/llm/v1/models)의 실제 형태: id/object/created/owned_by만 있다.
const VAAYA_FIXTURE = [
  { id: 'vaaya/free', object: 'model', created: 1796860800, owned_by: 'vaaya' },
  { id: 'openai/gpt-oss-20b:free', object: 'model', created: 1796860800, owned_by: 'openai' },
  { id: 'hexgrad/kokoro-82m:free', object: 'model', created: 1796860800, owned_by: 'hexgrad' },
  {
    id: 'openai/whisper-large-v3-turbo:free',
    object: 'model',
    created: 1796860800,
    owned_by: 'openai',
  },
  // 유료 티어 별칭과 유료 모델은 무료 카탈로그에 올리지 않는다.
  { id: 'vaaya/cheap', object: 'model', created: 1796860800, owned_by: 'vaaya' },
  { id: 'vaaya/mid', object: 'model', created: 1796860800, owned_by: 'vaaya' },
  { id: 'anthropic/claude-opus-5.5', object: 'model', created: 1796860800, owned_by: 'anthropic' },
];

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

function catalogFetchImpl(input: Parameters<typeof fetch>[0]) {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (url.includes('/api/frontend/v1/models/find')) {
    return jsonResponse({ data: { endpoint_perf: {}, models: [] } });
  }
  if (url.includes('vaaya.ai/api/llm/v1/models')) {
    return jsonResponse({ data: VAAYA_FIXTURE });
  }
  if (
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

let fetchSpy: ReturnType<typeof spyOn> | null = null;

describe('Vaaya 카탈로그 병합', () => {
  beforeEach(() => {
    resetModelCache();
    fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (
      input: Parameters<typeof fetch>[0]
    ) => catalogFetchImpl(input)) as unknown as typeof fetch);
  });

  afterAll(() => {
    fetchSpy?.mockRestore();
  });

  it('무료 모델만 /v1/models 카탈로그에 합치고 유료 티어/모델은 제외한다', async () => {
    const models = await modelService.getFreeModels({ forceRefresh: true });
    const ids = models.map((model) => model.id);
    expect(ids).toContain('vaaya/free');
    expect(ids).toContain('openai/gpt-oss-20b:free');
    expect(ids).toContain('hexgrad/kokoro-82m:free');
    expect(ids).toContain('openai/whisper-large-v3-turbo:free');
    expect(ids).not.toContain('vaaya/cheap');
    expect(ids).not.toContain('vaaya/mid');
    expect(ids).not.toContain('anthropic/claude-opus-5.5');

    // 음성 전용 모델은 출력 모달리티가 채팅으로 잡히지 않는다.
    const kokoro = models.find((model) => model.id === 'hexgrad/kokoro-82m:free');
    expect(kokoro?.isSpeechGenerationModel).toBe(true);
    expect(kokoro?.outputModalities).toEqual(['speech']);
    const whisper = models.find((model) => model.id === 'openai/whisper-large-v3-turbo:free');
    expect(whisper?.isTranscriptionModel).toBe(true);
    expect(whisper?.outputModalities).toEqual(['transcription']);

    // 출처 추적: Vaaya 전용 모델은 Vaaya로, 유료 모델은 어디에도 속하지 않는다.
    expect(modelService.isVaayaFreeModel('vaaya/free')).toBe(true);
    expect(modelService.isVaayaFreeModel('hexgrad/kokoro-82m:free')).toBe(true);
    expect(modelService.isVaayaFreeModel('vaaya/cheap')).toBe(false);
    expect(modelService.isVaayaFreeModel('test/openrouter-only:free')).toBe(false);

    // /v1/models 응답에도 Vaaya 모델이 owned_by=vaaya로 실린다.
    const response = await app.handle(new Request('http://localhost/v1/models'));
    const json = (await response.json()) as {
      data: Array<{ id: string; object?: string; owned_by?: string }>;
    };
    const vaayaFree = json.data.find((model) => model.id === 'vaaya/free');
    expect(vaayaFree?.object).toBe('model');
    expect(vaayaFree?.owned_by).toBe('vaaya');
    expect(json.data.some((model) => model.id === 'vaaya/cheap')).toBe(false);

    // Vaaya 전용 모델은 타 제공사 슬롯 404로 카탈로그에서 전역 제외되지 않는다.
    modelService.markModelUnavailable('vaaya/free');
    expect(modelService.isModelUnavailable('vaaya/free')).toBe(false);
    const after = await modelService.getFreeModels();
    expect(after.map((model) => model.id)).toContain('vaaya/free');

    // 자동 선택 후보에서는 Vaaya 모델을 뽑지 않는다 (명시 선택 전용).
    const best = await modelService.selectBestModel({
      outputModality: 'text',
      excludeIds: after.filter((model) => !model.id.startsWith('vaaya/')).map((m) => m.id),
    });
    expect(best).toBeNull();
  });
});

describe('Vaaya 직통 라우팅', () => {
  beforeEach(() => {
    resetModelCache();
  });

  afterAll(() => {
    fetchSpy?.mockRestore();
  });

  it('vaaya/free 명시 요청은 통합 풀을 거치지 않고 Vaaya 키로 직통한다', async () => {
    // 카탈로그를 먼저 priming해 findModelById가 캐시에서 답하게 한다.
    fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (
      input: Parameters<typeof fetch>[0]
    ) => catalogFetchImpl(input)) as unknown as typeof fetch);
    await modelService.getFreeModels({ forceRefresh: true });

    const calls: Array<{ url: string; init?: RequestInit }> = [];
    fetchSpy.mockImplementation((async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      calls.push({ url, init });
      return jsonResponse({
        id: 'chatcmpl-vaaya-1',
        object: 'chat.completion',
        model: 'vaaya/free',
        choices: [
          {
            index: 0,
            message: { role: 'assistant', content: 'Vaaya 응답' },
            finish_reason: 'stop',
          },
        ],
        usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 },
      });
    }) as unknown as typeof fetch);

    const service = new ProxyService(undefined, [
      { provider: 'vaaya', keys: ['vaaya_sk_testkey123'] },
    ]);
    const result = await service.chat({
      model: 'vaaya/free',
      messages: [{ role: 'user', content: '안녕' }],
    });

    expect('error' in result ? result.error.code : null).toBeNull();
    if (!('error' in result)) {
      expect(result.choices[0]?.message?.content).toBe('Vaaya 응답');
    }
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('https://vaaya.ai/api/llm/v1/chat/completions');
    const headers = (calls[0]?.init?.headers ?? {}) as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer vaaya_sk_testkey123');
    const body = JSON.parse(String(calls[0]?.init?.body ?? '{}')) as Record<string, unknown>;
    expect(body.model).toBe('vaaya/free');
  });

  it('유료 티어 vaaya/cheap 명시 요청도 Vaaya로 직통한다 (카탈로그에 없어도)', async () => {
    fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (
      input: Parameters<typeof fetch>[0]
    ) => catalogFetchImpl(input)) as unknown as typeof fetch);
    await modelService.getFreeModels({ forceRefresh: true });

    const bodies: Array<Record<string, unknown>> = [];
    fetchSpy.mockImplementation((async (
      _input: Parameters<typeof fetch>[0],
      init?: RequestInit
    ) => {
      bodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
      return jsonResponse({
        id: 'chatcmpl-vaaya-2',
        object: 'chat.completion',
        model: 'vaaya/cheap',
        choices: [
          {
            index: 0,
            message: { role: 'assistant', content: 'cheap 응답' },
            finish_reason: 'stop',
          },
        ],
        usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 },
      });
    }) as unknown as typeof fetch);

    const service = new ProxyService(undefined, [
      { provider: 'vaaya', keys: ['vaaya_sk_testkey123'] },
    ]);
    const result = await service.chat({
      model: 'vaaya/cheap',
      messages: [{ role: 'user', content: '안녕' }],
    });

    expect('error' in result ? result.error.code : null).toBeNull();
    expect(bodies[0]?.model).toBe('vaaya/cheap');
  });

  it('본문이 512KB를 넘으면 별칭 후보 중 Vaaya를 건너뛰고 다른 후보를 쓴다', async () => {
    const vaayaCalls: string[] = [];
    const sandbaseCalls: string[] = [];
    fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (
      input: Parameters<typeof fetch>[0]
    ) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('vaaya.ai')) {
        vaayaCalls.push(url);
        return new Response(JSON.stringify({ error: 'Request body exceeds 512KB' }), {
          status: 413,
          headers: { 'content-type': 'application/json' },
        });
      }
      sandbaseCalls.push(url);
      return jsonResponse({
        id: 'chatcmpl-sandbase-1',
        object: 'chat.completion',
        model: 'deepseek/deepseek-v4.1-flash:free',
        choices: [
          {
            index: 0,
            message: { role: 'assistant', content: 'SandBase 응답' },
            finish_reason: 'stop',
          },
        ],
        usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 },
      });
    }) as unknown as typeof fetch);

    const aliasSpy = spyOn(modelService, 'resolvePublicModelAliasCandidates').mockResolvedValue([
      'vaaya/free',
      'deepseek/deepseek-v4.1-flash:free',
    ]);
    const sandbaseSpy = spyOn(modelService, 'isSandbaseModel').mockImplementation(
      (id: string) => id === 'deepseek/deepseek-v4.1-flash:free'
    );
    // 다른 테스트가 남긴 Vaaya 무료 출처 집합에 같은 id가 들어 있을 수 있어 명시적으로 고정한다.
    const vaayaFreeSpy = spyOn(modelService, 'isVaayaFreeModel').mockImplementation(
      (id: string) => id === 'vaaya/free'
    );
    try {
      const service = new ProxyService(undefined, [
        { provider: 'vaaya', keys: ['vaaya_sk_testkey123'] },
        { provider: 'sandbase', keys: ['sb_testkey12345678'] },
      ]);
      const bigPrompt = '가'.repeat(200_000);
      const result = await service.chat({
        model: 'deepseek-4.1',
        messages: [{ role: 'user', content: bigPrompt }],
      });

      expect('error' in result ? result.error.code : null).toBeNull();
      expect(vaayaCalls).toHaveLength(0);
      expect(sandbaseCalls).toHaveLength(1);
    } finally {
      aliasSpy.mockRestore();
      sandbaseSpy.mockRestore();
      vaayaFreeSpy.mockRestore();
    }
  });

  it('BYOK 패스스루(UI 테스트)도 Vaaya 엔드포인트와 vaaya/free 기본 모델을 쓴다', async () => {
    const calls: Array<{ url: string }> = [];
    fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (
      input: Parameters<typeof fetch>[0]
    ) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      calls.push({ url });
      return jsonResponse({
        id: 'chatcmpl-vaaya-3',
        object: 'chat.completion',
        model: 'vaaya/free',
        choices: [
          {
            index: 0,
            message: { role: 'assistant', content: '패스스루 응답' },
            finish_reason: 'stop',
          },
        ],
        usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 },
      });
    }) as unknown as typeof fetch);

    const result = await proxyService.chatPassThrough(
      { messages: [{ role: 'user', content: '안녕' }] },
      { provider: 'vaaya', apiKey: 'vaaya_sk_testkey123' }
    );

    expect('error' in result ? result.error.code : null).toBeNull();
    expect(calls[0]?.url).toBe('https://vaaya.ai/api/llm/v1/chat/completions');
  });
});
