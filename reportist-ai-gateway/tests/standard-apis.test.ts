// tests/standard-apis.test.ts - Anthropic/OpenAI 표준 라우트 변환 및 음성 껍데기 테스트

import { describe, expect, it, spyOn } from 'bun:test';
import { app } from '../src/app.ts';
import { env } from '../src/config/env.ts';
import { ModelService, modelService } from '../src/domain/models/ModelService.ts';
import { ProxyService, proxyService } from '../src/domain/proxy/ProxyService.ts';
import { segmentsToSubtitles } from '../src/routes/audio.ts';
import { sizeToAspectRatio, toOpenAiImageResponse } from '../src/routes/images.ts';
import {
  anthropicRequestToChat,
  chatResponseToAnthropic,
  estimateAnthropicInputTokens,
  openAiStreamToAnthropic,
} from '../src/routes/messages.ts';
import { authHeader } from './test-auth.ts';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('Anthropic request translation', () => {
  it('maps system, tools, tool_use, tool_result, and base64 images', () => {
    const req = anthropicRequestToChat({
      model: 'some-model',
      system: '너는 도움이 되는 조수야',
      max_tokens: 2048,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: '날씨 알려줘' },
            {
              type: 'image',
              source: { type: 'base64', media_type: 'image/png', data: 'AAAA' },
            },
          ],
        },
        {
          role: 'assistant',
          content: [
            {
              type: 'tool_use',
              id: 'toolu_1',
              name: 'get_weather',
              input: { city: '서울' },
            },
          ],
        },
        {
          role: 'user',
          content: [
            {
              type: 'tool_result',
              tool_use_id: 'toolu_1',
              content: '맑음',
            },
          ],
        },
      ],
      tools: [
        {
          name: 'get_weather',
          description: '날씨 조회',
          input_schema: {
            type: 'object',
            properties: { city: { type: 'string' } },
            required: ['city'],
          },
        },
      ],
      tool_choice: { type: 'tool', name: 'get_weather' },
    });

    expect(req.model).toBe('some-model');
    expect(req.max_tokens).toBe(2048);
    expect(req.messages[0]).toEqual({ role: 'system', content: '너는 도움이 되는 조수야' });

    const userMsg = req.messages[1];
    const parts = userMsg.content as Array<Record<string, unknown>>;
    expect(parts[0]).toEqual({ type: 'text', text: '날씨 알려줘' });
    expect(parts[1]).toEqual({
      type: 'image_url',
      image_url: { url: 'data:image/png;base64,AAAA' },
    });

    const assistantMsg = req.messages[2];
    expect(assistantMsg.tool_calls?.[0]?.function.name).toBe('get_weather');
    expect(assistantMsg.tool_calls?.[0]?.function.arguments).toBe('{"city":"서울"}');

    expect(req.messages[3]).toEqual({ role: 'tool', tool_call_id: 'toolu_1', content: '맑음' });

    expect(req.tools?.[0]).toEqual({
      type: 'function',
      function: {
        name: 'get_weather',
        description: '날씨 조회',
        parameters: {
          type: 'object',
          properties: { city: { type: 'string' } },
          required: ['city'],
        },
      },
    });
    expect(req.tool_choice).toEqual({ type: 'function', function: { name: 'get_weather' } });
  });

  it('defaults max_tokens to 1024 when omitted', () => {
    const req = anthropicRequestToChat({
      messages: [{ role: 'user', content: 'hi' }],
    });
    expect(req.max_tokens).toBe(1024);
  });

  it('forwards top_p, stop_sequences and maps thinking to reasoning_effort', () => {
    const req = anthropicRequestToChat({
      model: 'deepseek-4.1',
      messages: [{ role: 'user', content: 'hi' }],
      top_p: 0.85,
      stop_sequences: ['END', 'STOP'],
      thinking: { type: 'enabled', budget_tokens: 4096 },
    });
    expect(req.top_p).toBe(0.85);
    expect(req.stop).toEqual(['END', 'STOP']);
    expect(req.reasoning_effort).toBe('medium');

    const disabled = anthropicRequestToChat({
      messages: [{ role: 'user', content: 'hi' }],
      thinking: { type: 'disabled' },
    });
    expect(disabled.reasoning_effort).toBe('none');

    const adaptive = anthropicRequestToChat({
      messages: [{ role: 'user', content: 'hi' }],
      thinking: { type: 'adaptive' },
      output_config: { effort: 'high' },
    });
    expect(adaptive.reasoning_effort).toBe('high');

    const lowBudget = anthropicRequestToChat({
      messages: [{ role: 'user', content: 'hi' }],
      thinking: { type: 'enabled', budget_tokens: 1024 },
    });
    expect(lowBudget.reasoning_effort).toBe('low');

    const highBudget = anthropicRequestToChat({
      messages: [{ role: 'user', content: 'hi' }],
      thinking: { type: 'enabled', budget_tokens: 16000 },
    });
    expect(highBudget.reasoning_effort).toBe('high');

    // top_p 범위는 0..1로 보정한다.
    expect(
      anthropicRequestToChat({
        messages: [{ role: 'user', content: 'hi' }],
        top_p: 2,
      }).top_p
    ).toBe(1);
  });
});

describe('Anthropic response translation', () => {
  it('maps text, tool_calls, stop_reason, and usage', () => {
    const res = chatResponseToAnthropic({
      id: 'chatcmpl-abc',
      object: 'chat.completion',
      model: 'some-model',
      choices: [
        {
          index: 0,
          message: {
            role: 'assistant',
            content: '확인했어요',
            tool_calls: [
              {
                id: 'call_1',
                type: 'function',
                function: { name: 'get_weather', arguments: '{"city":"서울"}' },
              },
            ],
          },
          finish_reason: 'tool_calls',
        },
      ],
      usage: { prompt_tokens: 11, completion_tokens: 7, total_tokens: 18 },
    });

    expect(res.id).toBe('msg_abc');
    expect(res.type).toBe('message');
    expect(res.stop_reason).toBe('tool_use');
    expect(res.usage).toEqual({ input_tokens: 11, output_tokens: 7 });
    expect(res.content).toEqual([
      { type: 'text', text: '확인했어요' },
      { type: 'tool_use', id: 'call_1', name: 'get_weather', input: { city: '서울' } },
    ]);
  });

  it('maps DeepSeek reasoning_content into a thinking block before the answer text', () => {
    const res = chatResponseToAnthropic({
      id: 'chatcmpl-reason',
      object: 'chat.completion',
      model: 'deepseek-4.1',
      choices: [
        {
          index: 0,
          message: {
            role: 'assistant',
            content: '최종 답변',
            reasoning_content: '먼저 문제를 정리한다.',
          },
          finish_reason: 'stop',
        },
      ],
      usage: { prompt_tokens: 5, completion_tokens: 9, total_tokens: 14 },
    });

    expect(res.content).toHaveLength(2);
    expect(res.content[0]).toMatchObject({
      type: 'thinking',
      thinking: '먼저 문제를 정리한다.',
    });
    expect(typeof res.content[0]?.signature).toBe('string');
    expect(res.content[1]).toEqual({ type: 'text', text: '최종 답변' });
  });

  it('maps cached prompt tokens into Anthropic cache usage and subtracts them from input_tokens', () => {
    const res = chatResponseToAnthropic({
      id: 'chatcmpl-cache',
      object: 'chat.completion',
      model: 'deepseek-4.1',
      choices: [
        {
          index: 0,
          message: { role: 'assistant', content: '캐시 답변' },
          finish_reason: 'stop',
        },
      ],
      usage: {
        prompt_tokens: 100,
        completion_tokens: 20,
        total_tokens: 120,
        prompt_cache_hit_tokens: 60,
        prompt_cache_miss_tokens: 40,
      },
    });

    expect(res.usage).toEqual({
      input_tokens: 40,
      output_tokens: 20,
      cache_read_input_tokens: 60,
      cache_creation_input_tokens: 0,
    });
  });

  it('maps cache creation tokens and OpenAI nested cached tokens into Anthropic usage', () => {
    const res = chatResponseToAnthropic({
      id: 'chatcmpl-cache-creation',
      object: 'chat.completion',
      model: 'deepseek-4.1',
      choices: [
        {
          index: 0,
          message: { role: 'assistant', content: '캐시 생성 답변' },
          finish_reason: 'stop',
        },
      ],
      usage: {
        prompt_tokens: 100,
        completion_tokens: 5,
        total_tokens: 105,
        prompt_tokens_details: { cached_tokens: 55 },
        cache_creation_input_tokens: 10,
      },
    });

    expect(res.usage).toEqual({
      input_tokens: 35,
      output_tokens: 5,
      cache_read_input_tokens: 55,
      cache_creation_input_tokens: 10,
    });
  });
});

describe('OpenAI SSE -> Anthropic SSE translation', () => {
  it('emits message_start, text delta, message_delta, and message_stop', async () => {
    const sse = [
      'data: {"id":"chatcmpl-1","model":"m1","choices":[{"delta":{"role":"assistant"},"finish_reason":null}]}',
      'data: {"id":"chatcmpl-1","model":"m1","choices":[{"delta":{"content":"안녕"},"finish_reason":null}]}',
      'data: {"id":"chatcmpl-1","model":"m1","choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":3,"completion_tokens":1}}',
      'data: [DONE]',
    ].join('\n\n');
    const source = new Response(sse).body as ReadableStream<Uint8Array>;

    const text = await new Response(openAiStreamToAnthropic(source, 'fallback')).text();

    expect(text).toContain('event: message_start');
    expect(text).toContain('"id":"msg_1"');
    expect(text).toContain('event: content_block_start');
    expect(text).toContain('"type":"text_delta","text":"안녕"');
    expect(text).toContain('event: message_delta');
    expect(text).toContain('"stop_reason":"end_turn"');
    expect(text).toContain('event: message_stop');
  });

  it('emits thinking blocks, signature delta, and reasoning_content deltas for DeepSeek streams', async () => {
    const sse = [
      'data: {"id":"chatcmpl-2","model":"deepseek-4.1","choices":[{"delta":{"role":"assistant","reasoning_content":"생각 중"},"finish_reason":null}]}',
      'data: {"id":"chatcmpl-2","model":"deepseek-4.1","choices":[{"delta":{"content":"완료"},"finish_reason":null}]}',
      'data: {"id":"chatcmpl-2","model":"deepseek-4.1","choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":12,"completion_tokens":6}}',
      'data: [DONE]',
    ].join('\n\n');
    const source = new Response(sse).body as ReadableStream<Uint8Array>;

    const text = await new Response(openAiStreamToAnthropic(source, 'deepseek-4.1')).text();

    expect(text).toContain('"type":"thinking","thinking":"","signature":""');
    expect(text).toContain('"type":"thinking_delta","thinking":"생각 중"');
    expect(text).toContain('"type":"signature_delta"');
    expect(text).toContain('"type":"text_delta","text":"완료"');
    expect(text).toContain('"input_tokens":12');
    expect(text).toContain('"output_tokens":6');
  });

  it('uses a separate final usage chunk and maps cache tokens into message_delta usage', async () => {
    const sse = [
      'data: {"id":"chatcmpl-3","model":"deepseek-4.1","choices":[{"delta":{"role":"assistant","content":"안녕"},"finish_reason":null}]}',
      'data: {"id":"chatcmpl-3","model":"deepseek-4.1","choices":[{"delta":{},"finish_reason":"stop"}]}',
      'data: {"id":"chatcmpl-3","model":"deepseek-4.1","choices":[],"usage":{"prompt_tokens":100,"completion_tokens":7,"total_tokens":107,"prompt_cache_hit_tokens":64}}',
      'data: [DONE]',
    ].join('\n\n');
    const source = new Response(sse).body as ReadableStream<Uint8Array>;

    const text = await new Response(openAiStreamToAnthropic(source, 'deepseek-4.1')).text();
    const events = text
      .split('\n\n')
      .map((chunk) => {
        const line = chunk.split('\n').find((candidate) => candidate.startsWith('data: '));
        return line ? (JSON.parse(line.slice(6)) as Record<string, unknown>) : null;
      })
      .filter((event): event is Record<string, unknown> => event !== null);
    const messageDelta = events.find((event) => event.type === 'message_delta');

    expect(text).toContain('"type":"text_delta","text":"안녕"');
    expect(messageDelta?.usage).toEqual({
      input_tokens: 36,
      cache_read_input_tokens: 64,
      cache_creation_input_tokens: 0,
      output_tokens: 7,
    });
    expect(events.some((event) => event.type === 'message_stop')).toBe(true);
  });
});

describe('OpenAI image generations translation', () => {
  it('maps size to aspect_ratio', () => {
    expect(sizeToAspectRatio('1024x1024')).toBe('1:1');
    expect(sizeToAspectRatio('1792x1024')).toBe('16:9');
    expect(sizeToAspectRatio('1024x1792')).toBe('9:16');
    expect(sizeToAspectRatio('auto')).toBe('auto');
    expect(sizeToAspectRatio(undefined)).toBeUndefined();
  });

  it('strips the data URL prefix for b64_json', () => {
    const res = toOpenAiImageResponse(
      {
        created: 123,
        data: [{ url: 'data:image/png;base64,QUJD', mediaType: 'image/png' }],
      },
      'b64_json'
    );
    expect(res).toEqual({ created: 123, data: [{ b64_json: 'QUJD' }] });
  });
});

describe('POST /v1/messages route', () => {
  it('accepts x-api-key auth and returns an Anthropic-shaped response via BYOK passthrough', async () => {
    env.gatewaySecret = 'test-gateway-secret';
    const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async () =>
      jsonResponse({
        id: 'msg_upstream',
        content: [{ type: 'text', text: '안녕하세요' }],
        stop_reason: 'end_turn',
        usage: { input_tokens: 5, output_tokens: 3 },
      })) as unknown as typeof fetch);

    try {
      const response = await app.handle(
        new Request('http://localhost/v1/messages', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-api-key': 'test-gateway-secret',
            'anthropic-version': '2023-06-01',
            'x-user-api-key': 'user-anthropic-key',
            'x-user-provider': 'anthropic',
          },
          body: JSON.stringify({
            model: 'claude-test',
            max_tokens: 100,
            messages: [{ role: 'user', content: '안녕' }],
          }),
        })
      );

      expect(response.status).toBe(200);
      const json = (await response.json()) as {
        type: string;
        content: Array<{ type: string; text?: string }>;
        usage: { input_tokens: number; output_tokens: number };
      };
      expect(json.type).toBe('message');
      expect(json.content[0]?.text).toBe('안녕하세요');
      expect(json.usage).toEqual({ input_tokens: 5, output_tokens: 3 });
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('preserves Anthropic cache usage fields through the BYOK passthrough translation', async () => {
    env.gatewaySecret = 'test-gateway-secret';
    const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async () =>
      jsonResponse({
        id: 'msg_cache_upstream',
        content: [{ type: 'text', text: '캐시 응답' }],
        stop_reason: 'end_turn',
        usage: {
          input_tokens: 5,
          output_tokens: 3,
          cache_read_input_tokens: 20,
          cache_creation_input_tokens: 4,
        },
      })) as unknown as typeof fetch);

    try {
      const response = await app.handle(
        new Request('http://localhost/v1/messages', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-api-key': 'test-gateway-secret',
            'anthropic-version': '2023-06-01',
            'x-user-api-key': 'user-anthropic-key',
            'x-user-provider': 'anthropic',
          },
          body: JSON.stringify({
            model: 'claude-test',
            max_tokens: 100,
            messages: [{ role: 'user', content: '안녕' }],
          }),
        })
      );

      expect(response.status).toBe(200);
      const json = (await response.json()) as {
        usage: {
          input_tokens: number;
          output_tokens: number;
          cache_read_input_tokens?: number;
          cache_creation_input_tokens?: number;
        };
      };
      expect(json.usage).toEqual({
        input_tokens: 5,
        output_tokens: 3,
        cache_read_input_tokens: 20,
        cache_creation_input_tokens: 4,
      });
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('passes an explicit session header or derived conversation key to the proxy', async () => {
    env.gatewaySecret = 'test-gateway-secret';
    const chatSpy = spyOn(proxyService, 'chat').mockResolvedValue({
      id: 'chatcmpl-session',
      object: 'chat.completion',
      model: 'deepseek-4.1',
      choices: [
        {
          index: 0,
          message: { role: 'assistant', content: '응답' },
          finish_reason: 'stop',
        },
      ],
      usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 },
    });
    const post = (body: Record<string, unknown>, headers: Record<string, string> = {}) =>
      app.handle(
        new Request('http://localhost/v1/messages', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-api-key': 'test-gateway-secret',
            'anthropic-version': '2023-06-01',
            ...headers,
          },
          body: JSON.stringify(body),
        })
      );

    try {
      const explicit = await post(
        {
          model: 'deepseek-4.1',
          max_tokens: 100,
          messages: [{ role: 'user', content: '첫 질문' }],
        },
        { 'x-session-id': '  explicit-session  ' }
      );
      expect(explicit.status).toBe(200);
      expect((chatSpy.mock.calls[0]?.[2] as { sessionKey?: string } | undefined)?.sessionKey).toBe(
        'explicit-session'
      );

      await post({
        model: 'deepseek-4.1',
        max_tokens: 100,
        messages: [{ role: 'user', content: '첫 질문' }],
      });
      await post({
        model: 'deepseek-4.1',
        max_tokens: 100,
        messages: [
          { role: 'user', content: '첫 질문' },
          { role: 'assistant', content: '답변' },
          { role: 'user', content: '후속 질문' },
        ],
      });
      await post({
        model: 'deepseek-4.1',
        max_tokens: 100,
        messages: [{ role: 'user', content: '다른 질문' }],
      });

      const derivedKey = (chatSpy.mock.calls[1]?.[2] as { sessionKey?: string } | undefined)
        ?.sessionKey;
      const appendedKey = (chatSpy.mock.calls[2]?.[2] as { sessionKey?: string } | undefined)
        ?.sessionKey;
      const otherKey = (chatSpy.mock.calls[3]?.[2] as { sessionKey?: string } | undefined)
        ?.sessionKey;

      expect(derivedKey).toMatch(/^[0-9a-f]{32}$/);
      expect(appendedKey).toBe(derivedKey);
      expect(otherKey).not.toBe(derivedKey);
    } finally {
      chatSpy.mockRestore();
    }
  });

  it('rejects requests without any auth', async () => {
    const response = await app.handle(
      new Request('http://localhost/v1/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          max_tokens: 100,
          messages: [{ role: 'user', content: '안녕' }],
        }),
      })
    );

    expect(response.status).toBe(401);
  });
});

describe('POST /v1/messages/count_tokens route', () => {
  it('requires auth and returns Anthropic-shaped input_tokens estimate', async () => {
    env.gatewaySecret = 'test-gateway-secret';
    const unauthorized = await app.handle(
      new Request('http://localhost/v1/messages/count_tokens', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'deepseek-4.1',
          messages: [{ role: 'user', content: '안녕하세요' }],
        }),
      })
    );
    expect(unauthorized.status).toBe(401);

    const response = await app.handle(
      new Request('http://localhost/v1/messages/count_tokens', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': 'test-gateway-secret',
        },
        body: JSON.stringify({
          model: 'deepseek-4.1',
          system: 'You are helpful.',
          messages: [{ role: 'user', content: '안녕하세요' }],
          tools: [
            {
              name: 'lookup',
              input_schema: { type: 'object', properties: { query: { type: 'string' } } },
            },
          ],
        }),
      })
    );

    expect(response.status).toBe(200);
    const json = (await response.json()) as { input_tokens: number };
    expect(Number.isInteger(json.input_tokens)).toBe(true);
    expect(json.input_tokens).toBeGreaterThan(0);
    expect(json.input_tokens).toBe(
      estimateAnthropicInputTokens({
        system: 'You are helpful.',
        messages: [{ role: 'user', content: '안녕하세요' }],
        tools: [
          {
            name: 'lookup',
            input_schema: { type: 'object', properties: { query: { type: 'string' } } },
          },
        ],
      })
    );
  });
});

describe('Audio service (mocked OpenRouter upstream)', () => {
  it('generateSpeech returns upstream audio bytes', async () => {
    const service = new ProxyService(undefined, [
      { provider: 'openrouter', keys: ['test-openrouter-key'] },
    ]);
    let capturedBody: Record<string, unknown> = {};
    const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (
      input: unknown,
      init?: RequestInit
    ) => {
      const url = String(input);
      if (url.includes('/api/v1/audio/speech')) {
        capturedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        return new Response(new Uint8Array([1, 2, 3]), {
          headers: { 'Content-Type': 'audio/mpeg', 'X-Generation-Id': 'gen-tts-1' },
        });
      }
      return jsonResponse({ data: [] });
    }) as unknown as typeof fetch);

    try {
      const result = await service.generateSpeech({
        model: 'fish-audio/s3-pro:free',
        input: '안녕하세요',
        voice: 'some-voice-id',
        response_format: 'mp3',
      });
      expect(capturedBody.voice).toBe('some-voice-id');
      if ('error' in result) throw new Error(result.error.message);
      expect(result.contentType).toBe('audio/mpeg');
      expect(new Uint8Array(result.body)).toEqual(new Uint8Array([1, 2, 3]));
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('generateSpeech reports the credits hint when upstream returns 402', async () => {
    const service = new ProxyService(undefined, [
      { provider: 'openrouter', keys: ['test-openrouter-key'] },
    ]);
    const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (input: unknown) => {
      const url = String(input);
      if (url.includes('/api/v1/audio/speech')) {
        return jsonResponse(
          {
            error: {
              message: 'This request requires at least $0.50 in balance for audio.',
              code: 402,
              metadata: { limit_source: 'openrouter_credits' },
            },
          },
          402
        );
      }
      return jsonResponse({ data: [] });
    }) as unknown as typeof fetch);

    try {
      const result = await service.generateSpeech({
        model: 'fish-audio/s3-pro:free',
        input: '안녕하세요',
      });
      if (!('error' in result)) throw new Error('expected a gateway error');
      expect(result.error.message).toContain('크레딧');
      expect(result.error.attempts?.[0]?.httpStatus).toBe(402);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('generateSpeech forwards language as a provider option for HeyGen models', async () => {
    const service = new ProxyService(undefined, [
      { provider: 'openrouter', keys: ['test-openrouter-key'] },
    ]);
    let capturedBody: Record<string, unknown> = {};
    const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (
      input: unknown,
      init?: RequestInit
    ) => {
      const url = String(input);
      if (url.includes('/api/v1/audio/speech')) {
        capturedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        return new Response(new Uint8Array([1, 2, 3]), {
          headers: { 'Content-Type': 'audio/L16' },
        });
      }
      return jsonResponse({ data: [] });
    }) as unknown as typeof fetch);

    try {
      const result = await service.generateSpeech({
        model: 'heygen/heygen-voice-1-turbo:free',
        input: '안녕하세요',
        voice: 'bram',
        language: 'ko',
        response_format: 'pcm',
      });
      if ('error' in result) throw new Error(result.error.message);
      expect(capturedBody.voice).toBe('bram');
      const provider = capturedBody.provider as Record<string, unknown>;
      expect(provider.options).toEqual({ heygen: { language: 'ko' } });
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('generateSpeech retries without timestamp_granularities on the same key when upstream rejects them', async () => {
    const service = new ProxyService(undefined, [
      { provider: 'openrouter', keys: ['test-openrouter-key-1', 'test-openrouter-key-2'] },
    ]);
    const bodies: Array<Record<string, unknown>> = [];
    const auths: Array<string | undefined> = [];
    const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (
      input: unknown,
      init?: RequestInit
    ) => {
      const url = String(input);
      if (url.includes('/api/v1/audio/speech/models/')) {
        return jsonResponse({
          output_modalities: [
            {
              type: 'speech',
              supported_parameters: {
                voice: { type: 'enum', values: ['nadine'] },
                response_format: { type: 'enum', values: ['pcm'] },
                timestamp_granularities: { type: 'enum', values: ['word', 'character'] },
              },
            },
          ],
        });
      }
      if (url.includes('/api/v1/audio/speech')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        bodies.push(body);
        auths.push((init?.headers as Record<string, string> | undefined)?.Authorization);
        if (body.timestamp_granularities) {
          return jsonResponse(
            { error: { message: 'timestamp_granularities is not supported by this endpoint' } },
            400
          );
        }
        return new Response(new Uint8Array([1, 2, 3]), {
          headers: { 'Content-Type': 'audio/L16' },
        });
      }
      return jsonResponse({ data: [] });
    }) as unknown as typeof fetch);

    try {
      const result = await service.generateSpeech({
        model: 'heygen/heygen-voice-1-turbo:free',
        input: '안녕하세요',
        voice: 'nadine',
        response_format: 'pcm',
        timestamp_granularities: ['word'],
      });
      if ('error' in result) throw new Error(result.error.message);
      expect(result.contentType).toBe('audio/L16');
      expect(new Uint8Array(result.body)).toEqual(new Uint8Array([1, 2, 3]));
      expect(bodies.length).toBe(2);
      expect(bodies[0].timestamp_granularities).toEqual(['word']);
      expect(bodies[1].timestamp_granularities).toBeUndefined();
      // 두 번째 키는 건드리지 않고 첫 키로만 재시도한다.
      expect(auths[0]).toContain('test-openrouter-key-1');
      expect(auths[1]).toBe(auths[0]);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('generateSpeech does not rotate keys after an upstream 400 and surfaces the rejection', async () => {
    const service = new ProxyService(undefined, [
      { provider: 'openrouter', keys: ['test-openrouter-key-1', 'test-openrouter-key-2'] },
    ]);
    const auths: Array<string | undefined> = [];
    const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (
      input: unknown,
      init?: RequestInit
    ) => {
      const url = String(input);
      if (url.includes('/api/v1/audio/speech/models/')) {
        return jsonResponse({
          output_modalities: [
            {
              type: 'speech',
              supported_parameters: {
                voice: { type: 'enum', values: ['nadine'] },
                response_format: { type: 'enum', values: ['pcm'] },
                timestamp_granularities: { type: 'enum', values: ['word'] },
              },
            },
          ],
        });
      }
      if (url.includes('/api/v1/audio/speech')) {
        auths.push((init?.headers as Record<string, string> | undefined)?.Authorization);
        return jsonResponse({ error: { message: 'voice nadine is not available' } }, 400);
      }
      return jsonResponse({ data: [] });
    }) as unknown as typeof fetch);

    try {
      const result = await service.generateSpeech({
        model: 'heygen/heygen-voice-1-turbo:free',
        input: '안녕하세요',
        voice: 'nadine',
        response_format: 'pcm',
        timestamp_granularities: ['word'],
      });
      if (!('error' in result)) throw new Error('expected a gateway error');
      expect(result.error.message).toContain('거부됐어요');
      expect(result.error.message).toContain('voice nadine is not available');
      expect(result.error.attempts?.length).toBe(1);
      expect(result.error.attempts?.[0]?.httpStatus).toBe(400);
      // 타임스탬프 포함 1회 + 걷어낸 재시도 1회, 둘 다 첫 키에서만 일어났다.
      expect(auths.length).toBe(2);
      expect(auths[1]).toBe(auths[0]);
      expect(auths[0]).toContain('test-openrouter-key-1');
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('getSpeechVoices parses the OpenRouter discovery enum voices', async () => {
    const service = new ModelService();
    const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (input: unknown) => {
      const url = String(input);
      if (url.includes('/api/v1/audio/speech/models/')) {
        return jsonResponse({
          id: 'heygen/heygen-voice-1-turbo:free',
          output_modalities: [
            {
              type: 'speech',
              supported_parameters: {
                voice: { type: 'enum', values: ['nadine', 'bram'] },
                response_format: { type: 'enum', values: ['pcm'] },
              },
            },
          ],
        });
      }
      return jsonResponse({ data: [] });
    }) as unknown as typeof fetch);

    try {
      const catalog = await service.getSpeechVoices('heygen/heygen-voice-1-turbo:free');
      expect(catalog).toEqual({
        model: 'heygen/heygen-voice-1-turbo:free',
        voiceType: 'enum',
        voices: ['nadine', 'bram'],
        responseFormats: ['pcm'],
        timestampGranularities: [],
        languages: [],
        languageOption: { provider: 'heygen', field: 'language' },
      });
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('getSpeechVoices treats unknown voice type as free-form string', async () => {
    const service = new ModelService();
    const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (input: unknown) => {
      const url = String(input);
      if (url.includes('/api/v1/audio/speech/models/')) {
        return jsonResponse({
          id: 'fish-audio/s3-pro:free',
          output_modalities: [
            {
              type: 'speech',
              supported_parameters: {
                voice: { type: 'unknown' },
                response_format: { type: 'enum', values: ['mp3', 'pcm'] },
              },
            },
          ],
        });
      }
      return jsonResponse({ data: [] });
    }) as unknown as typeof fetch);

    try {
      const catalog = await service.getSpeechVoices('fish-audio/s3-pro:free');
      expect(catalog?.voiceType).toBe('string');
      expect(catalog?.voices).toEqual([]);
      expect(catalog?.responseFormats).toEqual(['mp3', 'pcm']);
      expect(catalog?.languageOption).toBeNull();
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('getSpeechVoices returns the Gemini prebuilt voices for gemini-* models', async () => {
    const service = new ModelService();
    const catalog = await service.getSpeechVoices('gemini-2.5-flash-tts');
    expect(catalog?.voiceType).toBe('enum');
    expect(catalog?.voices).toContain('Kore');
    expect(catalog?.voices.length).toBe(30);
  });

  it('transcribe returns upstream transcription JSON', async () => {
    const service = new ProxyService(undefined, [
      { provider: 'openrouter', keys: ['test-openrouter-key'] },
    ]);
    const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (input: unknown) => {
      const url = String(input);
      if (url.includes('/api/v1/audio/transcriptions')) {
        return jsonResponse({ text: '안녕하세요', usage: { seconds: 1 } });
      }
      return jsonResponse({ data: [] });
    }) as unknown as typeof fetch);

    try {
      const result = await service.transcribe({
        model: 'fish-audio/transcribe-2-pro:free',
        file: new File(['fake-audio'], 'memo.mp3', { type: 'audio/mpeg' }),
        filename: 'memo.mp3',
      });
      if ('error' in result) throw new Error(result.error.message);
      expect(result.text).toBe('안녕하세요');
    } finally {
      fetchSpy.mockRestore();
    }
  });
});

describe('Gemini direct audio service (mocked upstream)', () => {
  it('generateSpeech routes gemini-* TTS models to generateContent AUDIO', async () => {
    const service = new ProxyService(undefined, [
      { provider: 'gemini', keys: ['test-gemini-key'] },
    ]);
    let capturedUrl = '';
    let capturedHeaders: Record<string, string> = {};
    let capturedBody: Record<string, unknown> = {};
    const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (
      input: unknown,
      init?: RequestInit
    ) => {
      const url = String(input);
      if (url.includes('generativelanguage.googleapis.com')) {
        capturedUrl = url;
        capturedHeaders = (init?.headers as Record<string, string>) ?? {};
        capturedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        return jsonResponse({
          candidates: [
            {
              content: {
                role: 'model',
                parts: [{ inlineData: { mimeType: 'audio/wav', data: 'AQID' } }],
              },
            },
          ],
        });
      }
      return jsonResponse({ data: [] });
    }) as unknown as typeof fetch);

    try {
      const result = await service.generateSpeech({
        model: 'gemini-3.8-flash-tts',
        input: '안녕하세요',
      });
      if ('error' in result) throw new Error(result.error.message);
      expect(capturedUrl).toContain('gemini-3.8-flash-tts:generateContent');
      expect(capturedHeaders['x-goog-api-key']).toBe('test-gemini-key');
      expect(JSON.stringify(capturedBody)).toContain('"responseModalities":["AUDIO"]');
      expect(new Uint8Array(result.body)).toEqual(new Uint8Array([1, 2, 3]));
      expect(result.contentType).toBe('audio/wav');
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('transcribe routes gemini-transcribe-1 to generateContent with audio inlineData', async () => {
    const service = new ProxyService(undefined, [
      { provider: 'gemini', keys: ['test-gemini-key'] },
    ]);
    let capturedBody: Record<string, unknown> = {};
    const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (
      input: unknown,
      init?: RequestInit
    ) => {
      const url = String(input);
      if (url.includes('generativelanguage.googleapis.com')) {
        capturedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        return jsonResponse({
          candidates: [{ content: { role: 'model', parts: [{ text: '안녕하세요' }] } }],
        });
      }
      return jsonResponse({ data: [] });
    }) as unknown as typeof fetch);

    try {
      const result = await service.transcribe({
        model: 'gemini-transcribe-1',
        file: new File(['fake-audio'], 'memo.mp3', { type: 'audio/mpeg' }),
        filename: 'memo.mp3',
      });
      if ('error' in result) throw new Error(result.error.message);
      expect(result.text).toBe('안녕하세요');
      const contents = capturedBody.contents as Array<{ parts: Array<Record<string, unknown>> }>;
      expect(contents[0]?.parts).toContainEqual({
        inlineData: { mimeType: 'audio/mpeg', data: Buffer.from('fake-audio').toString('base64') },
      });
    } finally {
      fetchSpy.mockRestore();
    }
  });
});

describe('Audio routes', () => {
  it('POST /v1/audio/speech returns audio bytes with generation id', async () => {
    const spy = spyOn(proxyService, 'generateSpeech').mockResolvedValue({
      contentType: 'audio/mpeg',
      body: new Uint8Array([9, 8]).buffer as ArrayBuffer,
      generationId: 'gen-9',
    });

    try {
      const response = await app.handle(
        new Request('http://localhost/v1/audio/speech', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeader() },
          body: JSON.stringify({ model: 'fish-audio/s3-pro:free', input: '안녕하세요' }),
        })
      );

      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toBe('audio/mpeg');
      expect(response.headers.get('x-generation-id')).toBe('gen-9');
      expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([9, 8]));
    } finally {
      spy.mockRestore();
    }
  });

  it('GET /v1/audio/speech/models returns the voice catalog for a model', async () => {
    const spy = spyOn(modelService, 'getSpeechVoices').mockResolvedValue({
      model: 'heygen/heygen-voice-1-turbo:free',
      voiceType: 'enum',
      voices: ['bram', 'nadine'],
      responseFormats: ['pcm'],
      timestampGranularities: ['word'],
      languages: ['en', 'ko'],
      languageOption: { provider: 'heygen', field: 'language' },
    });

    try {
      const response = await app.handle(
        new Request(
          'http://localhost/v1/audio/speech/models?model=heygen/heygen-voice-1-turbo%3Afree',
          { headers: authHeader() }
        )
      );
      expect(response.status).toBe(200);
      const body = (await response.json()) as Record<string, unknown>;
      expect(body.model).toBe('heygen/heygen-voice-1-turbo:free');
      expect(body.voice_type).toBe('enum');
      expect(body.voices).toEqual(['bram', 'nadine']);
      expect(body.response_formats).toEqual(['pcm']);
      expect(body.languages).toEqual(['en', 'ko']);
      expect(body.language_option).toEqual({ provider: 'heygen', field: 'language' });
    } finally {
      spy.mockRestore();
    }
  });

  it('GET /v1/audio/speech/models without model returns 400', async () => {
    const response = await app.handle(
      new Request('http://localhost/v1/audio/speech/models', { headers: authHeader() })
    );
    expect(response.status).toBe(400);
  });

  it('POST /v1/audio/transcriptions without multipart returns 400', async () => {
    const response = await app.handle(
      new Request('http://localhost/v1/audio/transcriptions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeader() },
        body: JSON.stringify({ model: 'whisper-1' }),
      })
    );

    expect(response.status).toBe(400);
    const json = (await response.json()) as { error: { code: string; param: string } };
    expect(json.error.code).toBe('VALIDATION_ERROR');
    expect(json.error.param).toBe('file');
  });

  it('POST /v1/audio/transcriptions with file returns upstream JSON', async () => {
    const spy = spyOn(proxyService, 'transcribe').mockResolvedValue({
      text: '안녕하세요',
      segments: [{ start: 0, end: 1.5, text: '안녕하세요' }],
    });

    try {
      const form = new FormData();
      form.append('file', new File(['fake-audio'], 'memo.mp3', { type: 'audio/mpeg' }));
      form.append('model', 'fish-audio/transcribe-2-pro:free');

      const response = await app.handle(
        new Request('http://localhost/v1/audio/transcriptions', {
          method: 'POST',
          headers: { ...authHeader() },
          body: form,
        })
      );

      expect(response.status).toBe(200);
      const json = (await response.json()) as { text: string };
      expect(json.text).toBe('안녕하세요');
    } finally {
      spy.mockRestore();
    }
  });

  it('POST /v1/audio/transcriptions with response_format=srt returns subtitles', async () => {
    const spy = spyOn(proxyService, 'transcribe').mockResolvedValue({
      text: '안녕하세요',
      segments: [{ start: 0, end: 1.5, text: '안녕하세요' }],
    });

    try {
      const form = new FormData();
      form.append('file', new File(['fake-audio'], 'memo.mp3', { type: 'audio/mpeg' }));
      form.append('model', 'fish-audio/transcribe-2-pro:free');
      form.append('response_format', 'srt');

      const response = await app.handle(
        new Request('http://localhost/v1/audio/transcriptions', {
          method: 'POST',
          headers: { ...authHeader() },
          body: form,
        })
      );

      expect(response.status).toBe(200);
      const text = await response.text();
      expect(text).toContain('00:00:00,000 --> 00:00:01,500');
    } finally {
      spy.mockRestore();
    }
  });

  it('segmentsToSubtitles formats SRT and VTT', () => {
    const segments = [{ start: 1.25, end: 2.5, text: '안녕' }];
    expect(segmentsToSubtitles(segments, 'srt')).toContain('00:00:01,250 --> 00:00:02,500');
    expect(segmentsToSubtitles(segments, 'vtt')).toContain('WEBVTT');
    expect(segmentsToSubtitles(segments, 'vtt')).toContain('00:00:01.250 --> 00:00:02.500');
  });
});

describe('OpenRouter audio model catalog (live)', () => {
  it('includes free speech and transcription models when requesting all outputs', async () => {
    const models = await modelService.getFreeModels({
      includeAllOutputs: true,
      forceRefresh: true,
    });
    expect(models.some((m) => m.outputModalities?.includes('speech'))).toBe(true);
    expect(models.some((m) => m.outputModalities?.includes('transcription'))).toBe(true);
  });

  it('includes Gemini free-tier speech and transcription seeds', async () => {
    const models = await modelService.getFreeModels({ includeAllOutputs: true });
    const tts = models.find((m) => m.id === 'gemini-3.8-flash-tts');
    const stt = models.find((m) => m.id === 'gemini-transcribe-1');
    expect(tts?.outputModalities).toContain('speech');
    expect(tts?.isSpeechGenerationModel).toBe(true);
    expect(stt?.outputModalities).toContain('transcription');
    expect(stt?.isTranscriptionModel).toBe(true);
  });
});
