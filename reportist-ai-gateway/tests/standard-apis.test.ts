// tests/standard-apis.test.ts - Anthropic/OpenAI 표준 라우트 변환 및 음성 껍데기 테스트

import { describe, expect, it, spyOn } from 'bun:test';
import { app } from '../src/app.ts';
import { env } from '../src/config/env.ts';
import { sizeToAspectRatio, toOpenAiImageResponse } from '../src/routes/images.ts';
import {
  anthropicRequestToChat,
  chatResponseToAnthropic,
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

describe('Audio shells', () => {
  it('POST /v1/audio/speech returns 503 OpenAI envelope', async () => {
    const response = await app.handle(
      new Request('http://localhost/v1/audio/speech', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeader() },
        body: JSON.stringify({ model: 'tts-1', input: '안녕하세요', voice: 'alloy' }),
      })
    );

    expect(response.status).toBe(503);
    const json = (await response.json()) as { error: { code: string; type: string } };
    expect(json.error.code).toBe('GATEWAY_MODEL_NOT_SUPPORTED');
    expect(json.error.type).toBe('server_error');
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

  it('POST /v1/audio/transcriptions with file+model returns 503 shell', async () => {
    const form = new FormData();
    form.append('file', new File(['fake-audio'], 'memo.mp3', { type: 'audio/mpeg' }));
    form.append('model', 'whisper-1');

    const response = await app.handle(
      new Request('http://localhost/v1/audio/transcriptions', {
        method: 'POST',
        headers: { ...authHeader() },
        body: form,
      })
    );

    expect(response.status).toBe(503);
    const json = (await response.json()) as { error: { code: string } };
    expect(json.error.code).toBe('GATEWAY_MODEL_NOT_SUPPORTED');
  });
});
