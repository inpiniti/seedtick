// opencode.test.ts — OpenCode 무료 브릿지 프로바이더
import { afterEach, beforeEach, describe, expect, test, vi } from 'bun:test';
import { env } from '../src/config/env.ts';
import type { ErrorLogService } from '../src/domain/error-log/ErrorLogService.ts';
import { ModelService, modelService } from '../src/domain/models/ModelService.ts';
import { ProxyService } from '../src/domain/proxy/ProxyService.ts';
import type { ChatRequest, ChatResponse, FreeModelMeta } from '../src/domain/types.ts';

const chatResponse: ChatResponse = {
  id: 'chatcmpl-opencode-test',
  object: 'chat.completion',
  model: 'opencode/hy4-flash-free',
  choices: [{ index: 0, message: { role: 'assistant', content: 'PONG' }, finish_reason: 'stop' }],
  usage: { prompt_tokens: 5, completion_tokens: 1, total_tokens: 6 },
};

const request: ChatRequest = {
  model: 'opencode/hy4-flash-free',
  messages: [{ role: 'user', content: 'Reply with PONG' }],
};

const criticalMock = vi.fn(async () => undefined);
const warningMock = vi.fn(async () => undefined);
const logger = {
  critical: criticalMock,
  warning: warningMock,
  info: () => {},
} as unknown as ErrorLogService;
const originalFetch = globalThis.fetch;

type ProxyInternals = {
  handleError(
    category: 'daily_exhausted' | 'model_not_found' | 'forbidden',
    provider: 'opencode',
    modelId: string,
    apiKey: string,
    allKeys: string[]
  ): Promise<void>;
  isModelFullyBlocked(modelId: string): boolean;
  getCooldownMap(): Map<string, { expiresAt: number | null; reason: string }>;
};

const DEFAULT_OPENCODE_KEYS = ['oc_sk_key111111', 'oc_sk_key222222'];

/** DB에서 로드된 opencode 키를 시뮬레이션해 ProxyService를 만든다. */
function createService(keys: string[] = DEFAULT_OPENCODE_KEYS): ProxyService {
  return new ProxyService(logger, [{ provider: 'opencode', keys }]);
}

describe('OpenCode bridge provider', () => {
  beforeEach(() => {
    env.opencodeBaseUrl = 'http://bridge.test/v1/chat/completions';
    env.opencodeBridgeConfigured = false;
    env.opencodeAllowPublic = true;
    env.gatewaySecret = 'gateway-secret';
    criticalMock.mockClear();
    warningMock.mockClear();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  test('opencode 모델 요청은 브릿지로 전달되고 키/시크릿 헤더가 설정된다', async () => {
    const spy = vi.fn(
      async (_input: unknown, _init?: RequestInit) =>
        new Response(JSON.stringify(chatResponse), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
    );
    globalThis.fetch = spy as unknown as typeof fetch;

    const service = createService();
    const result = await service.chat(request, 'oc_sk_override');

    expect('error' in result).toBe(false);
    const [, init] = spy.mock.calls[0];
    const headers = init?.headers as Record<string, string>;
    expect(headers['X-OpenCode-Api-Key']).toBe('oc_sk_override');
    expect(headers.Authorization).toBe('Bearer gateway-secret');
    expect(headers.Authorization).not.toContain('oc_sk_override');
  });

  test('429 응답이면 다음 키로 전환한다', async () => {
    const spy = vi.fn(async (_input: unknown, init?: RequestInit) => {
      const headers = init?.headers as Record<string, string>;
      if (headers['X-OpenCode-Api-Key'] === 'oc_sk_key111111') {
        return new Response(JSON.stringify({ error: { message: 'rate limited' } }), {
          status: 429,
        });
      }
      return new Response(JSON.stringify(chatResponse), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    globalThis.fetch = spy as unknown as typeof fetch;

    const service = createService();
    const result = await service.chat(request);

    expect('error' in result).toBe(false);
    const usedKeys = spy.mock.calls.map(
      (call) => (call[1]?.headers as Record<string, string>)['X-OpenCode-Api-Key']
    );
    expect(usedKeys).toContain('oc_sk_key111111');
    expect(usedKeys).toContain('oc_sk_key222222');
  });

  test('모든 키 소진 시 명시적 에러를 반환하고 다른 제공사로 폴백하지 않는다', async () => {
    globalThis.fetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ error: { message: 'rate limited' } }), { status: 429 })
    ) as unknown as typeof fetch;

    const service = createService();
    const result = await service.chat(request);

    expect('error' in result).toBe(true);
    if ('error' in result) {
      expect(result.error.code).toBe('GATEWAY_OPENCODE_EXHAUSTED');
      expect(result.error.attempts).toHaveLength(3);
    }
    expect(logger.critical).toHaveBeenCalled();
  });

  test('일일 소진으로 표시된 키는 건너뛰고 남은 키로 요청한다', async () => {
    const exhaustedKey = 'oc_sk_key111111';
    const spy = vi.fn(async (_input: unknown, init?: RequestInit) => {
      const headers = init?.headers as Record<string, string>;
      expect(headers['X-OpenCode-Api-Key']).not.toBe(exhaustedKey);
      return new Response(JSON.stringify(chatResponse), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    globalThis.fetch = spy as unknown as typeof fetch;

    const service = createService();
    await (service as unknown as ProxyInternals).handleError(
      'daily_exhausted',
      'opencode',
      'opencode/hy4-flash-free',
      exhaustedKey,
      DEFAULT_OPENCODE_KEYS
    );

    const result = await service.chat(request);
    expect('error' in result).toBe(false);
    const usedKeys = spy.mock.calls.map(
      (call) => (call[1]?.headers as Record<string, string>)['X-OpenCode-Api-Key']
    );
    expect(usedKeys).toEqual(['oc_sk_key222222']);
  });

  test('502 인증 실패면 실패한 키만 차단하고 나머지 sk 키와 public 슬롯을 계속 시도한다', async () => {
    const spy = vi.fn(async (_input: unknown, init?: RequestInit) => {
      const headers = init?.headers as Record<string, string>;
      if (headers['X-OpenCode-Api-Key'] === 'public') {
        return new Response(JSON.stringify(chatResponse), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({ error: { message: '{"status":403,"type":"provider.auth"}' } }),
        { status: 502 }
      );
    });
    globalThis.fetch = spy as unknown as typeof fetch;

    const service = createService();
    const result = await service.chat(request);

    expect('error' in result).toBe(false);
    const usedKeys = spy.mock.calls.map(
      (call) => (call[1]?.headers as Record<string, string>)['X-OpenCode-Api-Key']
    );
    expect(usedKeys).toEqual(['oc_sk_key111111', 'oc_sk_key222222', 'public']);

    const cooldown = (service as unknown as ProxyInternals).getCooldownMap();
    expect(cooldown.get(`opencode:*:${DEFAULT_OPENCODE_KEYS[0].slice(-8)}`)?.reason).toBe(
      'forbidden'
    );
    expect(cooldown.get(`opencode:*:${DEFAULT_OPENCODE_KEYS[1].slice(-8)}`)?.reason).toBe(
      'forbidden'
    );

    // 다음 요청은 차단된 sk 키를 건너뛰고 바로 public으로 간다.
    const second = await service.chat(request);
    expect('error' in second).toBe(false);
    expect((spy.mock.calls[3]?.[1]?.headers as Record<string, string>)['X-OpenCode-Api-Key']).toBe(
      'public'
    );
  });

  test('무키(public)까지 502 인증 실패면 실패 키만 30분 차단하고 회로를 연다', async () => {
    globalThis.fetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ error: { message: '{"status":403,"type":"provider.auth"}' } }),
          { status: 502 }
        )
    ) as unknown as typeof fetch;

    const service = createService();
    const result = await service.chat(request);

    expect('error' in result).toBe(true);
    if ('error' in result) {
      expect(result.error.attempts).toHaveLength(3);
      expect(result.error.attempts[0]?.errorCategory).toBe('forbidden');
      expect(result.error.attempts[2]?.apiKeyHash).toBe('public');
    }
    expect(globalThis.fetch).toHaveBeenCalledTimes(3);
    const cooldown = (service as unknown as ProxyInternals).getCooldownMap();
    const blocked = cooldown.get(`opencode:*:${DEFAULT_OPENCODE_KEYS[0].slice(-8)}`);
    expect(blocked?.reason).toBe('forbidden');
    // 브리지 일시 장애 한 번으로 전 키를 반나절씩 죽이지 않도록 30분으로 짧게 잡는다.
    expect(blocked?.expiresAt).toBeGreaterThan(Date.now() + 29 * 60_000);
    expect(blocked?.expiresAt).toBeLessThan(Date.now() + 31 * 60_000);
    expect(cooldown.get('opencode:*:public')?.reason).toBe('forbidden');
  });

  test('502 인증 실패가 연달아 나도 남은 sk 키는 건드리지 않고 public만 검증한다', async () => {
    const keys = [
      'oc_sk_key111111',
      'oc_sk_key222222',
      'oc_sk_key333333',
      'oc_sk_key444444',
      'oc_sk_key555555',
    ];
    const spy = vi.fn(async (_input: unknown, init?: RequestInit) => {
      const headers = init?.headers as Record<string, string>;
      if (headers['X-OpenCode-Api-Key'] === 'public') {
        return new Response(JSON.stringify(chatResponse), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({ error: { message: '{"status":403,"type":"provider.auth"}' } }),
        { status: 502 }
      );
    });
    globalThis.fetch = spy as unknown as typeof fetch;

    const service = createService(keys);
    const result = await service.chat(request);

    expect('error' in result).toBe(false);
    const usedKeys = spy.mock.calls.map(
      (call) => (call[1]?.headers as Record<string, string>)['X-OpenCode-Api-Key']
    );
    // 서로 다른 키 2개가 인증 실패하면 공유 운명으로 보고 나머지 키는 시도조차 하지 않는다.
    expect(usedKeys).toEqual([keys[0], keys[1], 'public']);

    const cooldown = (service as unknown as ProxyInternals).getCooldownMap();
    expect(cooldown.get(`opencode:*:${keys[2].slice(-8)}`)).toBeUndefined();
    expect(cooldown.get(`opencode:*:${keys[3].slice(-8)}`)).toBeUndefined();
    expect(cooldown.get(`opencode:*:${keys[4].slice(-8)}`)).toBeUndefined();
  });

  test('전부 인증 실패해도 시도한 키 2개와 public만 차단하고 나머지는 여유로 남긴다', async () => {
    const keys = [
      'oc_sk_key111111',
      'oc_sk_key222222',
      'oc_sk_key333333',
      'oc_sk_key444444',
      'oc_sk_key555555',
    ];
    globalThis.fetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ error: { message: '{"status":403,"type":"provider.auth"}' } }),
          { status: 502 }
        )
    ) as unknown as typeof fetch;

    const service = createService(keys);
    const result = await service.chat(request);

    expect('error' in result).toBe(true);
    if ('error' in result) {
      expect(result.error.attempts).toHaveLength(3);
      expect(result.error.attempts.map((a) => a.apiKeyHash)).toEqual([
        keys[0].slice(-8),
        keys[1].slice(-8),
        'public',
      ]);
    }
    expect(globalThis.fetch).toHaveBeenCalledTimes(3);

    const cooldown = (service as unknown as ProxyInternals).getCooldownMap();
    for (const untouched of keys.slice(2)) {
      expect(cooldown.get(`opencode:*:${untouched.slice(-8)}`)).toBeUndefined();
    }
  });

  test('일일 소진도 서로 다른 키 2개에서 멈추고 다음 요청에서 남은 키를 이어서 검증한다', async () => {
    const keys = [
      'oc_sk_key111111',
      'oc_sk_key222222',
      'oc_sk_key333333',
      'oc_sk_key444444',
      'oc_sk_key555555',
    ];
    const spy = vi.fn(async (_input: unknown, init?: RequestInit) => {
      const headers = init?.headers as Record<string, string>;
      if (headers['X-OpenCode-Api-Key'] === 'public') {
        return new Response(JSON.stringify(chatResponse), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({ error: { message: 'FreeUsageLimitError: free usage limit reached' } }),
        { status: 429 }
      );
    });
    globalThis.fetch = spy as unknown as typeof fetch;

    const service = createService(keys);
    const first = await service.chat(request);
    expect('error' in first).toBe(false);

    const usedKeyAt = (index: number): string | undefined =>
      (spy.mock.calls[index]?.[1]?.headers as Record<string, string> | undefined)?.[
        'X-OpenCode-Api-Key'
      ];
    // 첫 요청은 키 2개만 소진으로 찍고 public으로 끝난다.
    expect([usedKeyAt(0), usedKeyAt(1), usedKeyAt(2)]).toEqual([keys[0], keys[1], 'public']);
    const exhaustedAfterFirst = [...service.getExhaustedMap().keys()];
    expect(exhaustedAfterFirst.some((k) => k.includes(keys[2].slice(-8)))).toBe(false);
    expect(exhaustedAfterFirst.some((k) => k.includes(keys[4].slice(-8)))).toBe(false);

    // 다음 요청은 소진으로 찍힌 키를 건너뛰고 남은 키부터 이어서 검증한다.
    const second = await service.chat(request);
    expect('error' in second).toBe(false);
    expect([usedKeyAt(3), usedKeyAt(4), usedKeyAt(5)]).toEqual([keys[2], keys[3], 'public']);
    const exhaustedAfterSecond = [...service.getExhaustedMap().keys()];
    expect(exhaustedAfterSecond.some((k) => k.includes(keys[4].slice(-8)))).toBe(false);
  });

  test('502 free-limit 응답은 일일 소진으로 처리해 리셋까지 키를 건너뛴다', async () => {
    const spy = vi.fn(async (_input: unknown, init?: RequestInit) => {
      const headers = init?.headers as Record<string, string>;
      if (headers['X-OpenCode-Api-Key'] === 'oc_sk_key111111') {
        return new Response(
          JSON.stringify({ error: { message: 'provider.free-limit: Try again in 15h 30m' } }),
          { status: 502 }
        );
      }
      return new Response(JSON.stringify(chatResponse), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    globalThis.fetch = spy as unknown as typeof fetch;

    const service = createService();
    const result = await service.chat(request);
    expect('error' in result).toBe(false);

    const usedKeyAt = (index: number): string | undefined =>
      (spy.mock.calls[index]?.[1]?.headers as Record<string, string> | undefined)?.[
        'X-OpenCode-Api-Key'
      ];
    expect(usedKeyAt(0)).toBe('oc_sk_key111111');
    expect(usedKeyAt(1)).toBe('oc_sk_key222222');

    // 다음 요청에서는 소진된 키를 건너뛰고 바로 남은 키로 간다.
    const second = await service.chat(request);
    expect('error' in second).toBe(false);
    expect(usedKeyAt(2)).toBe('oc_sk_key222222');
  });

  test('취소된 신호로 opencode 직접 호출 시 브릿지 요청을 보내지 않는다', async () => {
    const spy = vi.fn(
      async () =>
        new Response(JSON.stringify(chatResponse), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
    );
    globalThis.fetch = spy as unknown as typeof fetch;

    const controller = new AbortController();
    controller.abort();
    const service = createService();
    const result = await service.chat(request, undefined, {
      signal: controller.signal,
      deadlineMs: 1000,
    });

    expect('error' in result).toBe(true);
    if ('error' in result) expect(result.error.code).toBe('GATEWAY_REQUEST_ABORTED');
    expect(spy).not.toHaveBeenCalled();
  });

  test('DB에 opencode 키가 비어 있어도 브릿지가 설정되면 public 슬롯으로 호출한다', async () => {
    env.opencodeBridgeConfigured = true;
    const spy = vi.fn(
      async (_input: unknown, _init?: RequestInit) =>
        new Response(JSON.stringify(chatResponse), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
    );
    globalThis.fetch = spy as unknown as typeof fetch;

    const service = createService([]);
    const result = await service.chat(request);

    expect('error' in result).toBe(false);
    expect((spy.mock.calls[0]?.[1]?.headers as Record<string, string>)['X-OpenCode-Api-Key']).toBe(
      'public'
    );
  });

  test('provider.no-route로 분류된 opencode 모델은 카탈로그에서 제외되지 않는다', async () => {
    const service = createService() as unknown as ProxyInternals;
    await service.handleError(
      'model_not_found',
      'opencode',
      'opencode/hy4-flash-free',
      'oc_sk_key111111',
      DEFAULT_OPENCODE_KEYS
    );

    expect(modelService.isModelUnavailable('opencode/hy4-flash-free')).toBe(false);
    expect(service.isModelFullyBlocked('opencode/hy4-flash-free')).toBe(false);
  });

  test('모든 키가 막힌 모델은 자동 후보에서 제외된다', async () => {
    const service = createService() as unknown as ProxyInternals;
    const blockedModel = 'opencode/nemotron-3.5-lightning-free';

    expect(service.isModelFullyBlocked(blockedModel)).toBe(false);
    for (const key of [...DEFAULT_OPENCODE_KEYS, 'public']) {
      await service.handleError(
        'daily_exhausted',
        'opencode',
        blockedModel,
        key,
        DEFAULT_OPENCODE_KEYS
      );
    }
    expect(service.isModelFullyBlocked(blockedModel)).toBe(true);
    expect(service.isModelFullyBlocked('opencode/hy4-flash-free')).toBe(false);
  });

  test('isModelBlocked 모델은 자동 선택 후보에서 제외된다', async () => {
    const service = new ModelService();
    vi.spyOn(service, 'getFreeModels').mockResolvedValue([
      { id: 'blocked/model:free' },
      { id: 'ok/model:free' },
    ] as FreeModelMeta[]);

    const selected = await service.selectBestModel({
      outputModality: 'text',
      isModelBlocked: (id) => id === 'blocked/model:free',
    });

    expect(selected?.id).toBe('ok/model:free');
  });

  test('모든 OpenCode 무료 모델이 /v1/models 메타데이터에 포함된다', () => {
    const service = new ModelService();
    const models = (
      service as unknown as { withImageModels: (m: never[]) => FreeModelMeta[] }
    ).withImageModels([]);
    const ids = models.map((m) => m.id);

    expect(ids).toContain('opencode/hy4-flash-free');
    expect(ids).toContain('opencode/deepseek-v4.1-flash-free');
    expect(ids).toContain('opencode/muse-ember-1.1-free');
    expect(ids).toContain('opencode/subq-savant-1.4-free');
    expect(ids).toContain('opencode/flint-v1.1-free');
    // Zen 실시간 목록에서 빠진 구 모델은 시드에도 두지 않는다.
    expect(ids).not.toContain('opencode/beam-free');
    expect(ids).not.toContain('opencode/flint-40b-free');
    expect(ids).not.toContain('opencode/tidepool-alpha-free');
    expect(ids.filter((id) => id.startsWith('opencode/')).length).toBe(10);
  });

  test('OpenCode 모델은 실제 입력 모달리티와 capability를 노출한다', () => {
    const service = new ModelService();
    const models = (
      service as unknown as { withImageModels: (m: never[]) => FreeModelMeta[] }
    ).withImageModels([]);
    const byId = new Map(models.map((m) => [m.id, m]));

    const hy4 = byId.get('opencode/hy4-flash-free');
    expect(hy4?.inputModalities).toEqual(['text', 'image']);
    expect(hy4?.modality).toBe('text+image->text');
    expect(hy4?.dataPolicy?.training).toBe(true);
    expect(hy4?.supportsReasoning).toBe(true);
    expect(hy4?.supportsTools).toBe(true);
    expect(hy4?.supportedEfforts).toEqual(['none', 'high']);
    expect(hy4?.docsUrl).toBe('https://opencode.ai/docs/models/');

    const deepseek = byId.get('opencode/deepseek-v4.1-flash-free');
    expect(deepseek?.inputModalities).toEqual(['text', 'image']);
    expect(deepseek?.supportsReasoning).toBe(true);
    expect(deepseek?.supportsTools).toBe(true);
    expect(deepseek?.reasoningToggle).toBe(true);

    const muse = byId.get('opencode/muse-ember-1.1-free');
    expect(muse?.inputModalities).toEqual(['text', 'image', 'video']);
    expect(muse?.supportedEfforts).toContain('max');

    const flint = byId.get('opencode/flint-v1.1-free');
    expect(flint?.inputModalities).toEqual(['text']);
  });

  test('Zen 실시간 목록에서 무료 채팅 텍스트 모델만 골라 메타로 변환한다', async () => {
    globalThis.fetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            data: [
              {
                id: 'muse-ember-1.1-free',
                name: 'Muse Ember 1.1 Free',
                type: 'chat',
                release_date: '2026-12-08',
                description: 'Meta reasoning model',
                modalities: {
                  input: ['text', 'image/png', 'video/mp4', 'application/pdf'],
                  output: ['text'],
                },
                capabilities: {
                  tools: { supported: true },
                  reasoning: { supported: true, effort: ['low', 'high', 'max'] },
                  structured_output: true,
                },
                limit: { context: 1048576 },
                cost: { text: { input: { price: 0 }, output: { price: 0 } } },
              },
              {
                id: 'paid-chat',
                name: 'Paid Chat',
                type: 'chat',
                modalities: { input: ['text'], output: ['text'] },
                cost: { text: { input: { price: 0.1 }, output: { price: 0.5 } } },
              },
              {
                id: 'voice-free',
                name: 'Voice Free',
                type: 'chat',
                modalities: { input: ['text'], output: ['audio'] },
                cost: { text: { input: { price: 0 }, output: { price: 0 } } },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
    ) as unknown as typeof fetch;

    const service = new ModelService();
    const models = await service.fetchOpenCodeLiveModels();

    expect(models.map((m) => m.id)).toEqual(['opencode/muse-ember-1.1-free']);
    expect(models[0]?.name).toBe('OpenCode: Muse Ember 1.1 Free');
    expect(models[0]?.createdDate).toBe('2026-12-08');
    expect(models[0]?.contextLengthFormatted).toBe('1M tokens');
    expect(models[0]?.supportsTools).toBe(true);
    expect(models[0]?.supportsStructuredOutput).toBe(true);
    expect(models[0]?.supportedEfforts).toEqual(['low', 'high', 'max']);
    expect(models[0]?.inputModalities).toContain('image');
    expect(models[0]?.inputModalities).toContain('video');
  });
});
