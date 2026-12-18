// model-family-routing.test.ts - 모델 패밀리 추론/다양성 라우팅 + 2티어 역할 + 응답 헤더 검증
import { afterAll, beforeAll, describe, expect, spyOn, test } from 'bun:test';
import { app } from '../src/app.ts';
import { env } from '../src/config/env.ts';
import { inferModelFamily, modelService } from '../src/domain/models/ModelService.ts';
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
