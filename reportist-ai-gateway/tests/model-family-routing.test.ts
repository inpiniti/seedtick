// model-family-routing.test.ts - 모델 패밀리 추론/다양성 라우팅 + 2티어 역할 + 응답 헤더 검증
import { afterAll, beforeAll, describe, expect, spyOn, test } from 'bun:test';
import { app } from '../src/app.ts';
import { env } from '../src/config/env.ts';
import {
  inferModelFamily,
  inferPublicModelAlias,
  modelService,
} from '../src/domain/models/ModelService.ts';
import { ProxyService } from '../src/domain/proxy/ProxyService.ts';
import type { FreeModelMeta, LLMProvider } from '../src/domain/types.ts';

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
  test('DeepSeek V4.1 Flash 변형만 하나의 공개 별칭으로 묶고 V4 변형은 제외한다', () => {
    expect(inferPublicModelAlias('deepseek-v4.1-flash')).toBe('deepseek-4.1');
    expect(inferPublicModelAlias('deepseek/deepseek-v4.1-flash:free')).toBe('deepseek-4.1');
    expect(inferPublicModelAlias('opencode/deepseek-v4.1-flash-free')).toBe('deepseek-4.1');
    expect(inferPublicModelAlias('deepseek-v4.1-flash:free')).toBe('deepseek-4.1');
    expect(inferPublicModelAlias('deepseek/deepseek-v4.1-flash-1214:free')).toBe('deepseek-4.1');
    expect(inferPublicModelAlias('deepseek/deepseek-v4.1-flash-free')).toBe('deepseek-4.1');
    expect(inferPublicModelAlias('deepseek-v4-flash-0731')).toBeNull();
    expect(inferPublicModelAlias('deepseek-v4-flash:free')).toBeNull();
    expect(inferPublicModelAlias('deepseek/deepseek-v4-flash:free')).toBeNull();
    expect(inferPublicModelAlias('deepseek-v4.10-flash')).toBeNull();
    expect(inferPublicModelAlias('qwen/qwen3.8-flash:free')).toBeNull();
    expect(inferPublicModelAlias('deepseek/deepseek-v3:free')).toBeNull();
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

  test('DeepSeek 별칭 메타데이터는 V4.1 후보들만 집계하고 V4 변형은 별도로 유지한다', async () => {
    const variants = [
      meta({
        id: 'deepseek-v4-flash-0731',
        name: 'deepseek/deepseek-v4-flash-0731',
        created: 100,
        createdDate: '2026-01-01',
        daysAgo: 10,
        contextLength: 65_536,
        contextLengthFormatted: '66K tokens',
        supportedParameters: ['temperature'],
        supportsTools: false,
        supportsReasoning: false,
      }),
      meta({
        id: 'deepseek/deepseek-v4.1-flash:free',
        name: 'DeepSeek V4.1 Flash',
        created: 200,
        createdDate: '2026-06-01',
        daysAgo: 2,
        contextLength: 131_072,
        contextLengthFormatted: '131K tokens',
        supportedParameters: ['tools', 'reasoning'],
        supportedEfforts: ['low', 'high'],
        supportsTools: true,
        supportsReasoning: true,
      }),
      meta({
        id: 'opencode/deepseek-v4.1-flash-free',
        name: 'OpenCode: DeepSeek V4.1 Flash Free',
        created: 150,
        createdDate: '2026-03-01',
        daysAgo: 5,
        contextLength: 262_144,
        contextLengthFormatted: '262K tokens',
        inputModalities: ['text', 'image'],
        supportedParameters: ['tools', 'reasoning', 'response_format'],
        supportsTools: true,
        supportsReasoning: true,
        supportsStructuredOutput: true,
      }),
    ];
    const spy = spyOn(modelService, 'getFreeModels').mockResolvedValue(variants);

    try {
      const publicModels = await modelService.getPublicFreeModels();
      const deepseekModels = publicModels.filter((model) => model.id === 'deepseek-4.1');
      expect(deepseekModels).toHaveLength(1);
      expect(publicModels.some((model) => model.id === 'deepseek-v4-flash-0731')).toBe(true);

      const alias = deepseekModels[0];
      expect(alias.name).toBe('DeepSeek V4.1 Flash');
      expect(alias.providerName).toBe('Reportist Gateway');
      expect(alias.created).toBe(200);
      expect(alias.createdDate).toBe('2026-06-01');
      expect(alias.daysAgo).toBe(2);
      expect(alias.contextLength).toBe(262_144);
      expect(alias.contextLengthFormatted).toBe('262K tokens');
      expect(alias.inputModalities).toEqual(['text']);
      expect(alias.outputModalities).toEqual(['text']);
      expect(alias.supportsTools).toBe(true);
      expect(alias.supportsReasoning).toBe(true);
      expect(alias.supportsStructuredOutput).toBe(true);
      expect(alias.supportedParameters).toEqual(['tools', 'reasoning', 'response_format']);
      expect(alias.supportedEfforts).toEqual(['low', 'high']);
      expect(alias.modelFamily).toBe('deepseek');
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

describe('공개 별칭 후보 스케줄링', () => {
  type ProxyInternals = {
    resolveTargetModels: (model: string, inputs: string[], output: string) => Promise<string[]>;
    rotator: {
      acquireKey: (provider: LLMProvider, key: string) => void;
      releaseKey: (provider: LLMProvider, key: string) => void;
    };
    cooldown: {
      setCooldown: (
        provider: string,
        modelId: string,
        key: string,
        durationMs: number,
        reason: string
      ) => void;
    };
  };

  const VAAYA_CANDIDATE = 'vaaya/alias-sched-test';
  const MOONMATH_CANDIDATE = 'moonmath/alias-sched-test';
  const SANDBASE_CANDIDATE = 'sandbase/alias-sched-test';
  const CANDIDATES = [VAAYA_CANDIDATE, MOONMATH_CANDIDATE, SANDBASE_CANDIDATE];
  const VAAYA_KEY = 'vaaya-test-key-1111';
  const MOONMATH_KEY = 'moon-test-key-2222';
  const SANDBASE_KEY = 'sand-test-key-3333';

  const createService = () =>
    new ProxyService(undefined, [
      { provider: 'vaaya', keys: [VAAYA_KEY] },
      { provider: 'moonmath', keys: [MOONMATH_KEY] },
      { provider: 'sandbase', keys: [SANDBASE_KEY] },
    ]) as unknown as ProxyInternals;

  test('가용 후보를 라운드로빈으로 돌려 요청마다 시작 후보를 분산한다', async () => {
    const spy = spyOn(modelService, 'resolvePublicModelAliasCandidates').mockResolvedValue(
      CANDIDATES
    );
    try {
      const service = createService();
      await expect(service.resolveTargetModels('deepseek-4.1', ['text'], 'text')).resolves.toEqual([
        VAAYA_CANDIDATE,
        MOONMATH_CANDIDATE,
        SANDBASE_CANDIDATE,
      ]);
      await expect(service.resolveTargetModels('deepseek-4.1', ['text'], 'text')).resolves.toEqual([
        MOONMATH_CANDIDATE,
        SANDBASE_CANDIDATE,
        VAAYA_CANDIDATE,
      ]);
      await expect(service.resolveTargetModels('deepseek-4.1', ['text'], 'text')).resolves.toEqual([
        SANDBASE_CANDIDATE,
        VAAYA_CANDIDATE,
        MOONMATH_CANDIDATE,
      ]);
      await expect(service.resolveTargetModels('deepseek-4.1', ['text'], 'text')).resolves.toEqual([
        VAAYA_CANDIDATE,
        MOONMATH_CANDIDATE,
        SANDBASE_CANDIDATE,
      ]);
    } finally {
      spy.mockRestore();
    }
  });

  test('활성 요청이 적은 후보를 우선하고 동률이면 커서 순서를 유지한다', async () => {
    const spy = spyOn(modelService, 'resolvePublicModelAliasCandidates').mockResolvedValue(
      CANDIDATES
    );
    try {
      const service = createService();
      service.rotator.acquireKey('vaaya', VAAYA_KEY);
      const ordered = await service.resolveTargetModels('deepseek-4.1', ['text'], 'text');
      expect(ordered).toEqual([MOONMATH_CANDIDATE, SANDBASE_CANDIDATE, VAAYA_CANDIDATE]);
      service.rotator.releaseKey('vaaya', VAAYA_KEY);
    } finally {
      spy.mockRestore();
    }
  });

  test('쿨다운/소진된 후보는 가용 후보 뒤로 밀어 페일오버 순서를 보장한다', async () => {
    const spy = spyOn(modelService, 'resolvePublicModelAliasCandidates').mockResolvedValue(
      CANDIDATES
    );
    try {
      const service = createService();
      service.cooldown.setCooldown('vaaya', VAAYA_CANDIDATE, VAAYA_KEY, 60_000, 'rpm_exceeded');
      const ordered = await service.resolveTargetModels('deepseek-4.1', ['text'], 'text');
      expect(ordered).toEqual([MOONMATH_CANDIDATE, SANDBASE_CANDIDATE, VAAYA_CANDIDATE]);
    } finally {
      spy.mockRestore();
    }
  });

  test('카탈로그에 없는 Claude 모델명(Claude Code 기본값)은 기본 공개 별칭 후보로 호환 라우팅한다', async () => {
    const findSpy = spyOn(modelService, 'findModelById').mockResolvedValue(null);
    const aliasSpy = spyOn(modelService, 'resolvePublicModelAliasCandidates').mockImplementation(
      (async (alias: string) =>
        alias === 'deepseek-4.1'
          ? CANDIDATES
          : []) as unknown as typeof modelService.resolvePublicModelAliasCandidates
    );
    try {
      const service = createService();
      const ordered = await service.resolveTargetModels('claude-haiku-5-5', ['text'], 'text');
      expect(aliasSpy).toHaveBeenCalledWith('deepseek-4.1');
      expect(ordered).toEqual([VAAYA_CANDIDATE, MOONMATH_CANDIDATE, SANDBASE_CANDIDATE]);
    } finally {
      findSpy.mockRestore();
      aliasSpy.mockRestore();
    }
  });

  test('카탈로그에 있는 Claude 모델명은 호환 라우팅하지 않고 그대로 보낸다', async () => {
    const findSpy = spyOn(modelService, 'findModelById').mockResolvedValue(
      meta({ id: 'claude-haiku-5-5', providerName: 'test' })
    );
    const aliasSpy = spyOn(modelService, 'resolvePublicModelAliasCandidates').mockImplementation(
      (async (alias: string) =>
        alias === 'deepseek-4.1'
          ? CANDIDATES
          : []) as unknown as typeof modelService.resolvePublicModelAliasCandidates
    );
    try {
      const service = createService();
      const ordered = await service.resolveTargetModels('claude-haiku-5-5', ['text'], 'text');
      expect(aliasSpy).not.toHaveBeenCalledWith('deepseek-4.1');
      expect(ordered).toEqual(['claude-haiku-5-5']);
    } finally {
      findSpy.mockRestore();
      aliasSpy.mockRestore();
    }
  });

  afterAll(() => {
    // ProxyService 생성자가 전역 ModelService에 등록한 키 해석기를 원복한다.
    modelService.setSandbaseKeyResolver(null);
    modelService.setTokenharborKeyResolver(null);
    modelService.setMoonmathKeyResolver(null);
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
