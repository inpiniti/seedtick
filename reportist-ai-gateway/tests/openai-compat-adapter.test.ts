// openai-compat-adapter.test.ts - 추론 토큰 오염 방지 테스트
import { describe, expect, it, spyOn } from 'bun:test';
import { OpenAICompatAdapter } from '../src/domain/proxy/adapters/OpenAICompatAdapter.ts';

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

  it('Cline이 500으로 감싼 중첩 429 에러를 읽을 수 있는 메시지와 429 상태로 복원한다', async () => {
    // 회귀 테스트: Cline은 OpenRouter 무료 모델의 429를 이스케이프된 JSON 문자열로 감싸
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
        baseUrl: 'https://api.cline.bot/api/v1/chat/completions',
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
            'data: {"error":{"message":"provider.no-route (Model unavailable: opencode/hy4-flash-free)","type":"server_error"}}\n\n'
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
});
