// provider-model-catalog.test.ts - 제공사별 실제 사용 가능 모델 목록 변환 검증
import { describe, expect, spyOn, test, vi } from 'bun:test';
import { modelService } from '../src/domain/models/ModelService.ts';
import { ProviderModelCatalog } from '../src/domain/models/ProviderModelCatalog.ts';
import type { FreeModelMeta } from '../src/domain/types.ts';

function zenResponse(data: unknown[]): Response {
  return new Response(JSON.stringify({ data }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

const zenFixture = [
  {
    id: 'hy4-flash-free',
    name: 'Hy4 flash Free',
    type: 'chat',
    modalities: { input: ['text', 'image/png'], output: ['text'] },
    capabilities: {
      tools: { supported: true },
      reasoning: { supported: true, effort: ['none', 'high'] },
    },
    limit: { context: 1048576 },
    cost: { text: { input: { price: 0 }, output: { price: 0 } } },
  },
  {
    id: 'paid-chat',
    name: 'Paid Chat',
    type: 'chat',
    modalities: { input: ['text'], output: ['text'] },
    capabilities: { tools: { supported: false }, reasoning: { supported: false } },
    limit: { context: 128000 },
    cost: { text: { input: { price: 0.001 }, output: { price: 0.002 } } },
  },
  {
    id: 'jev-1.13-free',
    name: 'Jev 1.13 Free',
    type: 'decision',
    modalities: { input: ['text'], output: ['decision'] },
    cost: { text: { input: { price: 0 }, output: { price: 0 } } },
  },
  {
    id: 'voice-free',
    name: 'Voice Free',
    type: 'chat',
    modalities: { input: ['text'], output: ['audio'] },
    cost: { text: { input: { price: 0 }, output: { price: 0 } } },
  },
];

describe('ProviderModelCatalog - OpenCode(Zen)', () => {
  test('채팅 타입 + 텍스트 출력 + 비용 0인 모델만 추리고 MIME을 정규화한다', async () => {
    const catalog = new ProviderModelCatalog((async () =>
      zenResponse(zenFixture)) as unknown as typeof fetch);
    const models = await catalog.listModels('opencode', {
      keyHash: 'abcd1234',
      resolveKey: async () => 'oc-test-key',
    });
    expect(models.map((m) => m.id)).toEqual(['hy4-flash-free']);
    expect(models[0]?.inputModalities).toEqual(['text', 'image']);
    expect(models[0]?.supportedEfforts).toEqual(['none', 'high']);
    expect(models[0]?.contextLengthFormatted).toBe('1M tokens');
    expect(models[0]?.supportsTools).toBe(true);
  });

  test('키가 없으면 빈 목록을 반환한다', async () => {
    const catalog = new ProviderModelCatalog((async () =>
      zenResponse(zenFixture)) as unknown as typeof fetch);
    const models = await catalog.listModels('opencode', {
      keyHash: 'abcd1234',
      resolveKey: async () => null,
    });
    expect(models).toEqual([]);
  });

  test('캐시 TTL 안에서는 재조회하지 않고 forceRefresh에서만 다시 조회한다', async () => {
    const fetchSpy = vi.fn(async () => zenResponse(zenFixture));
    const catalog = new ProviderModelCatalog(fetchSpy as unknown as typeof fetch);
    const opts = { keyHash: 'abcd1234', resolveKey: async () => 'oc-test-key' };
    await catalog.listModels('opencode', opts);
    await catalog.listModels('opencode', opts);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    await catalog.listModels('opencode', { ...opts, forceRefresh: true });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });
});

describe('ProviderModelCatalog - Kilo', () => {
  test('isFree=true + pricing 0 + 텍스트 출력만 추리고 tools 필수 모델은 제외한다', async () => {
    const fixture = [
      {
        id: 'meta/muse-ember-1.1:free',
        name: 'Muse Ember 1.1 (free)',
        architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] },
        top_provider: { context_length: 1048576 },
        pricing: { prompt: '0', completion: '0' },
        isFree: true,
        supported_parameters: ['tools', 'reasoning'],
        reasoning: { supported_efforts: ['none', 'high'] },
      },
      // tools 배열이 필수인 도구 전용 모델은 텍스트 채팅으로 호출하면 400을 반환하므로 제외한다.
      {
        id: 'scaledown/toolcall:free',
        name: 'ScaleDown: Toolcall (free)',
        architecture: { input_modalities: ['text'], output_modalities: ['text'] },
        pricing: { prompt: '0', completion: '0' },
        isFree: true,
        supported_parameters: ['tools', 'tool_choice'],
      },
      {
        id: 'scaledown/toolcall-fast:free',
        name: 'ScaleDown: Toolcall Fast (free)',
        architecture: { input_modalities: ['text'], output_modalities: ['text'] },
        pricing: { prompt: '0', completion: '0' },
        isFree: true,
        supported_parameters: ['tools', 'tool_choice'],
      },
      {
        // 일반 채팅 모델은 일시적인 업스트림 429와 무관하게 목록에 남긴다.
        id: 'z-ai/glm-5.3:free',
        name: 'Z.ai: GLM 5.3 (free)',
        architecture: { input_modalities: ['text'], output_modalities: ['text'] },
        pricing: { prompt: '0', completion: '0' },
        isFree: true,
        supported_parameters: ['temperature', 'tools', 'tool_choice', 'reasoning'],
      },
      {
        // 토큰 가격이 0으로 기재돼도 isFree=false인 유료 쌍둥이 변형은 제외한다.
        // 호출하면 크레딧을 요구하며 402를 반환해 무료 목록에 섞으면 안 된다.
        id: 'scaledown/toolcall',
        name: 'ScaleDown: Toolcall',
        architecture: { input_modalities: ['text'], output_modalities: ['text'] },
        pricing: { prompt: '0', completion: '0' },
        isFree: false,
        supported_parameters: ['tools', 'tool_choice'],
      },
      {
        id: 'paid/model',
        name: 'Paid',
        architecture: { input_modalities: ['text'], output_modalities: ['text'] },
        pricing: { prompt: '0.001', completion: '0.002' },
        supported_parameters: [],
      },
      {
        id: 'google/lyria-3-pro-preview',
        name: 'Lyria',
        architecture: { input_modalities: ['text'], output_modalities: ['audio'] },
        pricing: { prompt: '0', completion: '0' },
        supported_parameters: [],
      },
    ];
    const catalog = new ProviderModelCatalog(
      (async () =>
        new Response(JSON.stringify({ data: fixture }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })) as unknown as typeof fetch
    );
    const models = await catalog.listModels('kilo');
    expect(models.map((m) => m.id)).toEqual(['meta/muse-ember-1.1:free', 'z-ai/glm-5.3:free']);
    expect(models[0]?.contextLengthFormatted).toBe('1M tokens');
    expect(models[0]?.supportsTools).toBe(true);
    expect(models[0]?.supportedEfforts).toEqual(['none', 'high']);
  });

  test('순수 모델명 코어로 찾은 AA 지표를 목록에 실어 반환한다', async () => {
    const fixture = [
      {
        id: 'upstage/solar-mini-4-5-free',
        name: 'Upstage: Solar Mini 4.5 (free)',
        architecture: { input_modalities: ['text'], output_modalities: ['text'] },
        top_provider: { context_length: 524288 },
        pricing: { prompt: '0', completion: '0' },
        isFree: true,
        supported_parameters: ['tools'],
      },
      {
        id: 'stealth/glyph-cluster',
        name: 'Glyph Cluster',
        architecture: { input_modalities: ['text'], output_modalities: ['text'] },
        pricing: { prompt: '0', completion: '0' },
        isFree: true,
        supported_parameters: [],
      },
    ];
    const catalog = new ProviderModelCatalog(
      (async () =>
        new Response(JSON.stringify({ data: fixture }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })) as unknown as typeof fetch,
      (modelId) =>
        modelId === 'upstage/solar-mini-4-5-free'
          ? { intelligenceIndex: 24, codingIndex: null, agenticIndex: null }
          : null
    );
    const models = await catalog.listModels('kilo');
    expect(models.map((m) => m.id)).toEqual([
      'upstage/solar-mini-4-5-free',
      'stealth/glyph-cluster',
    ]);
    expect(models[0]?.intelligenceIndex).toBe(24);
    expect(models[1]?.intelligenceIndex).toBeNull();
  });
});

describe('ProviderModelCatalog - OpenRouter', () => {
  test('UI 테스트 경로가 없는 전용 출력 모델과 tools 필수 모델은 제외한다', async () => {
    // decisions/embeddings/rerank 모델은 chat/completions가 아니라 전용 엔드포인트를 써서
    // UI 테스트 채팅으로 보내면 400을 반환한다. image/speech/transcription은 전용 테스트 경로가 있다.
    const fixture = [
      {
        id: 'z-ai/glm-5.3:free',
        name: 'Z.ai: GLM 5.3 (free)',
        outputModalities: ['text'],
        intelligenceIndex: 32,
        codingIndex: 40,
        agenticIndex: 20,
      },
      {
        id: 'antdigital/lingdt-decision-fast-1.0:free',
        name: 'Ant Digital: LingDT Decision Fast 1.0 (free)',
        outputModalities: ['decisions'],
      },
      {
        id: 'nvidia/nemotron-3.5-embed-8b:free',
        name: 'NVIDIA Nemotron 3.5 Embed 8B (free)',
        outputModalities: ['embeddings'],
      },
      {
        id: 'nvidia/nemotron-3.5-rerank-8b:free',
        name: 'NVIDIA Nemotron 3.5 Rerank 8B (free)',
        outputModalities: ['rerank'],
      },
      {
        id: 'scaledown/toolcall:free',
        name: 'ScaleDown: Toolcall (free)',
        outputModalities: ['text'],
      },
      {
        id: 'some/image-gen:free',
        name: 'Some: Image Gen (free)',
        outputModalities: ['image'],
        isImageGenerationModel: true,
      },
      {
        id: 'some/voice:free',
        name: 'Some: Voice (free)',
        outputModalities: ['speech'],
        isSpeechGenerationModel: true,
      },
      {
        id: 'some/transcribe:free',
        name: 'Some: Transcribe (free)',
        outputModalities: ['transcription'],
        isTranscriptionModel: true,
      },
    ] as unknown as FreeModelMeta[];
    const spy = spyOn(modelService, 'getFreeModels').mockImplementation(
      (async () => fixture) as unknown as typeof modelService.getFreeModels
    );
    // 앞 테스트에서 채워진 출처 집합(Kilo/Orca 전용 id)과 무관하게 이 픽스처만으로 판단한다.
    const kiloSpy = spyOn(modelService, 'isKiloFreeModel').mockReturnValue(false);
    const orcaSpy = spyOn(modelService, 'isOrcaRouterFreeModel').mockReturnValue(false);
    try {
      const catalog = new ProviderModelCatalog();
      const models = await catalog.listModels('openrouter');
      expect(models.map((m) => m.id)).toEqual([
        'z-ai/glm-5.3:free',
        'some/image-gen:free',
        'some/voice:free',
        'some/transcribe:free',
      ]);
      // 성능 지표는 카탈로그 메타에서 그대로 테스트 목록으로 전달한다.
      expect(models[0]?.intelligenceIndex).toBe(32);
      expect(models[0]?.codingIndex).toBe(40);
      expect(models[0]?.agenticIndex).toBe(20);
      expect(models[1]?.intelligenceIndex).toBeNull();
    } finally {
      spy.mockRestore();
      kiloSpy.mockRestore();
      orcaSpy.mockRestore();
    }
  });
});

describe('ProviderModelCatalog - Cline', () => {
  const clineFixture = [
    { id: 'z-ai/glm-5.3:free', object: 'model', created: 1796000000, owned_by: 'z-ai' },
    { id: 'google/gemma-4-31b-it:free', object: 'model', created: 1796000001, owned_by: 'google' },
    // tools 배열 필수 가드레일 모델은 UI 테스트에서 제외한다.
    { id: 'scaledown/toolcall:free', object: 'model', created: 1796000002, owned_by: 'scaledown' },
    // 공개 목록(OpenRouter 미러)에 있어도 Cline 채팅이 404를 반환해 제외하는 모델들:
    // openrouter/free(가상 라우터), beam, gemma :free.
    { id: 'openrouter/free', object: 'model', created: 1796000003, owned_by: 'openrouter' },
    {
      id: 'reflection/beam-1.0-501b-a23b',
      object: 'model',
      created: 1796000006,
      owned_by: 'reflection',
    },
    {
      id: 'nvidia/nemotron-3.5-lightning',
      object: 'model',
      created: 1796000007,
      owned_by: 'nvidia',
    },
    // ~ 별칭은 실모델(z-ai/glm-5.3:free)과 중복이라 제외한다.
    { id: '~z-ai/glm-latest:free', object: 'model', created: 1796000008, owned_by: '~z-ai' },
    { id: 'openai/gpt-6.3-astra', object: 'model', created: 1796000004, owned_by: 'openai' },
    { id: '', object: 'model', created: 1796000005, owned_by: 'unknown' },
  ];

  test('실제 호출 검증된 allowlist만 노출하고 미러 목록의 나머지 모델은 제외한다', async () => {
    let seenAuth: string | undefined;
    const catalog = new ProviderModelCatalog((async (_url: unknown, init?: RequestInit) => {
      seenAuth = (init?.headers as Record<string, string>)?.Authorization;
      return new Response(JSON.stringify({ data: clineFixture }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as unknown as typeof fetch);
    const models = await catalog.listModels('cline', {
      keyHash: 'cl123456',
      resolveKey: async () => 'sk_cline-test-key',
    });
    expect(seenAuth).toBe('Bearer sk_cline-test-key');
    // 검증된 allowlist(Nemotron Lightning/GLM 5.3 free)만 노출한다.
    // beam/gemma/router는 공개 목록에 있어도 결과에 없어야 한다.
    expect(models.map((m) => m.id)).toEqual(['nvidia/nemotron-3.5-lightning', 'z-ai/glm-5.3:free']);
    expect(models[0]?.name).toBe('Nemotron 3.5 Lightning Free');
    expect(models[0]?.supportsReasoning).toBe(false);
    expect(models[0]?.outputModalities).toEqual(['text']);
  });

  test('조회 실패 시 빈 목록을 반환한다', async () => {
    const catalog = new ProviderModelCatalog(
      (async () => new Response('boom', { status: 502 })) as unknown as typeof fetch
    );
    const models = await catalog.listModels('cline');
    expect(models).toEqual([]);
  });
});

describe('ProviderModelCatalog - OrcaRouter', () => {
  const orcaFixture = [
    {
      id: 'z-ai/glm-5.3-flash-free',
      canonical_slug: 'z-ai/glm-5.3-flash-free',
      name: 'Z.ai: GLM 5.3 Flash (Free)',
      context_length: 1000000,
      architecture: {
        modality: 'text+image+video->text',
        input_modalities: ['text', 'image', 'video'],
        output_modalities: ['text'],
      },
      pricing: { prompt: '0', completion: '0', request: '0.000000' },
      supported_parameters: ['tools', 'reasoning', 'temperature'],
    },
    {
      // 유료 모델은 테스트 클릭 과금 방지를 위해 목록에서 제외한다.
      id: 'openai/gpt-5',
      name: 'OpenAI: GPT-5',
      context_length: 400000,
      architecture: {
        modality: 'text+image->text',
        input_modalities: ['text', 'image'],
        output_modalities: ['text'],
      },
      pricing: { prompt: '0.0000012500', completion: '0.0000100000' },
      supported_parameters: ['tools'],
    },
    {
      // 토큰 가격은 0이지만 건당 요금(pricing.request)이 있는 이미지 모델은 유료다.
      id: 'google/gemini-3-pro-image-preview',
      name: 'Google: Nano Banana Pro (Gemini 3 Pro Image Preview)',
      context_length: 65536,
      architecture: {
        modality: 'text->image',
        input_modalities: ['text'],
        output_modalities: ['image', 'text'],
      },
      pricing: { prompt: '0', completion: '0', request: '0.240000' },
      supported_parameters: [],
    },
    {
      // -1 센티널 그룹은 라우팅 시점에 요금이 결정돼 일괄 제외한다(fusion 등 유료 라우터 혼합).
      id: 'orcarouter/fusion',
      name: 'orcarouter/fusion',
      context_length: 1000000,
      architecture: {
        modality: 'text->text',
        input_modalities: ['text'],
        output_modalities: ['text'],
      },
      pricing: { prompt: '-1', completion: '-1' },
      supported_parameters: [],
    },
    {
      // -1 센티널이라 무료가 보장되지 않아 제외한다 (allowance 소진 시 402).
      id: 'orcarouter/free',
      name: 'orcarouter/free',
      context_length: null,
      architecture: {
        modality: 'text->text',
        input_modalities: ['text'],
        output_modalities: ['text'],
      },
      pricing: { prompt: '-1', completion: '-1' },
      supported_parameters: [],
    },
    {
      id: 'some/image-gen',
      name: 'Some: Image Gen',
      context_length: null,
      architecture: {
        modality: 'text->image',
        input_modalities: ['text'],
        output_modalities: ['image'],
      },
      pricing: { prompt: '0.0000000000', completion: '0.0000000000' },
      supported_parameters: [],
    },
  ];

  test('pricing 0인 무료 모델만 추리고 모달리티/컨텍스트를 정규화한다', async () => {
    const catalog = new ProviderModelCatalog(
      (async () =>
        new Response(JSON.stringify({ data: orcaFixture }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })) as unknown as typeof fetch
    );
    const models = await catalog.listModels('orcarouter');
    expect(models.map((m) => m.id)).toEqual(['z-ai/glm-5.3-flash-free', 'some/image-gen']);
    expect(models[0]?.inputModalities).toEqual(['text', 'image', 'video']);
    expect(models[0]?.contextLengthFormatted).toBe('1M tokens');
    expect(models[0]?.supportsTools).toBe(true);
    expect(models[0]?.supportsReasoning).toBe(true);
  });

  test('조회 실패 시 빈 목록을 반환한다', async () => {
    const catalog = new ProviderModelCatalog(
      (async () => new Response('boom', { status: 502 })) as unknown as typeof fetch
    );
    const models = await catalog.listModels('orcarouter');
    expect(models).toEqual([]);
  });
});

describe('ProviderModelCatalog - Gemini', () => {
  const geminiFixture = [
    {
      name: 'models/gemini-3.5-flash-lite',
      displayName: 'Gemini 3.5 Flash Lite',
      inputTokenLimit: 1048576,
      supportedGenerationMethods: ['generateContent', 'streamGenerateContent'],
    },
    {
      name: 'models/gemini-3.1-flash-lite',
      displayName: 'Gemini 3.1 Flash Lite',
      inputTokenLimit: 1048576,
      supportedGenerationMethods: ['generateContent', 'streamGenerateContent'],
    },
    // 무료 쿼터가 없는 유료 전용 모델은 generateContent를 지원해도 제외한다.
    {
      name: 'models/gemini-4-carbon',
      displayName: 'Gemini 4 Carbon',
      inputTokenLimit: 1048576,
      supportedGenerationMethods: ['generateContent'],
    },
    {
      name: 'models/gemma-4-31b-it',
      displayName: 'Gemma 4 31B IT',
      inputTokenLimit: 262144,
      supportedGenerationMethods: ['generateContent'],
    },
    {
      name: 'models/gemini-3.5-flash-image',
      displayName: 'Gemini Flash Image',
      inputTokenLimit: 1048576,
      supportedGenerationMethods: ['generateContent'],
    },
    {
      name: 'models/text-embedding-004',
      displayName: 'Embedding',
      inputTokenLimit: 2048,
      supportedGenerationMethods: ['embedContent'],
    },
  ];

  test('generateContent 지원 gemini 텍스트 모델만 추리고 x-goog-api-key로 조회한다', async () => {
    let seenApiKey: string | null | undefined;
    const catalog = new ProviderModelCatalog((async (_url: unknown, init?: RequestInit) => {
      seenApiKey = (init?.headers as Record<string, string>)?.['x-goog-api-key'];
      return new Response(JSON.stringify({ models: geminiFixture }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as unknown as typeof fetch);
    const models = await catalog.listModels('gemini', {
      keyHash: 'gm123456',
      resolveKey: async () => 'gm-test-key',
    });
    expect(seenApiKey).toBe('gm-test-key');
    expect(models.map((m) => m.id)).toEqual(['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite']);
    expect(models[0]?.contextLengthFormatted).toBe('1M tokens');
    expect(models[0]?.supportsTools).toBe(true);
  });

  test('키가 없으면 빈 목록을 반환한다', async () => {
    const catalog = new ProviderModelCatalog(
      (async () =>
        new Response(JSON.stringify({ models: geminiFixture }), {
          status: 200,
        })) as unknown as typeof fetch
    );
    const models = await catalog.listModels('gemini', { resolveKey: async () => null });
    expect(models).toEqual([]);
  });
});

describe('ProviderModelCatalog - Vaaya', () => {
  // Vaaya 공개 목록의 실제 형태(id/created/owned_by만)와 같은 픽스처.
  const vaayaFixture = [
    { id: 'vaaya/free', object: 'model', created: 1796860800, owned_by: 'vaaya' },
    { id: 'openai/gpt-oss-20b:free', object: 'model', created: 1796860800, owned_by: 'openai' },
    { id: 'hexgrad/kokoro-82m:free', object: 'model', created: 1796860800, owned_by: 'hexgrad' },
    {
      id: 'openai/whisper-large-v3-turbo:free',
      object: 'model',
      created: 1796860800,
      owned_by: 'openai',
    },
    // 유료 티어 별칭은 선불 지갑 과금 대상이라 테스트 목록에서 제외한다.
    { id: 'vaaya/cheap', object: 'model', created: 1796860800, owned_by: 'vaaya' },
    {
      id: 'anthropic/claude-opus-5.5',
      object: 'model',
      created: 1796860800,
      owned_by: 'anthropic',
    },
  ];

  test('무료 모델만 추리고 음성 전용 모델의 출력 종류를 구분한다', async () => {
    let seenAuth: string | undefined;
    const catalog = new ProviderModelCatalog((async (_url: unknown, init?: RequestInit) => {
      seenAuth = (init?.headers as Record<string, string>)?.Authorization;
      return new Response(JSON.stringify({ data: vaayaFixture }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as unknown as typeof fetch);
    const models = await catalog.listModels('vaaya', {
      keyHash: 'vy123456',
      resolveKey: async () => 'vaaya_sk_testkey123',
    });
    expect(seenAuth).toBe('Bearer vaaya_sk_testkey123');
    expect(models.map((m) => m.id)).toEqual([
      'vaaya/free',
      'openai/gpt-oss-20b:free',
      'hexgrad/kokoro-82m:free',
      'openai/whisper-large-v3-turbo:free',
    ]);
    expect(models[0]?.name).toBe('Vaaya Free');
    expect(models[0]?.outputModalities).toEqual(['text']);
    expect(models.find((m) => m.id === 'hexgrad/kokoro-82m:free')?.isSpeechGenerationModel).toBe(
      true
    );
    expect(
      models.find((m) => m.id === 'openai/whisper-large-v3-turbo:free')?.isTranscriptionModel
    ).toBe(true);
  });

  test('조회 실패 시 빈 목록을 반환한다', async () => {
    const catalog = new ProviderModelCatalog(
      (async () => new Response('boom', { status: 502 })) as unknown as typeof fetch
    );
    const models = await catalog.listModels('vaaya');
    expect(models).toEqual([]);
  });
});

describe('ProviderModelCatalog - SandBase', () => {
  // SandBase 목록(GET /v1/models?type=llm)의 실제 형태(id/created/owned_by만)와 같은 픽스처.
  const sandbaseFixture = [
    // 유료 모델은 테스트 목록에서 제외한다.
    {
      id: 'deepseek/deepseek-v4-flash',
      object: 'model',
      created: 1796860800,
      owned_by: 'deepseek',
    },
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
    },
    // 무료여도 architecture 출력이 텍스트가 아닌 행은 언어 모델이 아니다.
    {
      id: 'google/gemini-3-pro-image:free',
      object: 'model',
      created: 1796860800,
      owned_by: 'google',
      architecture: { input_modalities: ['text'], output_modalities: ['image'] },
    },
  ];

  test('선택한 키로 무료 언어 모델만 추리고 출처를 등록한다', async () => {
    let seenAuth: string | undefined;
    const catalog = new ProviderModelCatalog((async (_url: unknown, init?: RequestInit) => {
      seenAuth = (init?.headers as Record<string, string>)?.Authorization;
      return new Response(JSON.stringify({ data: sandbaseFixture }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as unknown as typeof fetch);
    const models = await catalog.listModels('sandbase', {
      keyHash: 'sb123456',
      resolveKey: async () => 'sb_testkey12345678',
    });
    expect(seenAuth).toBe('Bearer sb_testkey12345678');
    expect(models.map((m) => m.id)).toEqual([
      'deepseek/deepseek-v4.1-flash:free',
      'z-ai/glm-5.3-flash:free',
    ]);
    expect(models[0]?.outputModalities).toEqual(['text']);
    expect(models[1]?.supportsTools).toBe(true);
    expect(models[1]?.supportsReasoning).toBe(true);
    expect(models[1]?.contextLengthFormatted).toBe('131K tokens');
    // 공개 카탈로그(/v1/models) 쪽 출처 구분과 id 집합을 공유한다.
    expect(modelService.isSandbaseModel('deepseek/deepseek-v4.1-flash:free')).toBe(true);
    expect(modelService.isSandbaseModel('deepseek/deepseek-v4-flash')).toBe(false);
    expect(modelService.isSandbaseModel('google/gemini-3-pro-image:free')).toBe(false);
  });

  test('키가 없으면 조회하지 않고 빈 목록을 반환한다', async () => {
    let called = false;
    const catalog = new ProviderModelCatalog((async () => {
      called = true;
      return new Response(JSON.stringify({ data: sandbaseFixture }), { status: 200 });
    }) as unknown as typeof fetch);
    const models = await catalog.listModels('sandbase', { resolveKey: async () => null });
    expect(models).toEqual([]);
    expect(called).toBe(false);
  });

  test('조회 실패 시 빈 목록을 반환한다', async () => {
    const catalog = new ProviderModelCatalog(
      (async () => new Response('boom', { status: 502 })) as unknown as typeof fetch
    );
    const models = await catalog.listModels('sandbase', {
      resolveKey: async () => 'sb_testkey12345678',
    });
    expect(models).toEqual([]);
  });
});
