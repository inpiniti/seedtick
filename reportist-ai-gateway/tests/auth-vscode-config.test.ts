// tests/auth-vscode-config.test.ts - 전역 인증 및 VS Code 설정 생성 엔드포인트
import { afterAll, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { app } from '../src/app.ts';
import { modelService } from '../src/domain/models/ModelService.ts';
import { requestLogService } from '../src/domain/request-log/RequestLogService.ts';
import { authHeader } from './test-auth.ts';

const FIXTURE = [
  {
    id: 'nvidia/nemotron-3.5-super-vl:free',
    name: 'NVIDIA: Nemotron 3.5 Super VL (free)',
    created: 1792076662,
    context_length: 1_000_000,
    description: 'vision-language model with tool support',
    architecture: {
      modality: 'text+image+video->text',
      input_modalities: ['text', 'image', 'video'],
      output_modalities: ['text'],
    },
    supported_parameters: ['tools'],
    benchmarks: {},
    reasoning: {},
  },
  {
    id: 'recraft/recraft-v4.1-flash-v2:free',
    name: 'Recraft: Recraft V4.1 Flash V2 (free)',
    created: 1794608385,
    context_length: 65536,
    description: 'text to image',
    architecture: {
      modality: 'text->image',
      input_modalities: ['text'],
      output_modalities: ['image'],
    },
    supported_parameters: [],
    benchmarks: {},
    reasoning: {},
  },
];

let fetchSpy: ReturnType<typeof spyOn> | null = null;

type CacheState = { cache: unknown; lastFetchTime: number };
const resetModelCache = () => {
  const state = modelService as unknown as CacheState;
  state.cache = null;
  state.lastFetchTime = 0;
};

const clearCatalogState = () => {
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

beforeEach(() => {
  // 모든 테스트가 실제 네트워크를 타지 않도록 파일 전체에서 fetch를 고정 픽스처로 대체한다.
  fetchSpy?.mockRestore();
  resetModelCache();
  clearCatalogState();
  const mockFetch = (async (input: Parameters<typeof fetch>[0]) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.includes('/api/frontend/v1/models/find')) {
      return new Response(JSON.stringify({ data: { endpoint_perf: {}, models: [] } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ data: FIXTURE }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as unknown as typeof fetch;
  fetchSpy = spyOn(globalThis, 'fetch').mockImplementation(mockFetch);
});

afterAll(() => {
  fetchSpy?.mockRestore();
  fetchSpy = null;
  // 이 파일의 픽스처 캐시·카탈로그 상태가 다른 테스트 파일에 새지 않도록 초기화한다.
  resetModelCache();
  clearCatalogState();
});

describe('전역 인증 미들웨어', () => {
  it('게이트웨이 성격이 아닌 라우트(주식·트렌드·토론·의사결정)는 제거돼 404를 반환한다', async () => {
    for (const path of [
      '/v1/swing/specialists',
      '/v1/stock-stage/specialists',
      '/v1/trends',
      '/v1/yahoo/quote-summary/AAPL',
    ]) {
      const response = await app.handle(new Request(`http://localhost${path}`));
      expect(response.status).toBe(404);
    }
    const discussions = await app.handle(
      new Request('http://localhost/v1/discussions/prepare', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ topic: '테스트 주제입니다' }),
      })
    );
    expect(discussions.status).toBe(404);
  });

  it('공개 모델 엔드포인트는 인증 없이 접근할 수 있다', async () => {
    const response = await app.handle(new Request('http://localhost/v1/models'));
    expect(response.status).toBe(200);
  });

  it('보호된 엔드포인트는 토큰 없이 401을 반환한다', async () => {
    const response = await app.handle(new Request('http://localhost/debug/keys'));
    expect(response.status).toBe(401);
    const json = (await response.json()) as { error: { code: string } };
    expect(json.error.code).toBe('UNAUTHORIZED');
  });

  it('잘못된 토큰은 401을 반환한다', async () => {
    const response = await app.handle(
      new Request('http://localhost/debug/keys', {
        headers: { authorization: 'Bearer definitely-wrong' },
      })
    );
    expect(response.status).toBe(401);
    const json = (await response.json()) as { error: { code: string } };
    expect(json.error.code).toBe('INVALID_TOKEN');
  });

  it('인증 실패(401)도 요청 로그에 남는다', async () => {
    await app.handle(
      new Request('http://localhost/v1/chat/completions', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: 'x', messages: [{ role: 'user', content: 'hi' }] }),
      })
    );
    const entry = requestLogService
      .listRecent(10)
      .find(
        (e) => e.source === 'auth' && e.httpStatus === 401 && e.modelId === '/v1/chat/completions'
      );
    expect(entry).toBeDefined();
    expect(entry?.provider).toBe('gateway-auth');
    expect(entry?.modelId).toBe('/v1/chat/completions');
    expect(entry?.status).toBe('failure');
  });

  it('올바른 게이트웨이 시크릿은 통과한다', async () => {
    const response = await app.handle(
      new Request('http://localhost/debug/keys', { headers: authHeader() })
    );
    expect(response.status).toBe(200);
  });
});

describe('GET /v1/models/vscode-config', () => {
  it('VS Code Custom Endpoint 배열을 올바른 모델 ID로 생성한다', async () => {
    // OpenCode 시드는 키 유무와 무관하게 항상 노출된다.
    const response = await app.handle(
      new Request('http://gateway.test/v1/models/vscode-config?refresh=1')
    );
    expect(response.status).toBe(200);
    const json = (await response.json()) as Array<{
      name: string;
      vendor: string;
      apiType: string;
      apiKey: string;
      models: Array<{
        id: string;
        name: string;
        url: string;
        toolCalling: boolean;
        vision: boolean;
        maxInputTokens: number;
        maxOutputTokens: number;
      }>;
    }>;

    expect(json).toHaveLength(1);
    const group = json[0];
    expect(group?.vendor).toBe('customendpoint');
    expect(group?.apiType).toBe('chat-completions');
    expect(group?.apiKey).toBe('REPLACE_WITH_GATEWAY_SECRET');

    const byId = new Map((group?.models ?? []).map((model) => [model.id, model]));
    // OpenRouter 원본과 OpenCode 미러(Zen 조회가 같은 픽스처를 반환)는 공개 별칭 하나로 합쳐진다.
    expect(byId.has('nvidia/nemotron-3.5-super-vl:free')).toBe(false);
    expect(byId.has('opencode/nemotron-3.5-super-vl-free')).toBe(false);
    const nemotron = byId.get('nemotron-3.5-super-vl');
    expect(nemotron?.name).toBe('openrouter/nemotron-3.5-super-vl');
    expect(nemotron?.url).toBe('http://gateway.test/v1/chat/completions');
    expect(nemotron?.vision).toBe(true);
    expect(nemotron?.maxInputTokens).toBe(128000);

    const hy4 = byId.get('opencode/hy4-flash-free');
    expect(hy4?.name).toBe('opencode/hy4-flash-free');

    // 이미지 생성 모델은 채팅 설정에서 제외한다.
    expect(byId.has('recraft/recraft-v4.1-flash-v2:free')).toBe(false);
  });

  it('apiKeyInput 쿼리로 VS Code 시크릿 참조를 넣을 수 있다', async () => {
    const response = await app.handle(
      new Request('http://gateway.test/v1/models/vscode-config?apiKeyInput=chat.lm.secret.abc')
    );
    expect(response.status).toBe(200);
    const json = (await response.json()) as Array<{ apiKey: string }>;
    expect(json[0]?.apiKey).toBe('${input:chat.lm.secret.abc}');
  });
});
