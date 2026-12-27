// tools-passthrough.test.ts - OpenAI 호환 도구 호출 왕복(test → upstream → client) 검증
import { afterAll, beforeAll, describe, expect, spyOn, test } from 'bun:test';
import { app } from '../src/app.ts';
import { env } from '../src/config/env.ts';
import { modelService } from '../src/domain/models/ModelService.ts';
import { ProxyService } from '../src/domain/proxy/ProxyService.ts';
import { OpenAICompatAdapter } from '../src/domain/proxy/adapters/OpenAICompatAdapter.ts';
import type { ChatRequest, FreeModelMeta } from '../src/domain/types.ts';

const TOOLS = [
  {
    type: 'function',
    function: {
      name: 'get_weather',
      description: '도시의 날씨를 조회한다',
      parameters: {
        type: 'object',
        properties: { city: { type: 'string' } },
        required: ['city'],
      },
    },
  },
];

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

const toolCallResponse = {
  id: 'chatcmpl-tool-1',
  object: 'chat.completion',
  model: 'test-tool-model',
  choices: [
    {
      index: 0,
      message: {
        role: 'assistant',
        content: '',
        tool_calls: [
          {
            id: 'call_weather_1',
            type: 'function',
            function: { name: 'get_weather', arguments: '{"city":"Seoul"}' },
          },
        ],
      },
      finish_reason: 'tool_calls',
    },
  ],
  usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
};

const toolRequest: ChatRequest = {
  model: 'test-tool-model',
  messages: [
    { role: 'system', content: '도구를 사용해서 답하세요.' },
    { role: 'user', content: '서울 날씨 알려줘' },
  ],
  tools: TOOLS,
  tool_choice: 'auto',
};

describe('OpenAICompatAdapter 도구 호출 패스스루', () => {
  test('tools와 tool_choice를 upstream 요청 본문에 그대로 전달한다', async () => {
    let sentBody: Record<string, unknown> = {};
    const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (
      _input: unknown,
      init?: RequestInit
    ) => {
      sentBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      return jsonResponse(toolCallResponse);
    }) as unknown as typeof fetch);

    try {
      const adapter = new OpenAICompatAdapter({
        baseUrl: 'https://example.com/v1/chat/completions',
        apiKeys: ['test-key'],
      });
      const result = await adapter.call(toolRequest, 'test-tool-model', 'test-key');

      expect(result.ok).toBe(true);
      expect(sentBody.tools).toEqual(TOOLS);
      expect(sentBody.tool_choice).toBe('auto');
    } finally {
      fetchSpy.mockRestore();
    }
  });

  test('content가 비어 있는 tool_calls 응답을 성공으로 유지하고 tool_calls를 보존한다', async () => {
    const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async () =>
      jsonResponse(toolCallResponse)) as unknown as typeof fetch);

    try {
      const adapter = new OpenAICompatAdapter({
        baseUrl: 'https://example.com/v1/chat/completions',
        apiKeys: ['test-key'],
      });
      const result = await adapter.call(toolRequest, 'test-tool-model', 'test-key');

      expect(result.ok).toBe(true);
      const choice = result.response?.choices[0];
      expect(choice?.finish_reason).toBe('tool_calls');
      expect(choice?.message.tool_calls?.[0]?.function.name).toBe('get_weather');
      expect(choice?.message.tool_calls?.[0]?.function.arguments).toBe('{"city":"Seoul"}');
    } finally {
      fetchSpy.mockRestore();
    }
  });

  test('스트리밍 요청도 tools를 전달하고 SSE의 tool_calls 델타를 그대로 넘긴다', async () => {
    const encoder = new TextEncoder();
    const sse = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            'data: {"id":"1","choices":[{"index":0,"delta":{"role":"assistant","tool_calls":[{"index":0,"id":"call_weather_1","type":"function","function":{"name":"get_weather","arguments":"{\\"city\\":\\"Seoul\\"}"}}]}}]}\n\n'
          )
        );
        controller.enqueue(
          encoder.encode('data: {"choices":[{"finish_reason":"tool_calls"}]}\n\n')
        );
        controller.enqueue(encoder.encode('data: [DONE]\n\n'));
        controller.close();
      },
    });
    let sentBody: Record<string, unknown> = {};
    const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (
      _input: unknown,
      init?: RequestInit
    ) => {
      sentBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      return new Response(sse, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    }) as unknown as typeof fetch);

    try {
      const adapter = new OpenAICompatAdapter({
        baseUrl: 'https://example.com/v1/chat/completions',
        apiKeys: ['test-key'],
      });
      const result = await adapter.callStream(
        { ...toolRequest, stream: true },
        'test-tool-model',
        'test-key'
      );

      expect(result.ok).toBe(true);
      expect(sentBody.tools).toEqual(TOOLS);
      expect(sentBody.tool_choice).toBe('auto');
      const text = await new Response(result.stream).text();
      expect(text).toContain('"tool_calls"');
      expect(text).toContain('get_weather');
    } finally {
      fetchSpy.mockRestore();
    }
  });
});

describe('POST /v1/chat/completions 도구 호출 계약', () => {
  const originalSecret = env.gatewaySecret;

  beforeAll(() => {
    env.gatewaySecret = 'tools-test-secret';
  });

  afterAll(() => {
    env.gatewaySecret = originalSecret;
  });

  test('tool 결과 메시지와 tools를 받아 tool_calls 응답을 반환한다', async () => {
    let sentBody: Record<string, unknown> = {};
    const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (
      _input: unknown,
      init?: RequestInit
    ) => {
      sentBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      return jsonResponse(toolCallResponse);
    }) as unknown as typeof fetch);

    try {
      const response = await app.handle(
        new Request('http://localhost/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${env.gatewaySecret}`,
            'x-user-api-key': 'user-test-key',
            'x-user-provider': 'openai',
          },
          body: JSON.stringify({
            model: 'test-tool-model',
            messages: [
              ...toolRequest.messages,
              {
                role: 'assistant',
                content: '',
                tool_calls: toolCallResponse.choices[0].message.tool_calls,
              },
              {
                role: 'tool',
                tool_call_id: 'call_weather_1',
                content: '{"temperature":18,"condition":"sunny"}',
              },
            ],
            tools: TOOLS,
            tool_choice: 'auto',
          }),
        })
      );

      expect(response.status).toBe(200);
      const body = (await response.json()) as {
        choices: Array<{
          message: { tool_calls?: Array<{ function: { name: string } }> };
          finish_reason: string;
        }>;
      };
      expect(body.choices[0]?.finish_reason).toBe('tool_calls');
      expect(body.choices[0]?.message.tool_calls?.[0]?.function.name).toBe('get_weather');
      expect(sentBody.tools).toEqual(TOOLS);
      expect(sentBody.tool_choice).toBe('auto');
      const upstreamMessages = sentBody.messages as Array<Record<string, unknown>>;
      expect(upstreamMessages.at(-1)?.tool_call_id).toBe('call_weather_1');
    } finally {
      fetchSpy.mockRestore();
    }
  });
});

describe('도구 호출 자동 모델 선택', () => {
  test('tools가 있으면 도구 미지원 모델보다 도구 지원 모델을 우선한다', async () => {
    const base = {
      id: '',
      name: 'test',
      providerName: 'test',
      created: 0,
      createdDate: '2026-01-01',
      daysAgo: 0,
      contextLength: 1000,
      contextLengthFormatted: '1K',
      description: '',
      modality: 'text->text',
      inputModalities: ['text'],
      outputModalities: ['text'],
      intelligenceTier: 'free',
      parametersSummary: '',
      supportedParameters: ['tools'],
    } as FreeModelMeta;
    const getSpy = spyOn(modelService, 'getFreeModels').mockResolvedValue([
      { ...base, id: 'provider/no-tools:free', supportsTools: false, created: 2 },
      { ...base, id: 'provider/with-tools:free', supportsTools: true, created: 1 },
    ]);

    try {
      const selected = await modelService.selectBestModel({
        outputModality: 'text',
        requireTools: true,
      });
      expect(selected?.id).toBe('provider/with-tools:free');
    } finally {
      getSpy.mockRestore();
    }
  });

  test('tools가 포함된 공개 별칭(deepseek-4.1) 요청은 opencode-shim(opencode/*) 후보를 제외한다', async () => {
    const aliasSpy = spyOn(modelService, 'resolvePublicModelAliasCandidates').mockResolvedValue([
      'opencode/deepseek-v4.1-flash-free',
      'deepseek/deepseek-v4.1-flash:free',
      'deepseek-v4.1-flash',
    ]);
    const service = new ProxyService(undefined, [
      { provider: 'openrouter', keys: ['sk-or-test-key'] },
    ]);
    const resolveTargetModels = (
      service as unknown as {
        resolveTargetModels: (
          requestedModel: string | undefined,
          requiredInputs: Array<'text' | 'image' | 'audio' | 'video'>,
          outputModality: 'text' | 'image' | 'audio' | 'video',
          textOnlyModels?: boolean,
          preferFastNonReasoning?: boolean,
          requireTools?: boolean
        ) => Promise<string[]>;
      }
    ).resolveTargetModels.bind(service);

    try {
      const withTools = await resolveTargetModels(
        'deepseek-4.1',
        ['text'],
        'text',
        false,
        false,
        true
      );
      expect(withTools).not.toContain('opencode/deepseek-v4.1-flash-free');
      expect(withTools).toContain('deepseek/deepseek-v4.1-flash:free');
      expect(withTools).toContain('deepseek-v4.1-flash');

      const withoutTools = await resolveTargetModels(
        'deepseek-4.1',
        ['text'],
        'text',
        false,
        false,
        false
      );
      expect(withoutTools).toContain('opencode/deepseek-v4.1-flash-free');
    } finally {
      aliasSpy.mockRestore();
    }
  });

  test('opencode/* 명시 요청에 tools가 포함되면 chat/chatStream 모두 GATEWAY_MODEL_NOT_SUPPORTED를 반환한다', async () => {
    const service = new ProxyService(undefined, [{ provider: 'opencode', keys: ['sk-oc-test'] }]);
    const chatRes = await service.chat({
      model: 'opencode/deepseek-v4.1-flash-free',
      messages: [{ role: 'user', content: '서울 날씨 알려줘' }],
      tools: TOOLS,
    });
    expect('error' in chatRes).toBe(true);
    if ('error' in chatRes) {
      expect(chatRes.error.code).toBe('GATEWAY_MODEL_NOT_SUPPORTED');
    }

    const streamRes = await service.chatStream({
      model: 'opencode/deepseek-v4.1-flash-free',
      messages: [
        { role: 'user', content: '이전 도구 결과야' },
        { role: 'tool', tool_call_id: 'call_1', content: '{"ok":true}' },
      ],
    });
    expect('error' in streamRes).toBe(true);
    if ('error' in streamRes) {
      expect(streamRes.error.code).toBe('GATEWAY_MODEL_NOT_SUPPORTED');
    }
  });

  test('도구 왕복 히스토리(role=tool)가 있으면 tools 배열이 생략돼도 opencode/* 후보를 제외하고 비도구 스티키 라우트와 격리한다', async () => {
    const aliasSpy = spyOn(modelService, 'resolvePublicModelAliasCandidates').mockResolvedValue([
      'opencode/deepseek-v4.1-flash-free',
      'vaaya/deepseek-v4.1-test',
    ]);
    const service = new ProxyService(undefined, [
      { provider: 'opencode', keys: ['sk-oc-test'] },
      { provider: 'vaaya', keys: ['sk-vaaya-test'] },
    ]);
    const calls: Array<{ provider: string; model: string }> = [];
    const internal = service as unknown as {
      adapters: Map<
        string,
        {
          call?: (req: ChatRequest, modelId: string, apiKey: string) => Promise<unknown>;
        }
      >;
    };
    for (const provider of ['opencode', 'vaaya']) {
      internal.adapters.set(provider, {
        call: async (_req, modelId) => {
          calls.push({ provider, model: modelId });
          return {
            ok: true,
            status: 200,
            response: {
              id: `chatcmpl-${provider}`,
              object: 'chat.completion',
              model: modelId,
              choices: [
                {
                  index: 0,
                  message: { role: 'assistant', content: 'ok' },
                  finish_reason: 'stop',
                },
              ],
              usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 },
            },
            errorBody: '',
          };
        },
      });
    }

    try {
      // 1) 같은 세션에서 비도구 요청이 opencode에 스티키로 고정돼도
      await service.chat(
        { model: 'deepseek-4.1', messages: [{ role: 'user', content: '제목만 요약해줘' }] },
        undefined,
        { sessionKey: 'sess-tool-isolation' }
      );
      // 2) 이어지는 tool 히스토리 요청은 opencode가 아닌 vaaya로 라우팅된다.
      const res = await service.chat(
        {
          model: 'deepseek-4.1',
          messages: [
            { role: 'user', content: '이어서 진행해줘' },
            { role: 'tool', tool_call_id: 'call_1', content: '{"status":"ok"}' },
          ],
        },
        undefined,
        { sessionKey: 'sess-tool-isolation' }
      );
      expect('error' in res).toBe(false);
      expect(calls.at(-1)).toEqual({ provider: 'vaaya', model: 'vaaya/deepseek-v4.1-test' });
    } finally {
      aliasSpy.mockRestore();
    }
  });
});
