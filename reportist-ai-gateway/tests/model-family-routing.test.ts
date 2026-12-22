// model-family-routing.test.ts - 모델 패밀리 추론/다양성 라우팅 + 2티어 역할 + 응답 헤더 검증
import { afterAll, beforeAll, describe, expect, spyOn, test } from 'bun:test';
import { app } from '../src/app.ts';
import { env } from '../src/config/env.ts';
import {
  inferModelFamily,
  inferPublicModelAlias,
  modelService,
} from '../src/domain/models/ModelService.ts';
import type { FreeModelMeta } from '../src/domain/types.ts';

function meta(partial: Partial<FreeModelMeta>): FreeModelMeta {
  return {
    id: '',
    name: 'test',
    providerName: 'test',
    created: 0,
    createdDate: '2026-01-01',
    daysAgo: 99,
    contextLength: 1000,
    contextLengthFormatted: '1K',
    description: '',
    modality: 'text->text',
    inputModalities: ['text'],
    outputModalities: ['text'],
    intelligenceTier: 'free',
    parametersSummary: '',
    supportedParameters: [],
    ...partial,
  } as FreeModelMeta;
}

const MODELS: FreeModelMeta[] = [
  meta({ id: 'nvidia/nemotron-3:free', daysAgo: 0, intelligenceIndex: 10 }),
  meta({ id: 'google/gemini-2.5-flash:free', daysAgo: 1, intelligenceIndex: 90 }),
  meta({ id: 'deepseek/deepseek-v3:free', daysAgo: 5, intelligenceIndex: 80 }),
  meta({ id: 'qwen/qwen3-32b:free', daysAgo: 30, intelligenceIndex: 50 }),
];

describe('inferModelFamily', () => {
  test('알려진 패밀리를 추론한다', () => {
    expect(inferModelFamily('google/gemini-2.5-flash:free')).toBe('gemini');
    expect(inferModelFamily('gemini-2.0-flash')).toBe('gemini');
    expect(inferModelFamily('qwen/qwen3:free')).toBe('qwen');
    expect(inferModelFamily('deepseek/deepseek-chat:free')).toBe('deepseek');
    expect(inferModelFamily('nvidia/nemotron-3:free')).toBe('nvidia');
    expect(inferModelFamily('z-ai/glm-4.6:free')).toBe('glm');
    expect(inferModelFamily('moonshotai/kimi-k2:free')).toBe('kimi');
    expect(inferModelFamily('inclusionai/ling-3.0:free')).toBe('inclusionai');
    expect(inferModelFamily('test-tool-model')).toBe('unknown');
  });
});

describe('공개 모델 별칭', () => {
  test('DeepSeek V4.1 변형 ID를 하나의 공개 별칭으로 묶는다', () => {
    expect(inferPublicModelAlias('deepseek-v4.1-flash')).toBe('deepseek-4.1');
    expect(inferPublicModelAlias('deepseek/deepseek-v4.1-flash:free')).toBe('deepseek-4.1');
    expect(inferPublicModelAlias('opencode/deepseek-v4.1-flash-free')).toBe('deepseek-4.1');
    expect(inferPublicModelAlias('qwen/qwen3.8-flash:free')).toBeNull();
  });

  test('공개 목록은 내부 변형 대신 별칭만 노출한다', async () => {
    const variants = [
      meta({ id: 'deepseek-v4.1-flash', name: 'DeepSeek V4.1 Flash', modelFamily: 'deepseek' }),
      meta({
        id: 'deepseek/deepseek-v4.1-flash:free',
        name: 'DeepSeek V4.1 Flash Free',
        modelFamily: 'deepseek',
      }),
      meta({
        id: 'opencode/deepseek-v4.1-flash-free',
        name: 'OpenCode DeepSeek V4.1 Flash',
        modelFamily: 'deepseek',
      }),
      meta({ id: 'qwen/qwen3.8-flash:free', name: 'Qwen 3.8 Flash', modelFamily: 'qwen' }),
    ];
    const spy = spyOn(modelService, 'getFreeModels').mockResolvedValue(variants);

    try {
      const publicModels = await modelService.getPublicFreeModels();
      expect(publicModels.map((model) => model.id)).toContain('deepseek-4.1');
      expect(publicModels.map((model) => model.id)).not.toContain('deepseek-v4.1-flash');
      expect(publicModels.map((model) => model.id)).not.toContain(
        'deepseek/deepseek-v4.1-flash:free'
      );
      expect(publicModels.map((model) => model.id)).not.toContain(
        'opencode/deepseek-v4.1-flash-free'
      );
      expect(publicModels.map((model) => model.id)).toContain('qwen/qwen3.8-flash:free');

      expect(await modelService.resolvePublicModelAliasCandidates('deepseek-4.1')).toEqual([
        'deepseek-v4.1-flash',
        'deepseek/deepseek-v4.1-flash:free',
        'opencode/deepseek-v4.1-flash-free',
      ]);
    } finally {
      spy.mockRestore();
    }
  });

  test('서로 다른 제공사의 같은 모델은 정규 ID로 합치고 단일/다른 모델은 유지한다', async () => {
    const variants = [
      meta({
        id: 'meta/muse-ember-1.1:free',
        name: 'Muse Ember 1.1 (Free)',
        providerName: 'Kilo',
        inputModalities: ['text', 'image'],
        outputModalities: ['text'],
      }),
      meta({
        id: 'opencode/muse-ember-1.1-free',
        name: 'OpenCode: Muse Ember 1.1 Free',
        providerName: 'OpenCode',
        inputModalities: ['text', 'image', 'video'],
        outputModalities: ['text'],
      }),
      meta({
        id: 'qwen/qwen3-embedding-8b:free',
        name: 'Qwen3 Embedding 8B (Free)',
        inputModalities: ['text'],
        outputModalities: ['embedding'],
      }),
      meta({
        id: 'qwen/qwen3-omni-flash:free',
        name: 'Qwen3 Omni Flash (Free)',
        inputModalities: ['text', 'audio'],
        outputModalities: ['text', 'audio'],
      }),
    ];
    const spy = spyOn(modelService, 'getFreeModels').mockResolvedValue(variants);

    try {
      const publicModels = await modelService.getPublicFreeModels();
      const ember = publicModels.find((model) => model.id === 'muse-ember-1.1');

      expect(ember?.name).toBe('Muse Ember 1.1');
      expect(ember?.providerName).toBe('Reportist Gateway');
      expect(ember?.inputModalities).toEqual(['text', 'image']);
      expect(publicModels.some((model) => model.id === 'meta/muse-ember-1.1:free')).toBe(false);
      expect(publicModels.some((model) => model.id === 'opencode/muse-ember-1.1-free')).toBe(false);
      expect(publicModels.some((model) => model.id === 'qwen/qwen3-embedding-8b:free')).toBe(true);
      expect(publicModels.some((model) => model.id === 'qwen/qwen3-omni-flash:free')).toBe(true);
      expect(await modelService.resolvePublicModelAliasCandidates('muse-ember-1.1')).toEqual([
        'meta/muse-ember-1.1:free',
        'opencode/muse-ember-1.1-free',
      ]);
    } finally {
      spy.mockRestore();
    }
  });
});

describe('selectBestModel 패밀리/역할 라우팅', () => {
  test('기본 선택은 최신 모델을 고른다', async () => {
    const spy = spyOn(modelService, 'getFreeModels').mockResolvedValue(MODELS);
    try {
      const picked = await modelService.selectBestModel({ outputModality: 'text' });
      expect(picked?.id).toBe('nvidia/nemotron-3:free');
    } finally {
      spy.mockRestore();
    }
  });

  test('deep-judge는 최신성보다 지능지수를 우선한다', async () => {
    const spy = spyOn(modelService, 'getFreeModels').mockResolvedValue(MODELS);
    try {
      const picked = await modelService.selectBestModel({
        outputModality: 'text',
        routingRole: 'deep-judge',
      });
      expect(picked?.id).toBe('google/gemini-2.5-flash:free');
    } finally {
      spy.mockRestore();
    }
  });

  test('modelFamily 지정 시 해당 패밀리만 고른다', async () => {
    const spy = spyOn(modelService, 'getFreeModels').mockResolvedValue(MODELS);
    try {
      const picked = await modelService.selectBestModel({
        outputModality: 'text',
        modelFamily: 'qwen',
      });
      expect(picked?.id).toBe('qwen/qwen3-32b:free');
    } finally {
      spy.mockRestore();
    }
  });

  test('excludeFamilies는 작성자 패밀리를 제외한다', async () => {
    const spy = spyOn(modelService, 'getFreeModels').mockResolvedValue(MODELS);
    try {
      const picked = await modelService.selectBestModel({
        outputModality: 'text',
        excludeFamilies: ['gemini', 'nvidia'],
        routingRole: 'deep-judge',
      });
      expect(picked?.id).toBe('deepseek/deepseek-v3:free');
    } finally {
      spy.mockRestore();
    }
  });
});

describe('POST /v1/chat/completions 게이트웨이 메타 헤더', () => {
  const originalSecret = env.gatewaySecret;

  beforeAll(() => {
    env.gatewaySecret = 'family-test-secret';
  });

  afterAll(() => {
    env.gatewaySecret = originalSecret;
  });

  test('실행 모델 패밀리를 x-gateway-model-family 헤더로 돌려준다', async () => {
    const getSpy = spyOn(modelService, 'getFreeModels').mockResolvedValue([]);
    const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation(
      (async () =>
        new Response(
          JSON.stringify({
            id: 'chatcmpl-family-1',
            choices: [
              { index: 0, message: { role: 'assistant', content: '안녕!' }, finish_reason: 'stop' },
            ],
            usage: {},
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )) as unknown as typeof fetch
    );

    try {
      const response = await app.handle(
        new Request('http://localhost/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${env.gatewaySecret}`,
            'x-user-api-key': 'user-test-key',
            'x-user-provider': 'openai',
            'x-routing-role': 'deep-judge',
          },
          body: JSON.stringify({
            model: 'qwen/qwen3-32b:free',
            messages: [{ role: 'user', content: '안녕?' }],
          }),
        })
      );

      expect(response.status).toBe(200);
      expect(response.headers.get('x-gateway-model')).toBe('qwen/qwen3-32b:free');
      expect(response.headers.get('x-gateway-model-family')).toBe('qwen');
    } finally {
      fetchSpy.mockRestore();
      getSpy.mockRestore();
    }
  });
});
