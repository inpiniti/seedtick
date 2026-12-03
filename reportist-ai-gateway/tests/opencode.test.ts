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

describe('OpenCode bridge provider', () => {
  beforeEach(() => {
    env.opencodeKeys = ['oc_sk_key111111', 'oc_sk_key222222'];
    env.opencodeBaseUrl = 'http://bridge.test/v1/chat/completions';
    env.opencodeBridgeConfigured = false;
    env.opencodeAllowPublic = true;
    env.gatewaySecret = 'gateway-secret';
    env.geminiKeys = [];
    env.openrouterKeys = [];
    env.kiloKeys = [];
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

    const service = new ProxyService(logger);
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

    const service = new ProxyService(logger);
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

    const service = new ProxyService(logger);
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

    const service = new ProxyService(logger);
    await (service as unknown as ProxyInternals).handleError(
      'daily_exhausted',
      'opencode',
      'opencode/hy4-flash-free',
      exhaustedKey,
      env.opencodeKeys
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

    const service = new ProxyService(logger);
    const result = await service.chat(request);

    expect('error' in result).toBe(false);
    const usedKeys = spy.mock.calls.map(
      (call) => (call[1]?.headers as Record<string, string>)['X-OpenCode-Api-Key']
    );
    expect(usedKeys).toEqual(['oc_sk_key111111', 'oc_sk_key222222', 'public']);

    const cooldown = (service as unknown as ProxyInternals).getCooldownMap();
    expect(cooldown.get(`opencode:*:${env.opencodeKeys[0].slice(-8)}`)?.reason).toBe('forbidden');
    expect(cooldown.get(`opencode:*:${env.opencodeKeys[1].slice(-8)}`)?.reason).toBe('forbidden');

    // 다음 요청은 차단된 sk 키를 건너뛰고 바로 public으로 간다.
    const second = await service.chat(request);
    expect('error' in second).toBe(false);
    expect((spy.mock.calls[3]?.[1]?.headers as Record<string, string>)['X-OpenCode-Api-Key']).toBe(
      'public'
    );
  });

  test('무키(public)까지 502 인증 실패면 제공사 전체를 6시간 차단한다', async () => {
    globalThis.fetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ error: { message: '{"status":403,"type":"provider.auth"}' } }),
          { status: 502 }
        )
    ) as unknown as typeof fetch;

    const service = new ProxyService(logger);
    const result = await service.chat(request);

    expect('error' in result).toBe(true);
    if ('error' in result) {
      expect(result.error.attempts).toHaveLength(3);
      expect(result.error.attempts[0]?.errorCategory).toBe('forbidden');
      expect(result.error.attempts[2]?.apiKeyHash).toBe('public');
    }
    expect(globalThis.fetch).toHaveBeenCalledTimes(3);
    const cooldown = (service as unknown as ProxyInternals).getCooldownMap();
    const blocked = cooldown.get(`opencode:*:${env.opencodeKeys[0].slice(-8)}`);
    expect(blocked?.reason).toBe('forbidden');
    expect(blocked?.expiresAt).toBeGreaterThan(Date.now() + 5 * 3_600_000);
    expect(cooldown.get('opencode:*:public')?.reason).toBe('forbidden');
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

    const service = new ProxyService(logger);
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
    const service = new ProxyService(logger);
    const result = await service.chat(request, undefined, {
      signal: controller.signal,
      deadlineMs: 1000,
    });

    expect('error' in result).toBe(true);
    if ('error' in result) expect(result.error.code).toBe('GATEWAY_REQUEST_ABORTED');
    expect(spy).not.toHaveBeenCalled();
  });

  test('OPENCODE_API_KEYS가 비어 있어도 브릿지가 설정되면 public 슬롯으로 호출한다', async () => {
    env.opencodeKeys = [];
    env.opencodeBridgeConfigured = true;
    const spy = vi.fn(
      async (_input: unknown, _init?: RequestInit) =>
        new Response(JSON.stringify(chatResponse), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
    );
    globalThis.fetch = spy as unknown as typeof fetch;

    const service = new ProxyService(logger);
    const result = await service.chat(request);

    expect('error' in result).toBe(false);
    expect((spy.mock.calls[0]?.[1]?.headers as Record<string, string>)['X-OpenCode-Api-Key']).toBe(
      'public'
    );
  });

  test('provider.no-route로 분류된 opencode 모델은 카탈로그에서 제외되지 않는다', async () => {
    const service = new ProxyService(logger) as unknown as ProxyInternals;
    await service.handleError(
      'model_not_found',
      'opencode',
      'opencode/hy4-flash-free',
      'oc_sk_key111111',
      env.opencodeKeys
    );

    expect(modelService.isModelUnavailable('opencode/hy4-flash-free')).toBe(false);
    expect(service.isModelFullyBlocked('opencode/hy4-flash-free')).toBe(false);
  });

  test('모든 키가 막힌 모델은 자동 후보에서 제외된다', async () => {
    const service = new ProxyService(logger) as unknown as ProxyInternals;
    const blockedModel = 'opencode/nemotron-3.5-lightning-free';

    expect(service.isModelFullyBlocked(blockedModel)).toBe(false);
    for (const key of [...env.opencodeKeys, 'public']) {
      await service.handleError('daily_exhausted', 'opencode', blockedModel, key, env.opencodeKeys);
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
    expect(ids).toContain('opencode/beam-free');
    expect(ids).not.toContain('opencode/tidepool-alpha-free');
    expect(ids.filter((id) => id.startsWith('opencode/')).length).toBe(9);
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

    const beam = byId.get('opencode/beam-free');
    expect(beam?.inputModalities).toEqual(['text']);
  });
});
