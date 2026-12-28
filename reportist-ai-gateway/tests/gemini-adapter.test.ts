// gemini-adapter.test.ts - GeminiAdapter 스트리밍 변환 및 에러 처리 테스트
import { afterEach, describe, expect, it, spyOn } from 'bun:test';
import { ProxyService } from '../src/domain/proxy/ProxyService.ts';
import { GeminiAdapter } from '../src/domain/proxy/adapters/GeminiAdapter.ts';

describe('GeminiAdapter.callStream', () => {
  let fetchSpy: ReturnType<typeof spyOn> | null = null;

  afterEach(() => {
    fetchSpy?.mockRestore();
    fetchSpy = null;
  });

  it('Gemini SSE 청크를 OpenAI 호환 SSE 스트림으로 변환한다', async () => {
    const encoder = new TextEncoder();
    const geminiSse = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            'data: {"candidates":[{"content":{"role":"model","parts":[{"text":"안녕"}]},"index":0}]}\n\n'
          )
        );
        controller.enqueue(
          encoder.encode(
            'data: {"candidates":[{"content":{"role":"model","parts":[{"text":"하세요"}]},"finishReason":"STOP","index":0}]}\n\n'
          )
        );
        controller.close();
      },
    });

    let requestedUrl = '';
    let requestedHeaders: Record<string, string> = {};
    fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (
      input: unknown,
      init?: RequestInit
    ) => {
      requestedUrl = String(input);
      requestedHeaders = (init?.headers as Record<string, string>) ?? {};
      return new Response(geminiSse, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    }) as unknown as typeof fetch);

    const adapter = new GeminiAdapter({
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta/models/',
      apiKeys: ['gm-key'],
      queryAuth: true,
    });

    const result = await adapter.callStream(
      { messages: [{ role: 'user', content: '인사해줘' }], stream: true },
      'gemini-3.5-flash-lite',
      'gm-key'
    );

    expect(requestedUrl).toContain('gemini-3.5-flash-lite:streamGenerateContent?alt=sse');
    expect(requestedUrl).not.toContain('key=gm-key');
    expect(requestedHeaders['x-goog-api-key']).toBe('gm-key');
    expect(result.ok).toBe(true);
    expect(result.stream).toBeDefined();
    const sseText = await new Response(result.stream).text();
    expect(sseText).toContain('"object":"chat.completion.chunk"');
    expect(sseText).toContain('"role":"assistant"');
    expect(sseText).toContain('"content":"안녕"');
    expect(sseText).toContain('"content":"하세요"');
    expect(sseText).toContain('"finish_reason":"stop"');
    expect(sseText).toContain('data: [DONE]');
  });

  it('chatPassThrough gemini 경로는 네이티브 generateContent로 호출하고 확장 필드를 보내지 않는다', async () => {
    // 회귀 테스트: 관리 UI 키 테스트가 OpenAI 호환 엔드포인트로 reasoning/data_collection/zdr을
    // 보내 Google이 400(Unknown name)을 반환하던 문제를 막는다.
    let requestedUrl = '';
    let requestedHeaders: Record<string, string> = {};
    let capturedBody: Record<string, unknown> = {};
    fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (
      input: unknown,
      init?: RequestInit
    ) => {
      requestedUrl = String(input);
      requestedHeaders = (init?.headers as Record<string, string>) ?? {};
      capturedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: { role: 'model', parts: [{ text: '안녕하세요' }] },
              finishReason: 'STOP',
              index: 0,
            },
          ],
          usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 2, totalTokenCount: 5 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as unknown as typeof fetch);

    const service = new ProxyService();
    const result = await service.chatPassThrough(
      {
        model: 'gemini-3.5-flash-lite',
        messages: [{ role: 'user', content: '안녕' }],
        reasoning_effort: 'low',
        zdr: false,
        data_collection: 'allow',
      },
      { provider: 'gemini', apiKey: 'gm-passthrough-key', model: 'gemini-3.5-flash-lite' }
    );

    expect(requestedUrl).toContain(
      'generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent'
    );
    expect(requestedUrl).not.toContain('/openai/chat/completions');
    expect(requestedHeaders['x-goog-api-key']).toBe('gm-passthrough-key');
    const bodyText = JSON.stringify(capturedBody);
    expect(bodyText).not.toContain('"reasoning"');
    expect(bodyText).not.toContain('reasoning_effort');
    expect(bodyText).not.toContain('data_collection');
    expect(bodyText).not.toContain('"zdr"');
    expect('error' in result).toBe(false);
    if (!('error' in result)) {
      expect(result.choices[0]?.message.content).toBe('안녕하세요');
    }
  });

  it('chatPassThrough electronhub 경로는 ElectronHub 엔드포인트로 호출하고 OpenAI 기본값으로 빠지지 않는다', async () => {
    // 회귀 테스트: electronhub 케이스가 없어 default(OpenAI) 엔드포인트로 가던 문제를 막는다.
    // 관리 UI는 ElectronHub에 zdr/data_collection을 실지 않으므로 본문에도 없어야 한다.
    let requestedUrl = '';
    let capturedBody: Record<string, unknown> = {};
    fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (
      input: unknown,
      init?: RequestInit
    ) => {
      requestedUrl = String(input);
      capturedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      return new Response(
        JSON.stringify({
          id: 'chatcmpl-electronhub-test',
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content: '안녕하세요' },
              finish_reason: 'stop',
            },
          ],
          usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as unknown as typeof fetch);

    const service = new ProxyService();
    const result = await service.chatPassThrough(
      {
        model: 'deepseek-v4.1-flash:free',
        messages: [{ role: 'user', content: '안녕' }],
      },
      {
        provider: 'electronhub',
        apiKey: 'ek_electronhub-passthrough-key',
        model: 'deepseek-v4.1-flash:free',
      }
    );

    expect(requestedUrl).toBe('https://api.electronhub.ai/v1/chat/completions');
    expect(capturedBody.model).toBe('deepseek-v4.1-flash:free');
    const bodyText = JSON.stringify(capturedBody);
    expect(bodyText).not.toContain('data_collection');
    expect(bodyText).not.toContain('"zdr"');
    expect(bodyText).not.toContain('reasoning_effort');
    expect('error' in result).toBe(false);
    if (!('error' in result)) {
      expect(result.choices[0]?.message.content).toBe('안녕하세요');
    }
  });

  it('HTTP 429 응답은 스트림을 시작하지 않고 실패를 반환한다', async () => {
    fetchSpy = spyOn(globalThis, 'fetch').mockImplementation(
      (async () =>
        new Response(JSON.stringify({ error: { message: 'quota exceeded' } }), {
          status: 429,
        })) as unknown as typeof fetch
    );

    const adapter = new GeminiAdapter({
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta/models/',
      apiKeys: ['gm-key'],
      queryAuth: true,
    });

    const result = await adapter.callStream(
      { messages: [{ role: 'user', content: 'hi' }], stream: true },
      'gemini-3.5-flash-lite',
      'gm-key'
    );

    expect(result.ok).toBe(false);
    expect(result.status).toBe(429);
  });

  it('tools/tool_choice와 이전 tool_call·tool 결과를 Gemini 형식으로 변환하고 functionCall을 tool_calls로 되돌린다', async () => {
    let capturedBody: Record<string, unknown> = {};
    fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (
      _input: unknown,
      init?: RequestInit
    ) => {
      capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                role: 'model',
                parts: [{ functionCall: { name: 'read_file', args: { path: 'b.ts' } } }],
              },
              finishReason: 'STOP',
              index: 0,
            },
          ],
          usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 4, totalTokenCount: 16 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as unknown as typeof fetch);

    const adapter = new GeminiAdapter({
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta/models/',
      apiKeys: ['gm-key'],
      queryAuth: true,
    });

    const result = await adapter.call(
      {
        messages: [
          { role: 'user', content: 'a.ts를 읽어줘' },
          {
            role: 'assistant',
            content: '',
            tool_calls: [
              {
                id: 'call_1',
                type: 'function',
                function: { name: 'read_file', arguments: '{"path":"a.ts"}' },
              },
            ],
          },
          { role: 'tool', tool_call_id: 'call_1', content: '{"lines":3}' },
          { role: 'user', content: 'b.ts도 읽어줘' },
        ],
        tools: [
          {
            type: 'function',
            function: {
              name: 'read_file',
              description: '파일 읽기',
              parameters: {
                type: 'object',
                properties: { path: { type: 'string' } },
              },
            },
          },
        ],
        tool_choice: 'auto',
      },
      'gemini-3.5-flash-lite',
      'gm-key'
    );

    const tools = capturedBody.tools as Array<{
      functionDeclarations: Array<{ name: string }>;
    }>;
    expect(tools[0]?.functionDeclarations[0]?.name).toBe('read_file');
    expect(capturedBody.toolConfig).toEqual({ functionCallingConfig: { mode: 'AUTO' } });

    const contents = capturedBody.contents as Array<{
      role: string;
      parts: Array<Record<string, unknown>>;
    }>;
    const flatParts = contents.flatMap((c) => c.parts);
    expect(
      flatParts.some(
        (p) =>
          JSON.stringify(p) ===
          JSON.stringify({ functionCall: { name: 'read_file', args: { path: 'a.ts' } } })
      )
    ).toBe(true);
    expect(
      flatParts.some(
        (p) =>
          JSON.stringify(p) ===
          JSON.stringify({
            functionResponse: { name: 'read_file', response: { lines: 3 } },
          })
      )
    ).toBe(true);

    expect(result.ok).toBe(true);
    const choice = result.response?.choices[0];
    expect(choice?.finish_reason).toBe('tool_calls');
    expect(choice?.message.tool_calls?.[0]?.function).toEqual({
      name: 'read_file',
      arguments: '{"path":"b.ts"}',
    });
  });

  it('스트리밍 functionCall 청크를 delta.tool_calls로 변환한다', async () => {
    const encoder = new TextEncoder();
    const geminiSse = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            'data: {"candidates":[{"content":{"role":"model","parts":[{"functionCall":{"name":"read_file","args":{"path":"a.ts"}}}]},"finishReason":"STOP","index":0}]}\n\n'
          )
        );
        controller.close();
      },
    });
    fetchSpy = spyOn(globalThis, 'fetch').mockImplementation(
      (async () =>
        new Response(geminiSse, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        })) as unknown as typeof fetch
    );

    const adapter = new GeminiAdapter({
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta/models/',
      apiKeys: ['gm-key'],
      queryAuth: true,
    });
    const result = await adapter.callStream(
      { messages: [{ role: 'user', content: '읽어줘' }], stream: true },
      'gemini-3.5-flash-lite',
      'gm-key'
    );

    expect(result.ok).toBe(true);
    const sseText = await new Response(result.stream).text();
    expect(sseText).toContain('"tool_calls"');
    expect(sseText).toContain('"name":"read_file"');
    expect(sseText).toContain('"finish_reason":"tool_calls"');
  });
});

describe('GeminiAdapter audio input', () => {
  let fetchSpy: ReturnType<typeof spyOn> | null = null;

  afterEach(() => {
    fetchSpy?.mockRestore();
    fetchSpy = null;
  });

  it('input_audio 파트를 inlineData로 변환해 보낸다', async () => {
    let capturedBody: Record<string, unknown> = {};
    fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (
      _input: unknown,
      init?: RequestInit
    ) => {
      capturedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: { role: 'model', parts: [{ text: '전사 결과예요' }] },
              finishReason: 'STOP',
            },
          ],
          usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 2, totalTokenCount: 3 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as unknown as typeof fetch);

    const adapter = new GeminiAdapter({
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta/models/',
      apiKeys: ['gm-key'],
      queryAuth: true,
    });

    const result = await adapter.call(
      {
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: '이 오디오 전사해줘' },
              { type: 'input_audio', input_audio: { data: 'QUJD', format: 'mp3' } },
            ] as never,
          },
        ],
      },
      'gemini-3.5-flash-lite',
      'gm-key'
    );

    expect(result.ok).toBe(true);
    expect(result.response?.choices[0]?.message.content).toBe('전사 결과예요');
    const contents = capturedBody.contents as Array<{ parts: Array<Record<string, unknown>> }>;
    expect(contents[0]?.parts).toContainEqual({
      inlineData: { mimeType: 'audio/mpeg', data: 'QUJD' },
    });
  });
});
