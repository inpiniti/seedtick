// session-sticky-routing.test.ts - 공개 별칭 세션 스티키 라우팅(캐시 재사용/페일오버) 테스트
import { afterAll, describe, expect, spyOn, test } from 'bun:test';
import { modelService } from '../src/domain/models/ModelService.ts';
import { ProxyService } from '../src/domain/proxy/ProxyService.ts';
import type { ChatRequest, ChatResponse, GatewayError, LLMProvider } from '../src/domain/types.ts';

const ALIAS = 'deepseek-4.1';
const VAAYA_CANDIDATE = 'vaaya/sticky-test';
const SANDBASE_CANDIDATE = 'sandbase/sticky-test';

interface AdapterCall {
  provider: LLMProvider;
  targetModel: string;
  apiKey: string;
}

interface AdapterCallResult {
  ok: boolean;
  status: number;
  response?: ChatResponse;
  stream?: ReadableStream<Uint8Array>;
  errorBody: string;
}

interface StickyRouteSnapshot {
  targetModel: string;
  provider: LLMProvider;
  key: string;
  lastUsedAt: number;
}

type StickyProxyInternals = {
  adapters: Map<
    string,
    {
      call?: (request: ChatRequest, modelId: string, apiKey: string) => Promise<AdapterCallResult>;
      callStream?: (
        request: ChatRequest,
        modelId: string,
        apiKey: string
      ) => Promise<AdapterCallResult>;
    }
  >;
  stickyRoutes: Map<string, StickyRouteSnapshot>;
  slotIndex: number;
  aliasCursors: Map<string, number>;
  directCursors: Map<LLMProvider, number>;
  chat(
    request: ChatRequest,
    opencodeKeyOverride?: string,
    options?: { sessionKey?: string }
  ): Promise<ChatResponse | GatewayError>;
  chatStream(
    request: ChatRequest,
    opencodeKeyOverride?: string,
    options?: { sessionKey?: string }
  ): Promise<{ ok: true; stream: ReadableStream<Uint8Array> } | GatewayError>;
};

function createService(providers: Array<{ provider: LLMProvider; keys: string[] }>) {
  return new ProxyService(undefined, providers) as unknown as StickyProxyInternals;
}

function okResponse(model: string): AdapterCallResult {
  return {
    ok: true,
    status: 200,
    response: {
      id: `chatcmpl-${model}`,
      object: 'chat.completion',
      model,
      choices: [
        {
          index: 0,
          message: { role: 'assistant', content: '응답' },
          finish_reason: 'stop',
        },
      ],
      usage: { prompt_tokens: 10, completion_tokens: 4, total_tokens: 14 },
    },
    errorBody: '',
  };
}

function attachCallStub(
  service: StickyProxyInternals,
  provider: LLMProvider,
  calls: AdapterCall[],
  handler: (call: AdapterCall) => AdapterCallResult = (call) => okResponse(call.targetModel)
): void {
  service.adapters.set(provider, {
    call: async (_request, modelId, apiKey) => {
      const call = { provider, targetModel: modelId, apiKey };
      calls.push(call);
      return handler(call);
    },
  });
}

function attachStreamStub(
  service: StickyProxyInternals,
  provider: LLMProvider,
  calls: AdapterCall[]
): void {
  service.adapters.set(provider, {
    callStream: async (_request, modelId, apiKey) => {
      calls.push({ provider, targetModel: modelId, apiKey });
      return {
        ok: true,
        status: 200,
        stream: new ReadableStream<Uint8Array>(),
        errorBody: '',
      };
    },
  });
}

describe('공개 별칭 세션 스티키 라우팅', () => {
  const VAAYA_KEYS = ['vaaya-sticky-key-1111', 'vaaya-sticky-key-2222'];
  const SANDBASE_KEYS = ['sandbase-sticky-key-1111', 'sandbase-sticky-key-2222'];

  test('같은 세션은 선택한 후보와 키를 재사용하고 새 세션은 다른 후보/키로 분산한다', async () => {
    const candidateSpy = spyOn(modelService, 'resolvePublicModelAliasCandidates').mockResolvedValue(
      [VAAYA_CANDIDATE, SANDBASE_CANDIDATE]
    );
    try {
      const service = createService([
        { provider: 'vaaya', keys: VAAYA_KEYS },
        { provider: 'sandbase', keys: SANDBASE_KEYS },
      ]);
      const calls: AdapterCall[] = [];
      attachCallStub(service, 'vaaya', calls);
      attachCallStub(service, 'sandbase', calls);

      const request: ChatRequest = {
        model: ALIAS,
        messages: [{ role: 'user', content: '프롬프트 본문' }],
      };
      const first = await service.chat(request, undefined, { sessionKey: 'session-a' });
      expect('error' in first).toBe(false);
      expect(calls).toEqual([
        { provider: 'vaaya', targetModel: VAAYA_CANDIDATE, apiKey: VAAYA_KEYS[0] },
      ]);
      expect(service.aliasCursors.get(ALIAS)).toBe(1);
      expect(service.directCursors.get('vaaya')).toBe(1);

      const followUp: ChatRequest = {
        model: ALIAS,
        messages: [
          ...request.messages,
          { role: 'assistant', content: '이전 응답' },
          { role: 'user', content: '후속 요청' },
        ],
      };
      const second = await service.chat(followUp, undefined, { sessionKey: 'session-a' });
      expect('error' in second).toBe(false);
      expect(calls[1]).toEqual({
        provider: 'vaaya',
        targetModel: VAAYA_CANDIDATE,
        apiKey: VAAYA_KEYS[0],
      });
      expect(service.aliasCursors.get(ALIAS)).toBe(1);
      expect(service.directCursors.get('vaaya')).toBe(1);

      // 새 세션: 다음 별칭 커서(샌드베이스)와 첫 키로 분산한다.
      const third = await service.chat(request, undefined, { sessionKey: 'session-b' });
      expect('error' in third).toBe(false);
      expect(calls[2]).toEqual({
        provider: 'sandbase',
        targetModel: 'sticky-test',
        apiKey: SANDBASE_KEYS[0],
      });
      expect(service.aliasCursors.get(ALIAS)).toBe(0);
      expect(service.stickyRoutes.get(`${ALIAS}:session-b`)).toMatchObject({
        targetModel: SANDBASE_CANDIDATE,
        provider: 'sandbase',
        key: SANDBASE_KEYS[0],
      });

      // 같은 세션 재요청: 업스트림 변환 전 원본 후보 ID로 고정된 샌드베이스 라우트를 재사용한다.
      const fourth = await service.chat(request, undefined, { sessionKey: 'session-b' });
      expect('error' in fourth).toBe(false);
      expect(calls[3]).toEqual({
        provider: 'sandbase',
        targetModel: 'sticky-test',
        apiKey: SANDBASE_KEYS[0],
      });
      expect(service.aliasCursors.get(ALIAS)).toBe(0);

      // 또 다른 새 세션: 별칭 커서가 바야로 돌아오고 바야 키 커서는 다음 키를 쓴다.
      const fifth = await service.chat(request, undefined, { sessionKey: 'session-c' });
      expect('error' in fifth).toBe(false);
      expect(calls[4]).toEqual({
        provider: 'vaaya',
        targetModel: VAAYA_CANDIDATE,
        apiKey: VAAYA_KEYS[1],
      });
      expect(service.aliasCursors.get(ALIAS)).toBe(1);
    } finally {
      candidateSpy.mockRestore();
    }
  });

  test('명시 세션 키가 없으면 대화 앞부분으로 키를 유도해 세션을 고정한다', async () => {
    const candidateSpy = spyOn(modelService, 'resolvePublicModelAliasCandidates').mockResolvedValue(
      [VAAYA_CANDIDATE, SANDBASE_CANDIDATE]
    );
    try {
      const service = createService([
        { provider: 'vaaya', keys: VAAYA_KEYS },
        { provider: 'sandbase', keys: SANDBASE_KEYS },
      ]);
      const calls: AdapterCall[] = [];
      attachCallStub(service, 'vaaya', calls);
      attachCallStub(service, 'sandbase', calls);

      const request: ChatRequest = {
        model: ALIAS,
        messages: [
          { role: 'system', content: '시스템 프롬프트' },
          { role: 'user', content: '첫 질문' },
        ],
      };
      const first = await service.chat(request);
      expect('error' in first).toBe(false);

      const appended: ChatRequest = {
        model: ALIAS,
        messages: [
          ...request.messages,
          { role: 'assistant', content: '이전 답변' },
          { role: 'user', content: '후속 질문' },
        ],
      };
      const second = await service.chat(appended);
      expect('error' in second).toBe(false);

      const otherConversation: ChatRequest = {
        model: ALIAS,
        messages: [{ role: 'user', content: '다른 첫 질문' }],
      };
      const third = await service.chat(otherConversation);
      expect('error' in third).toBe(false);

      expect(calls).toEqual([
        { provider: 'vaaya', targetModel: VAAYA_CANDIDATE, apiKey: VAAYA_KEYS[0] },
        { provider: 'vaaya', targetModel: VAAYA_CANDIDATE, apiKey: VAAYA_KEYS[0] },
        { provider: 'sandbase', targetModel: 'sticky-test', apiKey: SANDBASE_KEYS[0] },
      ]);
      expect(service.stickyRoutes.size).toBe(2);
    } finally {
      candidateSpy.mockRestore();
    }
  });

  test('후보 실패 시 다음 후보로 페일오버하고 성공한 라우트로 스티키를 다시 고정한다', async () => {
    const candidateSpy = spyOn(modelService, 'resolvePublicModelAliasCandidates').mockResolvedValue(
      [VAAYA_CANDIDATE, SANDBASE_CANDIDATE]
    );
    try {
      const service = createService([
        { provider: 'vaaya', keys: [VAAYA_KEYS[0]] },
        { provider: 'sandbase', keys: [SANDBASE_KEYS[0]] },
      ]);
      const calls: AdapterCall[] = [];
      attachCallStub(service, 'vaaya', calls, () => ({
        ok: false,
        status: 400,
        errorBody: JSON.stringify({ error: { message: 'upstream rejected request' } }),
      }));
      attachCallStub(service, 'sandbase', calls);

      const request: ChatRequest = {
        model: ALIAS,
        messages: [{ role: 'user', content: '페일오버 질문' }],
      };
      const first = await service.chat(request, undefined, { sessionKey: 'session-failover' });
      expect('error' in first).toBe(false);
      expect(calls.map((call) => call.provider)).toEqual(['vaaya', 'sandbase']);
      expect(service.stickyRoutes.get(`${ALIAS}:session-failover`)).toMatchObject({
        targetModel: SANDBASE_CANDIDATE,
        provider: 'sandbase',
        key: SANDBASE_KEYS[0],
      });

      const second = await service.chat(request, undefined, { sessionKey: 'session-failover' });
      expect('error' in second).toBe(false);
      expect(calls.map((call) => call.provider)).toEqual(['vaaya', 'sandbase', 'sandbase']);
      expect(service.aliasCursors.get(ALIAS)).toBe(1);
    } finally {
      candidateSpy.mockRestore();
    }
  });

  test('통합 슬롯 풀에서도 같은 세션의 선호 슬롯을 먼저 쓰고 슬롯 커서를 유지한다', async () => {
    const modelA = 'sticky-pool/model-a:free';
    const modelB = 'sticky-pool/model-b:free';
    const candidateSpy = spyOn(modelService, 'resolvePublicModelAliasCandidates').mockResolvedValue(
      [modelA, modelB]
    );
    try {
      const service = createService([
        { provider: 'openrouter', keys: ['or-sticky-1', 'or-sticky-2'] },
      ]);
      const calls: AdapterCall[] = [];
      attachCallStub(service, 'openrouter', calls);

      const request: ChatRequest = {
        model: ALIAS,
        messages: [{ role: 'user', content: '통합 풀 질문' }],
      };
      const first = await service.chat(request, undefined, { sessionKey: 'pool-session-a' });
      expect('error' in first).toBe(false);
      expect(calls[0]).toEqual({
        provider: 'openrouter',
        targetModel: modelA,
        apiKey: 'or-sticky-1',
      });
      expect(service.slotIndex).toBe(1);
      expect(service.aliasCursors.get(ALIAS)).toBe(1);

      const second = await service.chat(request, undefined, { sessionKey: 'pool-session-a' });
      expect('error' in second).toBe(false);
      expect(calls[1]).toEqual({
        provider: 'openrouter',
        targetModel: modelA,
        apiKey: 'or-sticky-1',
      });
      expect(service.slotIndex).toBe(1);
      expect(service.aliasCursors.get(ALIAS)).toBe(1);

      const third = await service.chat(request, undefined, { sessionKey: 'pool-session-b' });
      expect('error' in third).toBe(false);
      expect(calls[2]).toEqual({
        provider: 'openrouter',
        targetModel: modelB,
        apiKey: 'or-sticky-2',
      });
      expect(service.slotIndex).toBe(0);
      expect(service.aliasCursors.get(ALIAS)).toBe(0);
    } finally {
      candidateSpy.mockRestore();
    }
  });

  test('chatStream도 같은 세션의 후보/키를 재사용하고 새 세션은 분산한다', async () => {
    const candidateSpy = spyOn(modelService, 'resolvePublicModelAliasCandidates').mockResolvedValue(
      [VAAYA_CANDIDATE, SANDBASE_CANDIDATE]
    );
    try {
      const service = createService([
        { provider: 'vaaya', keys: VAAYA_KEYS },
        { provider: 'sandbase', keys: SANDBASE_KEYS },
      ]);
      const calls: AdapterCall[] = [];
      attachStreamStub(service, 'vaaya', calls);
      attachStreamStub(service, 'sandbase', calls);

      const request: ChatRequest = {
        model: ALIAS,
        messages: [{ role: 'user', content: '스트림 질문' }],
      };
      const first = await service.chatStream(request, undefined, {
        sessionKey: 'stream-session-a',
      });
      expect('error' in first).toBe(false);
      const second = await service.chatStream(request, undefined, {
        sessionKey: 'stream-session-a',
      });
      expect('error' in second).toBe(false);
      const third = await service.chatStream(request, undefined, {
        sessionKey: 'stream-session-b',
      });
      expect('error' in third).toBe(false);
      const fourth = await service.chatStream(request, undefined, {
        sessionKey: 'stream-session-b',
      });
      expect('error' in fourth).toBe(false);

      expect(calls).toEqual([
        { provider: 'vaaya', targetModel: VAAYA_CANDIDATE, apiKey: VAAYA_KEYS[0] },
        { provider: 'vaaya', targetModel: VAAYA_CANDIDATE, apiKey: VAAYA_KEYS[0] },
        { provider: 'sandbase', targetModel: 'sticky-test', apiKey: SANDBASE_KEYS[0] },
        { provider: 'sandbase', targetModel: 'sticky-test', apiKey: SANDBASE_KEYS[0] },
      ]);
      expect(service.aliasCursors.get(ALIAS)).toBe(0);
    } finally {
      candidateSpy.mockRestore();
    }
  });

  afterAll(() => {
    // ProxyService 생성자가 전역 ModelService에 등록한 키 해석기를 원복한다.
    modelService.setSandbaseKeyResolver(null);
    modelService.setTokenharborKeyResolver(null);
    modelService.setMoonmathKeyResolver(null);
  });
});
