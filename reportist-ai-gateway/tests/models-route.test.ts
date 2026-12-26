// tests/models-route.test.ts - 모델 목록 엔드포인트 및 ModelService 테스트
//
// 주의: 이 테스트는 실제 OpenRouter API를 호출하지 않는다. 라이브 무료 모델 수는
// 시시각각 변하므로(예: 2026-11 기준 11개) 개수 가정이 담긴 테스트가 자주 깨졌다.
// 대신 고정된 픽스처로 fetch를 대체해 변환 로직·메타데이터·이미지 모델 병합을 검증한다.

import { afterAll, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { app } from '../src/app.ts';
import { modelService } from '../src/domain/models/ModelService.ts';
import { proxyService } from '../src/domain/proxy/ProxyService.ts';

// OpenRouter /api/v1/models 응답과 동일한 형태의 텍스트 무료 모델 16개.
const FIXTURE_MODELS = Array.from({ length: 16 }, (_, i) => ({
  id: `test/fixture-model-${i}:free`,
  name: `Fixture Model ${i}`,
  created: 1792627200 - i * 86_400,
  context_length: 262_144,
  description: `Fixture model ${i}: a coding agent with 2.5B active parameters out of 40B total.`,
  architecture: {
    modality: 'text->text',
    input_modalities: ['text'],
    output_modalities: ['text'],
  },
  supported_parameters: ['temperature', 'tools'],
  benchmarks: {},
  reasoning: {},
}));
FIXTURE_MODELS.push({
  id: 'test/fixture-speech-model:free',
  name: 'Fixture Speech Model',
  created: 1792627200,
  context_length: 131072,
  description: 'Fixture speech model',
  architecture: {
    modality: 'text->audio',
    input_modalities: ['text'],
    output_modalities: ['audio'],
  },
  supported_parameters: ['temperature'],
  benchmarks: {},
  reasoning: {},
});
FIXTURE_MODELS.push(
  ...[
    'deepseek-v4-flash-0731',
    'deepseek-v4-flash:free',
    'deepseek/deepseek-v4.1-flash-1214:free',
    'opencode/deepseek-v4.1-flash-free',
    'deepseek/deepseek-v4.1-flash:free',
  ].map((id) => ({
    id,
    name: id,
    created: 1792627200,
    context_length: 131072,
    description: 'DeepSeek V4.1 Flash fixture',
    architecture: {
      modality: 'text->text',
      input_modalities: ['text'],
      output_modalities: ['text'],
    },
    supported_parameters: ['temperature', 'tools'],
    benchmarks: {},
    reasoning: {},
  }))
);
FIXTURE_MODELS.push({
  id: 'meta/muse-ember-1.1:free',
  name: 'Muse Ember 1.1 (Free)',
  created: 1792627200,
  context_length: 1_048_576,
  description: 'Muse Ember 1.1 fixture',
  architecture: {
    modality: 'text+image->text',
    input_modalities: ['text', 'image'],
    output_modalities: ['text'],
  },
  supported_parameters: ['temperature', 'tools'],
  benchmarks: {},
  reasoning: {},
});

let fetchSpy: ReturnType<typeof spyOn> | null = null;

// 싱글턴이 다른 테스트 파일의 라이브 호출로 캐시된 상태여도 항상 픽스처에서 시작하도록
// 테스트 범위에서만 내부 캐시를 초기화한다 (프로덕션 코드 변경 없음).
type CacheState = { cache: unknown; lastFetchTime: number };
const resetModelCache = () => {
  const state = modelService as unknown as CacheState;
  state.cache = null;
  state.lastFetchTime = 0;
};

describe('ModelService & Models Route', () => {
  beforeEach(() => {
    resetModelCache();
    const mockFetch = (async (input: Parameters<typeof fetch>[0]) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('/api/frontend/v1/models/find')) {
        return new Response(
          JSON.stringify({
            data: {
              endpoint_perf: {
                ep_0: { p50_throughput: 120, p50_latency: 420 },
              },
              models: [
                {
                  slug: 'test/fixture-model-0',
                  endpoint: {
                    id: 'ep_0',
                    provider_info: { dataPolicy: { training: false, retainsPrompts: false } },
                  },
                },
                {
                  slug: 'test/frontend-speech-model',
                  name: 'Fixture Speech Model (free)',
                  description: 'Text to speech test model',
                  created_at: '2026-11-18T03:54:16.556Z',
                  input_modalities: ['text'],
                  output_modalities: ['speech'],
                  context_length: 0,
                  endpoint: {
                    id: 'ep_0',
                    model_variant_slug: 'test/frontend-speech-model:free',
                    provider_display_name: 'Fixture Speech',
                    provider_info: { dataPolicy: { training: false, retainsPrompts: true } },
                    supported_parameters: [],
                  },
                },
              ],
            },
          }),
          {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }
        );
      }
      return new Response(JSON.stringify({ data: FIXTURE_MODELS }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as unknown as typeof fetch;
    fetchSpy = spyOn(globalThis, 'fetch').mockImplementation(mockFetch);
  });

  afterAll(() => {
    fetchSpy?.mockRestore();
  });

  it('ModelService.getFreeModels() should return list of free models with metadata', async () => {
    const models = await modelService.getFreeModels();
    expect(models.length).toBeGreaterThanOrEqual(15);

    const first = models[0];
    expect(first.id).toBeDefined();
    expect(first.name).toBeDefined();
    expect(first.createdDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(first.contextLengthFormatted).toBeDefined();
    expect(first.intelligenceTier).toBeDefined();
    expect(first.parametersSummary).toBeDefined();
  });

  it('ModelService.getFreeModels() should merge OrcaRouter free models only', async () => {
    const orcaFixture = [
      {
        id: 'z-ai/glm-5.3-flash-free',
        name: 'Z.ai: GLM 5.3 Flash (Free)',
        created: 1626777600,
        context_length: null,
        description: '',
        architecture: {
          modality: 'text->text',
          input_modalities: ['text'],
          output_modalities: ['text'],
        },
        pricing: { prompt: '0', completion: '0', request: '0.000000' },
        supported_parameters: ['tools', 'reasoning'],
      },
      {
        // 건당 요금이 있는 이미지 모델은 무료 목록에서 제외한다.
        id: 'google/gemini-3-pro-image-preview',
        name: 'Google: Nano Banana Pro (Gemini 3 Pro Image Preview)',
        created: 1626777600,
        context_length: 65536,
        description: '',
        architecture: {
          modality: 'text->image',
          input_modalities: ['text'],
          output_modalities: ['image', 'text'],
        },
        pricing: { prompt: '0', completion: '0', request: '0.240000' },
        supported_parameters: [],
      },
      {
        // -1 센티널 라우터는 요금이 라우팅 시점에 결정돼 전부 제외한다.
        id: 'orcarouter/fusion',
        name: 'orcarouter/fusion',
        created: 0,
        context_length: 1000000,
        description: '',
        architecture: {
          modality: 'text->text',
          input_modalities: ['text'],
          output_modalities: ['text'],
        },
        pricing: { prompt: '-1', completion: '-1' },
        supported_parameters: [],
      },
      {
        id: 'orcarouter/free',
        name: 'orcarouter/free',
        created: 0,
        context_length: null,
        description: '',
        architecture: {
          modality: 'text->text',
          input_modalities: ['text'],
          output_modalities: ['text'],
        },
        pricing: { prompt: '-1', completion: '-1' },
        supported_parameters: [],
      },
    ];
    fetchSpy?.mockImplementation((async (input: Parameters<typeof fetch>[0]) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('/api/frontend/v1/models/find')) {
        return new Response(JSON.stringify({ data: { endpoint_perf: {}, models: [] } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('orcarouter.ai')) {
        return new Response(JSON.stringify({ data: orcaFixture }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ data: FIXTURE_MODELS }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as unknown as typeof fetch);
    resetModelCache();

    const models = await modelService.getFreeModels({ forceRefresh: true });
    const ids = models.map((model) => model.id);
    expect(ids).toContain('z-ai/glm-5.3-flash-free');
    expect(ids).not.toContain('orcarouter/free');
    expect(ids).not.toContain('google/gemini-3-pro-image-preview');
    expect(ids).not.toContain('orcarouter/fusion');
    expect(modelService.isOrcaRouterFreeModel('orcarouter/free')).toBe(false);
    expect(modelService.isOrcaRouterFreeModel('z-ai/glm-5.3-flash-free')).toBe(true);

    // OrcaRouter 전용 모델은 타 제공사 슬롯 404로 카탈로그에서 전역 제외되지 않는다.
    modelService.markModelUnavailable('z-ai/glm-5.3-flash-free');
    expect(modelService.isModelUnavailable('z-ai/glm-5.3-flash-free')).toBe(false);
    const after = await modelService.getFreeModels();
    expect(after.map((model) => model.id)).toContain('z-ai/glm-5.3-flash-free');

    // 자동 선택 후보에서는 OrcaRouter 무료 모델을 뽑지 않는다 (명시 선택 전용).
    const best = await modelService.selectBestModel({ outputModality: 'text' });
    expect(['z-ai/glm-5.3-flash-free']).not.toContain(best?.id);
  });

  it('Kilo 전용 무료 모델을 /v1/models에 합치고 유료 쌍둥이 행의 AA 지표를 채운다', async () => {
    const orFixture = [
      {
        // 유료 쌍둥이 행에만 AA 지표가 있다 (Kilo -free 변형과 같은 모델).
        id: 'upstage/solar-mini-4-5',
        name: 'Upstage: Solar Mini 4.5',
        created: 1795562304,
        context_length: 524288,
        description: 'Solar Mini 4.5 compact MoE',
        architecture: {
          modality: 'text->text',
          input_modalities: ['text'],
          output_modalities: ['text'],
        },
        pricing: { prompt: '0.00000003', completion: '0.00000012' },
        supported_parameters: ['tools', 'temperature'],
        benchmarks: { artificial_analysis: { intelligence_index: 24 } },
      },
      {
        // :free 행 자체에는 지표가 비어 있고 유료 행에만 있다.
        id: 'z-ai/glm-5.3:free',
        name: 'Z.ai: GLM 5.3 (free)',
        created: 1796000000,
        context_length: 1000000,
        description: 'GLM 5.3',
        architecture: {
          modality: 'text->text',
          input_modalities: ['text'],
          output_modalities: ['text'],
        },
        pricing: { prompt: '0', completion: '0' },
        supported_parameters: ['tools'],
        benchmarks: {},
      },
      {
        id: 'z-ai/glm-5.3',
        name: 'Z.ai: GLM 5.3',
        created: 1796000000,
        context_length: 1000000,
        description: 'GLM 5.3 paid',
        architecture: {
          modality: 'text->text',
          input_modalities: ['text'],
          output_modalities: ['text'],
        },
        pricing: { prompt: '0.000001', completion: '0.000002' },
        supported_parameters: ['tools'],
        benchmarks: {
          artificial_analysis: { intelligence_index: 32, coding_index: 40, agentic_index: 20 },
        },
      },
    ];
    const kiloFixture = [
      {
        id: 'upstage/solar-mini-4-5-free',
        name: 'Upstage: Solar Mini 4.5 (free)',
        created: 1756238927,
        context_length: 524288,
        description: 'Solar Mini 4.5 is Upstage compact MoE',
        architecture: {
          modality: 'text->text',
          input_modalities: ['text'],
          output_modalities: ['text'],
        },
        pricing: { prompt: '0', completion: '0' },
        isFree: true,
        supported_parameters: ['tools', 'temperature'],
      },
      {
        // OpenRouter 무료 목록에도 있는 모델은 Kilo에서 합쳐도 중복되지 않는다.
        id: 'z-ai/glm-5.3:free',
        name: 'Z.ai: GLM 5.3 (free)',
        created: 1796000000,
        context_length: 1000000,
        description: 'GLM 5.3 kilo',
        architecture: {
          modality: 'text->text',
          input_modalities: ['text'],
          output_modalities: ['text'],
        },
        pricing: { prompt: '0', completion: '0' },
        isFree: true,
        supported_parameters: ['tools'],
      },
      {
        // isFree=false인 유료 쌍둥이는 합치지 않는다.
        id: 'upstage/solar-mini-4-5',
        name: 'Upstage: Solar Mini 4.5',
        created: 1795562304,
        context_length: 524288,
        description: 'paid twin',
        architecture: {
          modality: 'text->text',
          input_modalities: ['text'],
          output_modalities: ['text'],
        },
        pricing: { prompt: '0.000000100000', completion: '0.000000400000' },
        isFree: false,
        supported_parameters: ['tools'],
      },
    ];
    fetchSpy?.mockImplementation((async (input: Parameters<typeof fetch>[0]) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('/api/frontend/v1/models/find')) {
        return new Response(JSON.stringify({ data: { endpoint_perf: {}, models: [] } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('kilo.ai/api/gateway/models')) {
        return new Response(JSON.stringify({ data: kiloFixture }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('orcarouter.ai') || url.includes('opencode.ai/zen')) {
        return new Response(JSON.stringify({ data: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('output_modalities=')) {
        return new Response(JSON.stringify({ data: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ data: orFixture }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as unknown as typeof fetch);
    resetModelCache();

    const models = await modelService.getFreeModels({ forceRefresh: true });
    const ids = models.map((model) => model.id);
    // Kilo 전용 -free 모델이 공개 카탈로그에 들어온다.
    expect(ids).toContain('upstage/solar-mini-4-5-free');
    expect(ids.filter((id) => id === 'z-ai/glm-5.3:free')).toHaveLength(1);
    expect(modelService.isKiloFreeModel('upstage/solar-mini-4-5-free')).toBe(true);

    // AA 지표는 유료 쌍둥이 행에서 채워진다.
    const solar = models.find((model) => model.id === 'upstage/solar-mini-4-5-free');
    expect(solar?.intelligenceIndex).toBe(24);
    const glm = models.find((model) => model.id === 'z-ai/glm-5.3:free');
    expect(glm?.intelligenceIndex).toBe(32);
    expect(glm?.codingIndex).toBe(40);

    // /v1/models 응답에도 지표가 실린다.
    const response = await app.handle(new Request('http://localhost/v1/models'));
    const json = (await response.json()) as {
      data: Array<{ id: string; intelligenceIndex?: number | null }>;
    };
    expect(json.data.find((m) => m.id === 'upstage/solar-mini-4-5-free')?.intelligenceIndex).toBe(
      24
    );

    // Kilo 전용 모델은 타 제공사 슬롯 404로 카탈로그에서 전역 제외되지 않는다.
    modelService.markModelUnavailable('upstage/solar-mini-4-5-free');
    expect(modelService.isModelUnavailable('upstage/solar-mini-4-5-free')).toBe(false);
    const after = await modelService.getFreeModels();
    expect(after.map((model) => model.id)).toContain('upstage/solar-mini-4-5-free');

    // 자동 선택 후보에서는 Kilo 전용 모델을 뽑지 않는다 (명시 선택 전용).
    const best = await modelService.selectBestModel({
      outputModality: 'text',
      excludeIds: after.filter((m) => m.id !== 'upstage/solar-mini-4-5-free').map((m) => m.id),
    });
    expect(best).toBeNull();
  });

  it('GET /v1/models should return 200 and json with free models', async () => {
    const response = await app.handle(
      new Request('http://localhost/v1/models', {
        method: 'GET',
      })
    );

    expect(response.status).toBe(200);
    const json = (await response.json()) as {
      object: string;
      data: Array<{ id: string }>;
      total: number;
    };
    expect(json.object).toBe('list');
    expect(json.total).toBeGreaterThanOrEqual(15);
    expect(Array.isArray(json.data)).toBe(true);
    expect(json.data.some((model) => model.id === 'muse-ember-1.1')).toBe(true);
    expect(json.data.some((model) => model.id === 'meta/muse-ember-1.1:free')).toBe(false);
    expect(json.data.some((model) => model.id === 'opencode/muse-ember-1.1-free')).toBe(false);

    // DeepSeek V4.1 Flash 변형만 하나의 공개 별칭으로 합쳐지고 V4 변형은 별도로 남는다.
    const deepseekIds = json.data
      .filter((model) => model.id.toLowerCase().includes('deepseek'))
      .map((model) => model.id)
      .sort();
    expect(deepseekIds).toEqual(['deepseek-4.1', 'deepseek-v4-flash:free']);
  });

  it('ModelService.selectBestModel() should prefer non-training policy model', async () => {
    const best = await modelService.selectBestModel({
      outputModality: 'text',
      requiredInputs: ['text'],
    });

    expect(best).toBeDefined();
    expect(best?.id).toBe('test/fixture-model-0:free');
    expect(best?.dataPolicy?.training).toBe(false);
  });

  it('ModelService.selectBestModel() should exclude multimodal models when textOnly is set', async () => {
    fetchSpy?.mockImplementation((async (input: Parameters<typeof fetch>[0]) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('/api/frontend/v1/models/find')) {
        return new Response(JSON.stringify({ data: { endpoint_perf: {}, models: [] } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({
          data: [
            {
              id: 'test/vision-model:free',
              name: 'Vision Model',
              created: 1792627200,
              context_length: 262144,
              description: 'vision model',
              architecture: {
                modality: 'text+image->text',
                input_modalities: ['text', 'image'],
                output_modalities: ['text'],
              },
              supported_parameters: ['temperature', 'tools'],
            },
            FIXTURE_MODELS[0],
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }) as unknown as typeof fetch);
    resetModelCache();

    const best = await modelService.selectBestModel({
      outputModality: 'text',
      requiredInputs: ['text'],
      textOnly: true,
    });

    expect(best?.id).toBe('test/fixture-model-0:free');
  });

  it('GET /v1/models/status should include policy summary', async () => {
    const response = await app.handle(
      new Request('http://localhost/v1/models/status?refresh=1', {
        method: 'GET',
      })
    );

    expect(response.status).toBe(200);
    const json = (await response.json()) as {
      total: number;
      trainingPolicy: { nonTraining: number; unknown: number; training: number };
    };
    expect(json.total).toBeGreaterThan(0);
    expect(json.trainingPolicy.nonTraining).toBeGreaterThan(0);
  });

  it('GET /v1/models/status groups duplicate provider models under public aliases', async () => {
    const response = await app.handle(
      new Request('http://localhost/v1/models/status?refresh=1', {
        method: 'GET',
      })
    );

    expect(response.status).toBe(200);
    const json = (await response.json()) as {
      data: Array<{ id: string; name: string; providerName: string }>;
      providers: Record<string, number>;
    };
    const deepseekModels = json.data.filter((model) => model.id.toLowerCase().includes('deepseek'));
    expect(deepseekModels.map((model) => model.id).sort()).toEqual([
      'deepseek-4.1',
      'deepseek-v4-flash:free',
    ]);
    const deepseekAlias = deepseekModels.find((model) => model.id === 'deepseek-4.1');
    expect(deepseekAlias?.providerName).toBe('Reportist Gateway');
    expect(json.providers.reportist).toBe(1);
    const ember = json.data.find((model) => model.id === 'muse-ember-1.1');
    expect(ember?.name).toBe('Muse Ember 1.1');
    expect(ember?.providerName).toBe('Reportist Gateway');
    expect(json.data.some((model) => model.id === 'meta/muse-ember-1.1:free')).toBe(false);
    expect(json.data.some((model) => model.id === 'opencode/muse-ember-1.1-free')).toBe(false);
  });

  it('GET /v1/models/status?scope=all should include non-text output modalities', async () => {
    const response = await app.handle(
      new Request('http://localhost/v1/models/status?scope=all&refresh=1', {
        method: 'GET',
      })
    );

    expect(response.status).toBe(200);
    const json = (await response.json()) as {
      outputModalities: Record<string, number>;
      data: Array<{ id: string; outputModalities?: string[] }>;
    };
    expect(json.outputModalities.audio).toBeGreaterThanOrEqual(1);
    expect(json.outputModalities.speech).toBeGreaterThanOrEqual(1);
    expect(json.data.some((model) => model.id === 'test/frontend-speech-model:free')).toBeTruthy();
  });

  it('GET /v1/models/key-matrix should return provider matrix payload', async () => {
    const response = await app.handle(
      new Request(
        'http://localhost/v1/models/key-matrix?provider=openrouter&modelLimit=3&refresh=1',
        {
          method: 'GET',
        }
      )
    );

    expect(response.status).toBe(200);
    const json = (await response.json()) as {
      modelLimit: number;
      providers: Array<{ provider: string; modelColumns: string[]; rows: unknown[] }>;
    };

    expect(json.modelLimit).toBe(3);
    expect(Array.isArray(json.providers)).toBe(true);
    expect(json.providers[0]?.provider).toBe('openrouter');
    expect(json.providers[0]?.modelColumns.length).toBeLessThanOrEqual(3);
  });

  it('GET /v1/models/key-matrix shows in-use keys as n and idle keys as y', async () => {
    type MatrixJson = {
      providers: Array<{
        modelColumns: string[];
        rows: Array<{
          active: number;
          availableCount: number;
          blockedCount: number;
          modelStates: Record<string, { status: string; reason?: string }>;
        }>;
      }>;
    };
    const getKeyStatesSpy = spyOn(proxyService, 'getKeyStates').mockReturnValue([
      { index: 1, apiKeyHash: 'busyhash0000001', active: 2 },
    ]);

    const fetchMatrix = async (): Promise<MatrixJson> => {
      const response = await app.handle(
        new Request('http://localhost/v1/models/key-matrix?provider=openrouter&modelLimit=1', {
          method: 'GET',
        })
      );
      expect(response.status).toBe(200);
      return (await response.json()) as MatrixJson;
    };

    try {
      const busy = await fetchMatrix();
      const busyModelId = busy.providers[0]?.modelColumns[0] ?? '';
      expect(busy.providers[0]?.rows[0]?.active).toBe(2);
      expect(busy.providers[0]?.rows[0]?.availableCount).toBe(0);
      expect(busy.providers[0]?.rows[0]?.blockedCount).toBe(1);
      expect(busy.providers[0]?.rows[0]?.modelStates[busyModelId]?.status).toBe('n');
      expect(busy.providers[0]?.rows[0]?.modelStates[busyModelId]?.reason).toBe('in_use');

      getKeyStatesSpy.mockReturnValue([{ index: 1, apiKeyHash: 'busyhash0000001', active: 0 }]);
      const idle = await fetchMatrix();
      const idleModelId = idle.providers[0]?.modelColumns[0] ?? '';
      expect(idle.providers[0]?.rows[0]?.availableCount).toBe(1);
      expect(idle.providers[0]?.rows[0]?.blockedCount).toBe(0);
      expect(idle.providers[0]?.rows[0]?.modelStates[idleModelId]?.status).toBe('y');
    } finally {
      getKeyStatesSpy.mockRestore();
    }
  });

  it('ModelService.selectBestModel() with preferFastNonReasoning ranks non-mandatory-reasoning & faster models first', async () => {
    fetchSpy?.mockImplementation((async (input: Parameters<typeof fetch>[0]) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('/api/frontend/v1/models/find')) {
        return new Response(
          JSON.stringify({
            data: {
              endpoint_perf: {
                ep_mandatory: { p50_throughput: 180, p50_latency: 900 },
                ep_fast: { p50_throughput: 140, p50_latency: 350 },
              },
              models: [
                {
                  slug: 'test/mandatory-reasoner',
                  endpoint: {
                    id: 'ep_mandatory',
                    provider_info: { dataPolicy: { training: false } },
                  },
                },
                {
                  slug: 'test/fast-none-model',
                  endpoint: {
                    id: 'ep_fast',
                    provider_info: { dataPolicy: { training: true } },
                  },
                },
              ],
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          data: [
            {
              id: 'test/mandatory-reasoner:free',
              name: 'Mandatory Reasoner',
              created: 1793000000,
              context_length: 131072,
              description: 'Mandatory reasoning model',
              architecture: {
                modality: 'text->text',
                input_modalities: ['text'],
                output_modalities: ['text'],
              },
              supported_parameters: ['temperature', 'reasoning'],
              reasoning: { mandatory: true, supported_efforts: ['high'], default_effort: 'high' },
            },
            {
              id: 'test/fast-none-model:free',
              name: 'Fast None Model',
              created: 1792000000,
              context_length: 131072,
              description: 'Fast model supporting none effort',
              architecture: {
                modality: 'text->text',
                input_modalities: ['text'],
                output_modalities: ['text'],
              },
              supported_parameters: ['temperature', 'reasoning', 'reasoning_effort'],
              reasoning: {
                mandatory: false,
                supported_efforts: ['none', 'low', 'high'],
                default_effort: 'none',
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }) as unknown as typeof fetch);
    resetModelCache();

    const defaultPick = await modelService.selectBestModel({
      outputModality: 'text',
      requiredInputs: ['text'],
      textOnly: true,
    });
    expect(defaultPick?.id).toBe('test/mandatory-reasoner:free');

    const fastPick = await modelService.selectBestModel({
      outputModality: 'text',
      requiredInputs: ['text'],
      textOnly: true,
      preferFastNonReasoning: true,
    });
    expect(fastPick?.id).toBe('test/fast-none-model:free');
  });

  it('GET /v1/models should include OpenAI-compatible model fields', async () => {
    const response = await app.handle(new Request('http://localhost/v1/models?refresh=1'));
    expect(response.status).toBe(200);
    const json = (await response.json()) as {
      data: Array<{ id: string; object?: string; owned_by?: string }>;
    };
    const model = json.data[0];
    expect(model?.object).toBe('model');
    expect(model?.owned_by).toBeDefined();
  });

  it('GET /v1/models/opencode-config should map opencode/openrouter provider IDs to gateway model IDs', async () => {
    // OpenCode 시드는 키 유무와 무관하게 항상 노출된다 (DB 키가 없어도 목록은 제공).
    resetModelCache();
    try {
      const response = await app.handle(
        new Request('http://gateway.test/v1/models/opencode-config?refresh=1')
      );
      expect(response.status).toBe(200);
      const json = (await response.json()) as {
        $schema: string;
        model: string;
        providers: Record<
          string,
          {
            package: string;
            settings: { baseURL: string; apiKey: string };
            models: Record<string, { modelID?: string; capabilities?: { tools: boolean } }>;
          }
        >;
      };

      expect(json.$schema).toBe('https://opencode.ai/config.json');
      expect(json.providers.opencode.package).toBe('@opencode/ai/providers/openai-compatible');
      expect(json.providers.opencode.settings.baseURL).toBe('http://gateway.test/v1');
      expect(json.providers.opencode.settings.apiKey).toBe('{env:GATEWAY_SECRET}');
      // 중복 통합된 모델은 공급자 없는 공개 별칭으로 OpenCode에 추가된다.
      expect(json.model).toBe('opencode/muse-ember-1.1');

      const muse = json.providers.opencode.models['muse-ember-1.1'];
      expect(muse?.modelID).toBe('muse-ember-1.1');

      const hy4 = json.providers.opencode.models['hy4-flash-free'];
      expect(hy4?.modelID).toBe('opencode/hy4-flash-free');
      expect(hy4?.capabilities?.tools).toBe(true);

      // OpenRouter 모델은 업스트림 ID가 곧 게이트웨이가 받는 ID이므로 modelID를 생략한다.
      const fixture = json.providers.openrouter.models['test/fixture-model-0:free'];
      expect(fixture).toBeDefined();
      expect(fixture?.modelID).toBeUndefined();
    } finally {
      resetModelCache();
    }
  });

  it('GET /v1/models/opencode-config should exclude non-chat models and honor baseUrl override', async () => {
    const response = await app.handle(
      new Request(
        'http://gateway.test/v1/models/opencode-config?refresh=1&baseUrl=https%3A%2F%2Fcustom.example%2Fv1'
      )
    );
    expect(response.status).toBe(200);
    const json = (await response.json()) as {
      providers: Record<string, { settings: { baseURL: string }; models: Record<string, unknown> }>;
    };
    expect(json.providers.openrouter.settings.baseURL).toBe('https://custom.example/v1');
    expect(json.providers.openrouter.models['recraft/recraft-v4.1-flash-v2:free']).toBeUndefined();
    expect(json.providers.openrouter.models['test/fixture-speech-model:free']).toBeUndefined();
  });

  it('Gemini 직통 모델이 /v1/models와 opencode-config gemini 프로바이더에 노출되고 자동 선택에서는 제외된다', async () => {
    const listResponse = await app.handle(new Request('http://gateway.test/v1/models?refresh=1'));
    expect(listResponse.status).toBe(200);
    const listJson = (await listResponse.json()) as {
      data: Array<{ id: string; owned_by: string }>;
    };
    const gemini = listJson.data.find((m) => m.id === 'gemini-3.5-flash-lite');
    expect(gemini).toBeDefined();
    expect(gemini?.owned_by).toBe('google');

    const configResponse = await app.handle(
      new Request('http://gateway.test/v1/models/opencode-config?refresh=1')
    );
    const configJson = (await configResponse.json()) as {
      providers: Record<
        string,
        {
          settings: { baseURL: string; apiKey: string };
          models: Record<
            string,
            { modelID?: string; capabilities?: { tools: boolean; input: string[] } }
          >;
        }
      >;
    };
    expect(configJson.providers.gemini?.settings.baseURL).toBe('http://gateway.test/v1');
    expect(configJson.providers.gemini?.settings.apiKey).toBe('{env:GATEWAY_SECRET}');
    const geminiModel = configJson.providers.gemini?.models['gemini-3.5-flash-lite'];
    expect(geminiModel?.modelID).toBe('gemini-3.5-flash-lite');
    expect(geminiModel?.capabilities?.tools).toBe(true);
    expect(configJson.providers.gemini?.models['gemini-3.5-flash']).toBeDefined();
    expect(configJson.providers.gemini?.models['gemini-3.1-flash-lite']).toBeDefined();
    expect(configJson.providers.gemini?.models['gemini-2.5-flash-lite']).toBeDefined();
    // 무료 쿼터가 없는 모델은 카탈로그에도 올리지 않는다.
    expect(configJson.providers.gemini?.models['gemini-4-carbon']).toBeUndefined();
    expect(listJson.data.some((m) => m.id === 'gemini-4-carbon')).toBe(false);
    // Gemini 시드는 OpenRouter 프로바이더에 섞이지 않는다.
    expect(configJson.providers.openrouter.models['gemini-3.5-flash-lite']).toBeUndefined();

    // 자동 선택: gemini가 아닌 모델을 전부 제외하면 후보가 없어야 한다 (명시 선택 전용).
    const all = await modelService.getFreeModels();
    const best = await modelService.selectBestModel({
      outputModality: 'text',
      excludeIds: all.filter((m) => !m.id.startsWith('gemini-')).map((m) => m.id),
    });
    expect(best).toBeNull();
  });
});
