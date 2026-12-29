// openai-compat-adapter.test.ts - 추론 토큰 오염 방지 테스트
import { describe, expect, it, spyOn } from 'bun:test';
import {
  OpenAICompatAdapter,
  normalizeOpenAiCompatUsage,
} from '../src/domain/proxy/adapters/OpenAICompatAdapter.ts';

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('OpenAICompatAdapter', () => {
  it("reasoning_effort 'none'을 null로 버리지 않고 그대로 전달한다", async () => {
    let sentBody: Record<string, unknown> = {};
    const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (
      _input: unknown,
      init?: RequestInit
    ) => {
      sentBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      return jsonResponse({
        choices: [
          { index: 0, message: { role: 'assistant', content: '안녕!' }, finish_reason: 'stop' },
        ],
        usage: {},
      });
    }) as unknown as typeof fetch);

    try {
      const adapter = new OpenAICompatAdapter({
        baseUrl: 'https://example.com/v1/chat/completions',
        apiKeys: ['test-key'],
      });
      const result = await adapter.call(
        { messages: [{ role: 'user', content: '안녕?' }], reasoning_effort: 'none' },
        'test-model',
        'test-key'
      );

      expect(result.ok).toBe(true);
      expect(sentBody.reasoning_effort).toBe('none');
      expect(sentBody.reasoning).toEqual({ effort: 'none' });
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('top_p/stop을 그대로 전달하고 응답의 reasoning_content를 보존한다', async () => {
    let sentBody: Record<string, unknown> = {};
    const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (
      _input: unknown,
      init?: RequestInit
    ) => {
      sentBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      return jsonResponse({
        choices: [
          {
            index: 0,
            message: {
              role: 'assistant',
              content: '답변',
              reasoning_content: '생각 과정',
            },
            finish_reason: 'stop',
          },
        ],
        usage: { prompt_tokens: 4, completion_tokens: 5, total_tokens: 9 },
      });
    }) as unknown as typeof fetch);

    try {
      const adapter = new OpenAICompatAdapter({
        baseUrl: 'https://example.com/v1/chat/completions',
        apiKeys: ['test-key'],
      });
      const result = await adapter.call(
        {
          messages: [{ role: 'user', content: '안녕?' }],
          top_p: 0.4,
          stop: ['END'],
        },
        'deepseek-v4-flash-0731',
        'test-key'
      );

      expect(result.ok).toBe(true);
      expect(sentBody.top_p).toBe(0.4);
      expect(sentBody.stop).toEqual(['END']);
      expect(result.response?.choices[0]?.message.reasoning_content).toBe('생각 과정');
      expect(result.response?.choices[0]?.message.content).toBe('답변');
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('content가 비어 있고 reasoning만 있으면 성공으로 위장하지 않는다', async () => {
    const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async () =>
      jsonResponse({
        choices: [
          {
            index: 0,
            message: { role: 'assistant', content: '', reasoning: 'I should answer in Korean...' },
            finish_reason: 'stop',
          },
        ],
        usage: {},
      })) as unknown as typeof fetch);

    try {
      const adapter = new OpenAICompatAdapter({
        baseUrl: 'https://example.com/v1/chat/completions',
        apiKeys: ['test-key'],
      });
      const result = await adapter.call(
        { messages: [{ role: 'user', content: '안녕?' }] },
        'test-model',
        'test-key'
      );

      expect(result.ok).toBe(false);
      expect(result.status).toBe(422);
      expect(result.errorBody).toContain('reasoning_exhausted');
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('제공사가 500으로 감싼 중첩 429 에러를 읽을 수 있는 메시지와 429 상태로 복원한다', async () => {
    // 회귀 테스트: 일부 제공사는 OpenRouter 무료 모델의 429를 이스케이프된 JSON 문자열로 감싸
    // HTTP 500을 반환한다. 관리 UI에 원본이 그대로 노출되면 읽을 수 없으므로 풀어낸다.
    const inner = JSON.stringify({
      error: {
        message: 'Provider returned error',
        code: 429,
        metadata: {
          raw: 'z-ai/glm-5.3:free is temporarily rate-limited upstream. Please retry shortly',
        },
      },
    });
    const wrapped = JSON.stringify({
      error: `inference request failed: failed to invoke model 'z-ai/glm-5.3:free' from Openrouter: request failed with status 429: ${inner}`,
    });
    const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation(
      (async () => new Response(wrapped, { status: 500 })) as unknown as typeof fetch
    );

    try {
      const adapter = new OpenAICompatAdapter({
        baseUrl: 'https://api.example-provider.test/api/v1/chat/completions',
        apiKeys: ['test-key'],
      });
      const result = await adapter.call(
        { messages: [{ role: 'user', content: '안녕?' }] },
        'z-ai/glm-5.3:free',
        'test-key'
      );

      expect(result.ok).toBe(false);
      expect(result.status).toBe(429);
      expect(result.errorBody).toBe(
        'z-ai/glm-5.3:free is temporarily rate-limited upstream. Please retry shortly'
      );
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('callStream은 SSE 주석(: ping)을 건너뛴 뒤 정상 토큰 청크를 스트리밍한다', async () => {
    const encoder = new TextEncoder();
    const sse = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(': ping\n\n'));
        controller.enqueue(
          encoder.encode(
            'data: {"id":"1","choices":[{"index":0,"delta":{"role":"assistant","content":"안녕"}}]}\n\n'
          )
        );
        controller.enqueue(encoder.encode('data: [DONE]\n\n'));
        controller.close();
      },
    });
    const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation(
      (async () =>
        new Response(sse, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        })) as unknown as typeof fetch
    );

    try {
      const adapter = new OpenAICompatAdapter({
        baseUrl: 'https://example.com/v1/chat/completions',
        apiKeys: ['test-key'],
      });
      const result = await adapter.callStream(
        { messages: [{ role: 'user', content: '안녕?' }], stream: true },
        'test-model',
        'test-key'
      );

      expect(result.ok).toBe(true);
      expect(result.stream).toBeDefined();
      const text = await new Response(result.stream).text();
      expect(text).toContain('"content":"안녕"');
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('callStream은 : ping 뒤에 오는 403 Workspace access denied를 403으로 분류한다', async () => {
    const encoder = new TextEncoder();
    const sse = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(': ping\n\n'));
        controller.enqueue(
          encoder.encode(
            'data: {"error":{"message":"{\\"status\\":403,\\"message\\":\\"Workspace access denied\\"}","type":"server_error"}}\n\n'
          )
        );
        controller.enqueue(encoder.encode('data: [DONE]\n\n'));
        controller.close();
      },
    });
    const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation(
      (async () =>
        new Response(sse, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        })) as unknown as typeof fetch
    );

    try {
      const adapter = new OpenAICompatAdapter({
        baseUrl: 'https://example.com/v1/chat/completions',
        apiKeys: ['test-key'],
      });
      const result = await adapter.callStream(
        { messages: [{ role: 'user', content: '안녕?' }], stream: true },
        'test-model',
        'test-key'
      );

      expect(result.ok).toBe(false);
      expect(result.status).toBe(403);
      expect(result.errorBody).toContain('Workspace access denied');
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('callStream은 provider.no-route(Model unavailable)를 502 모델 비가용으로 분류한다', async () => {
    const encoder = new TextEncoder();
    const sse = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(': ping\n\n'));
        controller.enqueue(
          encoder.encode(
            'data: {"error":{"message":"provider.no-route (Model unavailable: openrouter/hy4-flash-free)","type":"server_error"}}\n\n'
          )
        );
        controller.enqueue(encoder.encode('data: [DONE]\n\n'));
        controller.close();
      },
    });
    const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation(
      (async () =>
        new Response(sse, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        })) as unknown as typeof fetch
    );

    try {
      const adapter = new OpenAICompatAdapter({
        baseUrl: 'https://example.com/v1/chat/completions',
        apiKeys: ['test-key'],
      });
      const result = await adapter.callStream(
        { messages: [{ role: 'user', content: '안녕?' }], stream: true },
        'test-model',
        'test-key'
      );

      expect(result.ok).toBe(false);
      expect(result.status).toBe(502);
      expect(result.errorBody).toContain('no-route');
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('response_format(json_object/json_schema)을 upstream 본문에 그대로 전달한다', async () => {
    const bodies: Array<Record<string, unknown>> = [];
    const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (
      _input: unknown,
      init?: RequestInit
    ) => {
      bodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
      return jsonResponse({
        choices: [
          {
            index: 0,
            message: { role: 'assistant', content: '{"ok":true}' },
            finish_reason: 'stop',
          },
        ],
        usage: {},
      });
    }) as unknown as typeof fetch);

    try {
      const adapter = new OpenAICompatAdapter({
        baseUrl: 'https://example.com/v1/chat/completions',
        apiKeys: ['test-key'],
      });
      const schema = {
        type: 'object',
        properties: { ok: { type: 'boolean' } },
        required: ['ok'],
      };
      const r1 = await adapter.call(
        {
          messages: [{ role: 'user', content: 'JSON으로 답해줘' }],
          response_format: { type: 'json_object' },
        },
        'test-model',
        'test-key'
      );
      expect(r1.ok).toBe(true);
      expect(bodies[0]?.response_format).toEqual({ type: 'json_object' });

      const r2 = await adapter.call(
        {
          messages: [{ role: 'user', content: '스키마대로 답해줘' }],
          response_format: {
            type: 'json_schema',
            json_schema: { name: 'decision', schema, strict: true },
          },
        },
        'test-model',
        'test-key'
      );
      expect(r2.ok).toBe(true);
      expect(bodies[1]?.response_format).toEqual({
        type: 'json_schema',
        json_schema: { name: 'decision', schema, strict: true },
      });

      // 명시하지 않으면 본문에 넣지 않는다 (미지원 모델 400 방지).
      const r3 = await adapter.call(
        { messages: [{ role: 'user', content: '안녕?' }] },
        'test-model',
        'test-key'
      );
      expect(r3.ok).toBe(true);
      expect(bodies[2]?.response_format).toBeUndefined();
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('출력 제한 필드 조합 거부 시 max_tokens 단일 필드로 재시도한다', async () => {
    const bodies: Array<Record<string, unknown>> = [];
    let callCount = 0;
    const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (
      _input: unknown,
      init?: RequestInit
    ) => {
      bodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
      callCount += 1;
      if (callCount === 1) {
        return new Response(
          JSON.stringify({
            error: {
              message: 'max_completion_tokens and max_tokens disagree. Send only one output limit.',
            },
          }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return jsonResponse({
        choices: [
          { index: 0, message: { role: 'assistant', content: '안녕!' }, finish_reason: 'stop' },
        ],
        usage: {},
      });
    }) as unknown as typeof fetch);

    try {
      const adapter = new OpenAICompatAdapter({
        baseUrl: 'https://example.com/v1/chat/completions',
        apiKeys: ['test-key'],
      });
      const result = await adapter.call(
        { messages: [{ role: 'user', content: '안녕?' }], max_tokens: 2048 },
        'test-model',
        'test-key'
      );

      expect(result.ok).toBe(true);
      expect(bodies).toHaveLength(2);
      // 1차: 종전 조합(센티널 + 실제 요청값), 2차: max_tokens 단일 필드.
      expect(bodies[0]?.max_tokens).toBe(32768);
      expect(bodies[0]?.max_completion_tokens).toBe(2048);
      expect(bodies[1]?.max_tokens).toBe(2048);
      expect('max_completion_tokens' in (bodies[1] ?? {})).toBe(false);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('max_tokens도 거부하면 max_completion_tokens 단일 필드로 재시도한다', async () => {
    const bodies: Array<Record<string, unknown>> = [];
    let callCount = 0;
    const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (
      _input: unknown,
      init?: RequestInit
    ) => {
      bodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
      callCount += 1;
      if (callCount === 1) {
        return new Response(
          JSON.stringify({
            error: {
              message: 'max_completion_tokens and max_tokens disagree. Send only one output limit.',
            },
          }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (callCount === 2) {
        return new Response(
          JSON.stringify({
            error: { message: 'max_tokens is not supported. Use max_completion_tokens instead.' },
          }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return jsonResponse({
        choices: [
          { index: 0, message: { role: 'assistant', content: '안녕!' }, finish_reason: 'stop' },
        ],
        usage: {},
      });
    }) as unknown as typeof fetch);

    try {
      const adapter = new OpenAICompatAdapter({
        baseUrl: 'https://example.com/v1/chat/completions',
        apiKeys: ['test-key'],
      });
      const result = await adapter.call(
        { messages: [{ role: 'user', content: '안녕?' }], max_tokens: 2048 },
        'test-model',
        'test-key'
      );

      expect(result.ok).toBe(true);
      expect(bodies).toHaveLength(3);
      expect(bodies[2]?.max_completion_tokens).toBe(2048);
      expect('max_tokens' in (bodies[2] ?? {})).toBe(false);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('출력 제한과 무관한 에러에서는 재시도하지 않는다', async () => {
    let callCount = 0;
    const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async () => {
      callCount += 1;
      return new Response(JSON.stringify({ error: { message: 'invalid api key' } }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as unknown as typeof fetch);

    try {
      const adapter = new OpenAICompatAdapter({
        baseUrl: 'https://example.com/v1/chat/completions',
        apiKeys: ['test-key'],
      });
      const result = await adapter.call(
        { messages: [{ role: 'user', content: '안녕?' }], max_tokens: 2048 },
        'test-model',
        'test-key'
      );

      expect(result.ok).toBe(false);
      expect(result.status).toBe(401);
      expect(callCount).toBe(1);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('callStream도 출력 제한 필드 거부 시 단일 필드로 재시도한다', async () => {
    const encoder = new TextEncoder();
    const bodies: Array<Record<string, unknown>> = [];
    let callCount = 0;
    const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (
      _input: unknown,
      init?: RequestInit
    ) => {
      bodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
      callCount += 1;
      if (callCount === 1) {
        return new Response(
          JSON.stringify({
            error: {
              message: 'max_completion_tokens and max_tokens disagree. Send only one output limit.',
            },
          }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        );
      }
      const sse = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(
            encoder.encode(
              'data: {"id":"1","choices":[{"index":0,"delta":{"role":"assistant","content":"안녕"}}]}\n\n'
            )
          );
          controller.enqueue(encoder.encode('data: [DONE]\n\n'));
          controller.close();
        },
      });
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
        { messages: [{ role: 'user', content: '안녕?' }], stream: true },
        'test-model',
        'test-key'
      );

      expect(result.ok).toBe(true);
      expect(bodies).toHaveLength(2);
      expect(bodies[1]?.stream).toBe(true);
      expect('max_completion_tokens' in (bodies[1] ?? {})).toBe(false);
      const text = await new Response(result.stream).text();
      expect(text).toContain('"content":"안녕"');
      expect(bodies[1]?.stream_options).toEqual({ include_usage: true });
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('normalizeOpenAiCompatUsage는 OpenAI·DeepSeek·Anthropic 캐시 토큰 필드를 정규화한다', () => {
    const openai = normalizeOpenAiCompatUsage({
      prompt_tokens: 100,
      completion_tokens: 20,
      total_tokens: 120,
      prompt_tokens_details: { cached_tokens: 64 },
    });
    expect(openai.cached_tokens).toBe(64);
    expect(openai.cache_read_input_tokens).toBe(64);
    expect(openai.prompt_tokens_details).toEqual({ cached_tokens: 64 });

    const deepseek = normalizeOpenAiCompatUsage({
      prompt_tokens: 100,
      completion_tokens: 10,
      total_tokens: 110,
      prompt_cache_hit_tokens: 80,
      prompt_cache_miss_tokens: 20,
    });
    expect(deepseek.cached_tokens).toBe(80);
    expect(deepseek.prompt_cache_hit_tokens).toBe(80);
    expect(deepseek.prompt_cache_miss_tokens).toBe(20);
    expect(deepseek.cache_read_input_tokens).toBe(80);

    const anthropicStyle = normalizeOpenAiCompatUsage({
      prompt_tokens: 100,
      completion_tokens: 5,
      total_tokens: 105,
      cache_read_input_tokens: 60,
      cache_creation_input_tokens: 10,
    });
    expect(anthropicStyle.cached_tokens).toBe(60);
    expect(anthropicStyle.cache_creation_tokens).toBe(10);
    expect(anthropicStyle.cache_creation_input_tokens).toBe(10);

    const noCache = normalizeOpenAiCompatUsage({
      prompt_tokens: 5,
      completion_tokens: 2,
      total_tokens: 7,
      prompt_cache_hit_tokens: 0,
      prompt_cache_miss_tokens: 0,
    });
    expect(noCache.cached_tokens).toBeUndefined();
    expect(noCache.cache_read_input_tokens).toBeUndefined();
    expect(noCache.cache_creation_tokens).toBeUndefined();
    expect(noCache.cache_creation_input_tokens).toBeUndefined();
    expect(noCache.prompt_cache_hit_tokens).toBeUndefined();
    expect(noCache.prompt_cache_miss_tokens).toBe(0);
  });

  it('call은 DeepSeek 캐시 usage를 응답에 보존한다', async () => {
    const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async () =>
      jsonResponse({
        choices: [
          { index: 0, message: { role: 'assistant', content: '답변' }, finish_reason: 'stop' },
        ],
        usage: {
          prompt_tokens: 120,
          completion_tokens: 30,
          total_tokens: 150,
          prompt_cache_hit_tokens: 96,
          prompt_cache_miss_tokens: 24,
        },
      })) as unknown as typeof fetch);

    try {
      const adapter = new OpenAICompatAdapter({
        baseUrl: 'https://example.com/v1/chat/completions',
        apiKeys: ['test-key'],
      });
      const result = await adapter.call(
        { messages: [{ role: 'user', content: '안녕' }] },
        'deepseek-4.1',
        'test-key'
      );

      expect(result.ok).toBe(true);
      const usage = result.response?.usage;
      expect(usage?.prompt_tokens).toBe(120);
      expect(usage?.cached_tokens).toBe(96);
      expect(usage?.prompt_cache_hit_tokens).toBe(96);
      expect(usage?.prompt_cache_miss_tokens).toBe(24);
      expect(usage?.cache_read_input_tokens).toBe(96);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('callStream은 stream_options.include_usage를 보내 최종 usage 청크를 요청한다', async () => {
    let sentBody: Record<string, unknown> = {};
    const encoder = new TextEncoder();
    const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (
      _input: unknown,
      init?: RequestInit
    ) => {
      sentBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      const sse = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(
            encoder.encode(
              'data: {"id":"1","choices":[{"index":0,"delta":{"role":"assistant","content":"안녕"}}]}\n\n'
            )
          );
          controller.enqueue(
            encoder.encode(
              'data: {"id":"1","choices":[],"usage":{"prompt_tokens":12,"completion_tokens":3,"total_tokens":15,"prompt_cache_hit_tokens":8}}\n\n'
            )
          );
          controller.enqueue(encoder.encode('data: [DONE]\n\n'));
          controller.close();
        },
      });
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
        { messages: [{ role: 'user', content: '안녕?' }], stream: true },
        'deepseek-4.1',
        'test-key'
      );

      expect(result.ok).toBe(true);
      expect(sentBody.stream).toBe(true);
      expect(sentBody.stream_options).toEqual({ include_usage: true });
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('callStream은 업스트림이 stream_options를 거부하면 옵션 없이 1회 재시도한다', async () => {
    const bodies: Array<Record<string, unknown>> = [];
    const encoder = new TextEncoder();
    let callCount = 0;
    const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (
      _input: unknown,
      init?: RequestInit
    ) => {
      bodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
      callCount += 1;
      if (callCount === 1) {
        return new Response(
          JSON.stringify({
            error: { message: 'Unknown parameter: stream_options.include_usage' },
          }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        );
      }
      const sse = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(
            encoder.encode(
              'data: {"id":"2","choices":[{"index":0,"delta":{"role":"assistant","content":"재시도"}}]}\n\n'
            )
          );
          controller.enqueue(encoder.encode('data: [DONE]\n\n'));
          controller.close();
        },
      });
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
        { messages: [{ role: 'user', content: '안녕?' }], stream: true },
        'test-model',
        'test-key'
      );

      expect(result.ok).toBe(true);
      expect(bodies).toHaveLength(2);
      expect(bodies[0]?.stream_options).toEqual({ include_usage: true });
      expect(bodies[1]?.stream_options).toBeUndefined();
      const text = await new Response(result.stream).text();
      expect(text).toContain('"content":"재시도"');
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('call은 reasoning 파라미터가 거부되면 추론 필드를 제거하고 재시도한다', async () => {
    const bodies: Array<Record<string, unknown>> = [];
    let callCount = 0;
    const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (
      _input: unknown,
      init?: RequestInit
    ) => {
      bodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
      callCount += 1;
      if (callCount === 1) {
        return new Response(
          JSON.stringify({
            error: { message: 'Validation: Unsupported parameter(s): `reasoning`' },
          }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return jsonResponse({
        choices: [
          { index: 0, message: { role: 'assistant', content: '안녕!' }, finish_reason: 'stop' },
        ],
        usage: {},
      });
    }) as unknown as typeof fetch);

    try {
      const adapter = new OpenAICompatAdapter({
        baseUrl: 'https://api.sandbase.ai/v1/chat/completions',
        apiKeys: ['test-key'],
      });
      const result = await adapter.call(
        {
          messages: [{ role: 'user', content: '안녕?' }],
          reasoning_effort: 'high',
        },
        'deepseek/deepseek-v4.1-flash-1214:free',
        'test-key'
      );

      expect(result.ok).toBe(true);
      expect(bodies).toHaveLength(2);
      expect(bodies[0]?.reasoning).toEqual({ effort: 'high' });
      expect(bodies[0]?.reasoning_effort).toBe('high');
      expect(bodies[1]?.reasoning).toBeUndefined();
      expect(bodies[1]?.reasoning_effort).toBeUndefined();
      // reasoning 제거 재시도도 출력 제한 필드는 첫 모드부터 다시 보낸다.
      expect(bodies[1]?.max_completion_tokens).toBe(32768);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('callStream도 reasoning 파라미터 거부 시 추론 필드를 제거하고 재시도한다', async () => {
    const bodies: Array<Record<string, unknown>> = [];
    let callCount = 0;
    const encoder = new TextEncoder();
    const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (
      _input: unknown,
      init?: RequestInit
    ) => {
      bodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
      callCount += 1;
      if (callCount === 1) {
        return new Response(
          JSON.stringify({
            error: { message: 'Validation: Unsupported parameter(s): `reasoning`' },
          }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        );
      }
      const sse = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(
            encoder.encode(
              'data: {"id":"1","choices":[{"index":0,"delta":{"role":"assistant","content":"재시도"}}]}\n\n'
            )
          );
          controller.enqueue(encoder.encode('data: [DONE]\n\n'));
          controller.close();
        },
      });
      return new Response(sse, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    }) as unknown as typeof fetch);

    try {
      const adapter = new OpenAICompatAdapter({
        baseUrl: 'https://api.sandbase.ai/v1/chat/completions',
        apiKeys: ['test-key'],
      });
      const result = await adapter.callStream(
        { messages: [{ role: 'user', content: '안녕?' }], stream: true, reasoning_effort: 'high' },
        'deepseek/deepseek-v4.1-flash-1214:free',
        'test-key'
      );

      expect(result.ok).toBe(true);
      expect(bodies).toHaveLength(2);
      expect(bodies[0]?.reasoning).toEqual({ effort: 'high' });
      expect(bodies[1]?.reasoning).toBeUndefined();
      expect(bodies[1]?.reasoning_effort).toBeUndefined();
      const text = await new Response(result.stream).text();
      expect(text).toContain('"content":"재시도"');
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('reasoning_effort가 없는 요청은 reasoning 거부 재시도를 하지 않는다', async () => {
    let callCount = 0;
    const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async () => {
      callCount += 1;
      return new Response(
        JSON.stringify({
          error: { message: 'Validation: Unsupported parameter(s): `reasoning`' },
        }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }) as unknown as typeof fetch);

    try {
      const adapter = new OpenAICompatAdapter({
        baseUrl: 'https://api.sandbase.ai/v1/chat/completions',
        apiKeys: ['test-key'],
      });
      const result = await adapter.call(
        { messages: [{ role: 'user', content: '안녕?' }] },
        'deepseek/deepseek-v4.1-flash-1214:free',
        'test-key'
      );

      expect(result.ok).toBe(false);
      expect(result.status).toBe(400);
      expect(callCount).toBe(1);
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
