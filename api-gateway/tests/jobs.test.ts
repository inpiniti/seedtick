import { describe, expect, test } from 'bun:test';
import { createApp } from '../src/app.ts';
import { type ApiGatewayEnv, loadEnv } from '../src/config/env.ts';

const testEnv: ApiGatewayEnv = {
  port: 7860,
  nodeEnv: 'test',
  isProduction: false,
  apiGatewaySecret: 'test-secret',
  upstreamGatewayUrl: 'http://gateway.test',
  upstreamGatewaySecret: 'upstream-secret',
  orcarouterUrl: 'http://orca.test/api',
  orcarouterApiKey: 'orca-secret',
  supabaseUrl: 'http://supabase.test',
  supabaseKey: 'env-service-key',
};

interface RecordedCall {
  url: string;
  init: RequestInit;
}

function jsonResponse(body: unknown, status = 200, headers?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function sseResponse(payloads: string[]): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const payload of payloads) controller.enqueue(encoder.encode(`data: ${payload}\n\n`));
      controller.close();
    },
  });
  return new Response(stream, { headers: { 'content-type': 'text/event-stream' } });
}

function createFakeFetch(calls: RecordedCall[]): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const finalInit = init ?? {};
    calls.push({ url, init: finalInit });
    const parsed = new URL(url);
    // OrcaRouter는 base가 /api라 경로가 /api/v1/... 로 온다.
    const pathname = parsed.pathname.startsWith('/api/v1/') ? parsed.pathname.slice(4) : parsed.pathname;

    if (pathname === '/v1/chat/completions') {
      const body = JSON.parse(String(finalInit.body ?? '{}')) as Record<string, unknown>;
      if (body.stream === true) {
        return sseResponse([
          JSON.stringify({
            model: 'test-model',
            choices: [{ delta: { content: '안' }, finish_reason: null }],
          }),
          JSON.stringify({
            model: 'test-model',
            choices: [
              {
                delta: {
                  content: '녕',
                  tool_calls: [
                    { index: 0, id: 'call_1', function: { name: 'lookup', arguments: '{"q":' } },
                  ],
                },
                finish_reason: 'tool_calls',
              },
            ],
            usage: { prompt_tokens: 3, completion_tokens: 2 },
          }),
          JSON.stringify({
            choices: [
              {
                delta: { tool_calls: [{ index: 0, function: { arguments: '1}' } }] },
                finish_reason: 'tool_calls',
              },
            ],
          }),
          '[DONE]',
        ]);
      }
      return jsonResponse({
        id: 'chatcmpl-1',
        model: 'test-model',
        choices: [{ message: { role: 'assistant', content: '안녕하세요' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 5, completion_tokens: 4 },
      });
    }

    if (pathname === '/v1/messages') {
      return jsonResponse({
        id: 'msg_1',
        model: 'test-model',
        content: [{ type: 'text', text: '메시지 응답' }],
        stop_reason: 'end_turn',
        usage: { input_tokens: 7, output_tokens: 3 },
      });
    }

    if (pathname === '/v1/images/generations' || pathname === '/v1/images') {
      return jsonResponse({ created: 123, data: [{ b64_json: 'aGVsbG8=' }] });
    }

    if (pathname === '/v1/audio/speech/models') {
      return jsonResponse({
        object: 'list',
        model: parsed.searchParams.get('model'),
        voice_type: 'fixed',
        voices: [{ id: 'voice-1' }],
        response_formats: ['mp3'],
      });
    }

    if (pathname === '/v1/audio/speech') {
      return new Response(new Uint8Array([1, 2, 3]), {
        headers: { 'content-type': 'audio/mpeg', 'x-generation-id': 'gen-1' },
      });
    }

    if (pathname === '/v1/audio/transcriptions') {
      const form = finalInit.body as FormData;
      const format = form.get('response_format');
      if (format === 'srt') {
        return new Response('1\n00:00:00,000 --> 00:00:01,000\n자막', {
          headers: { 'content-type': 'text/plain; charset=utf-8' },
        });
      }
      return jsonResponse({ text: '전사 결과', language: 'ko' });
    }

    if (pathname === '/v1/models') {
      if (parsed.host.includes('orca')) {
        // OrcaRouter/OpenRouter 원본 형태: architecture 중첩 + snake_case 파라미터
        return jsonResponse({
          object: 'list',
          data: [
            {
              id: 'openai/gpt-5',
              canonical_slug: 'openai/gpt-5',
              name: 'OpenAI: GPT-5',
              context_length: 400000,
              architecture: {
                modality: 'text+image->text',
                input_modalities: ['text', 'image'],
                output_modalities: ['text'],
              },
              supported_parameters: ['tools', 'reasoning', 'temperature'],
              pricing: { prompt: '0.00000125', completion: '0.00001' },
            },
          ],
        });
      }
      return jsonResponse({
        object: 'list',
        total: 2,
        data: [
          {
            id: 'vendor/text-pro:free',
            name: 'Text Pro (free)',
            providerName: 'Vendor',
            modality: 'text+image->text',
            inputModalities: ['text', 'image'],
            outputModalities: ['text'],
            supportedEfforts: ['low', 'medium', 'high'],
            defaultEffort: 'medium',
            supportsReasoning: true,
            supportsTools: true,
            supportedParameters: ['reasoning', 'temperature', 'tools'],
            contextLength: 128000,
          },
          {
            id: 'vendor/img-gen:free',
            name: 'Image Gen (free)',
            modality: 'text->image',
            supportedParameters: [],
          },
        ],
      });
    }

    if (parsed.pathname.startsWith('/rest/v1/')) {
      return jsonResponse([{ id: 1 }], 200, { 'content-range': '0-0/1' });
    }

    return jsonResponse({ error: { message: `unhandled ${url}` } }, 404);
  }) as typeof fetch;
}

function makeApp(fetchImpl?: typeof fetch) {
  const calls: RecordedCall[] = [];
  const app = createApp({
    env: testEnv,
    fetchImpl: fetchImpl ?? createFakeFetch(calls),
    webDistDir: 'C:\\nonexistent-api-gateway-dist',
  });
  return { app, calls };
}

async function execute(
  app: ReturnType<typeof createApp>,
  jobId: string,
  input: Record<string, unknown>,
  token: string | null = 'test-secret'
): Promise<{ status: number; body: Record<string, unknown> }> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (token) headers.authorization = `Bearer ${token}`;
  const response = await app.handle(
    new Request(`http://localhost/jobs/${jobId}/execute`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ input }),
    })
  );
  const body = (await response.json()) as Record<string, unknown>;
  return { status: response.status, body };
}

describe('catalog and health', () => {
  test('root route returns service summary instead of 404', async () => {
    const { app } = makeApp();
    const response = await app.handle(new Request('http://localhost/'));
    expect(response.status).toBe(200);
    const body = (await response.json()) as { service: string; jobs: string[] };
    expect(body.service).toBe('api-gateway');
    expect(body.jobs).toHaveLength(12);
  });

  test('lists all jobs without exposing secrets', async () => {
    const { app } = makeApp();
    const health = await app.handle(new Request('http://localhost/health'));
    expect(health.status).toBe(200);
    const healthBody = (await health.json()) as Record<string, unknown>;
    expect(healthBody).toMatchObject({ ok: true, service: 'api-gateway', jobs: 12 });

    const response = await app.handle(new Request('http://localhost/jobs'));
    const body = (await response.json()) as { data: Array<{ id: string }> };
    expect(body.data.map((job) => job.id)).toEqual([
      'llm.chatCompletions',
      'llm.messages',
      'llm.imageGenerations',
      'llm.imagesLegacy',
      'llm.speech',
      'llm.speechModels',
      'llm.transcriptions',
      'llm.models',
      'supabase.crud',
      'youtube.hypeLeaderboard',
      'youtube.videoTranscript',
      'youtube.hypeCollectDaily',
    ]);
  });
});

describe('llm jobs', () => {
  test('chatCompletions maps camelCase options, prompt+system+image and authenticates upstream', async () => {
    const { app, calls } = makeApp();
    const { status, body } = await execute(app, 'llm.chatCompletions', {
      prompt: '이 사진 설명해줘',
      system: '한국어로 답해',
      imageBase64: 'aGVsbG8=',
      imageMimeType: 'image/png',
      model: 'some/model',
      reasoningEffort: 'high',
      maxTokens: 512,
    });
    expect(status).toBe(200);
    const output = body.output as Record<string, unknown>;
    expect(output.text).toBe('안녕하세요');

    expect(calls).toHaveLength(1);
    const call = calls[0] as RecordedCall;
    expect(call.url).toBe('http://gateway.test/v1/chat/completions');
    const headers = call.init.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer upstream-secret');
    const sent = JSON.parse(String(call.init.body)) as Record<string, unknown>;
    expect(sent.reasoning_effort).toBe('high');
    expect(sent.max_tokens).toBe(512);
    const messages = sent.messages as Array<Record<string, unknown>>;
    expect(messages[0]).toEqual({ role: 'system', content: '한국어로 답해' });
    expect(messages[1]?.content).toEqual([
      { type: 'text', text: '이 사진 설명해줘' },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,aGVsbG8=' } },
    ]);
  });

  test('chatCompletions stream aggregates SSE text and tool calls', async () => {
    const { app } = makeApp();
    const { status, body } = await execute(app, 'llm.chatCompletions', {
      prompt: 'hi',
      stream: true,
    });
    expect(status).toBe(200);
    const output = body.output as Record<string, unknown>;
    expect(output).toMatchObject({
      streamed: true,
      text: '안녕',
      finishReason: 'tool_calls',
      chunkCount: 3,
    });
    expect(output.toolCalls).toEqual([
      { id: 'call_1', function: { name: 'lookup', arguments: '{"q":1}' } },
    ]);
  });

  test('messages sends x-api-key and normalizes text', async () => {
    const { app, calls } = makeApp();
    const { status, body } = await execute(app, 'llm.messages', {
      system: 'sys',
      messages: [{ role: 'user', content: '질문' }],
      maxTokens: 256,
    });
    expect(status).toBe(200);
    expect((body.output as Record<string, unknown>).text).toBe('메시지 응답');
    const headers = (calls[0] as RecordedCall).init.headers as Record<string, string>;
    expect(headers['x-api-key']).toBe('upstream-secret');
    const sent = JSON.parse(String((calls[0] as RecordedCall).init.body)) as Record<
      string,
      unknown
    >;
    expect(sent.max_tokens).toBe(256);
  });

  test('imageGenerations maps aspect ratio and size fields', async () => {
    const { app, calls } = makeApp();
    const { status, body } = await execute(app, 'llm.imageGenerations', {
      prompt: 'cat',
      model: 'image/model',
      aspectRatio: '16:9',
      responseFormat: 'b64_json',
    });
    expect(status).toBe(200);
    expect(body.output).toMatchObject({ created: 123 });
    const sent = JSON.parse(String((calls[0] as RecordedCall).init.body)) as Record<
      string,
      unknown
    >;
    expect(sent).toMatchObject({
      prompt: 'cat',
      aspect_ratio: '16:9',
      response_format: 'b64_json',
    });
  });

  test('speech returns base64 audio and speechModels passes model query', async () => {
    const { app, calls } = makeApp();
    const speech = await execute(app, 'llm.speech', {
      text: '안녕',
      voice: 'voice-1',
      responseFormat: 'mp3',
    });
    expect(speech.status).toBe(200);
    expect(speech.body.output).toMatchObject({
      audioBase64: 'AQID',
      mimeType: 'audio/mpeg',
      format: 'mp3',
      bytes: 3,
      generationId: 'gen-1',
    });

    const models = await execute(app, 'llm.speechModels', { model: 'tts/model' });
    expect(models.status).toBe(200);
    expect((calls[1] as RecordedCall).url).toContain('/v1/audio/speech/models?model=tts%2Fmodel');
  });

  test('transcriptions sends decoded base64 file as multipart and normalizes srt text', async () => {
    const { app, calls } = makeApp();
    const ok = await execute(app, 'llm.transcriptions', {
      fileBase64: 'aGVsbG8=',
      filename: 'clip.mp3',
      mimeType: 'audio/mpeg',
      language: 'ko',
    });
    expect(ok.status).toBe(200);
    expect((ok.body.output as Record<string, unknown>).text).toBe('전사 결과');
    const form = (calls[0] as RecordedCall).init.body as FormData;
    const file = form.get('file') as File;
    expect(file.name).toBe('clip.mp3');
    expect(file.type).toBe('audio/mpeg');
    expect(form.get('language')).toBe('ko');

    const srt = await execute(app, 'llm.transcriptions', {
      fileBase64: 'aGVsbG8=',
      responseFormat: 'srt',
    });
    expect(srt.status).toBe(200);
    expect((srt.body.output as Record<string, unknown>).text).toContain('자막');
  });

  test('transcriptions rejects private fileUrl values', async () => {
    const { app, calls } = makeApp();
    const { status, body } = await execute(app, 'llm.transcriptions', {
      fileUrl: 'http://127.0.0.1/secret.wav',
    });
    expect(status).toBe(400);
    expect((body.error as Record<string, unknown>).code).toBe('VALIDATION_ERROR');
    expect(calls).toHaveLength(0);
  });
});

describe('supabase.crud', () => {
  test('select uses env defaults, filters and count header', async () => {
    const { app, calls } = makeApp();
    const { status, body } = await execute(app, 'supabase.crud', {
      operation: 'select',
      table: 'tickers',
      filters: { status: 'active' },
      select: 'ticker,status',
      limit: 5,
    });
    expect(status).toBe(200);
    expect(body.output).toMatchObject({ operation: 'select', table: 'tickers', count: 1 });
    const call = calls[0] as RecordedCall;
    expect(call.url).toBe(
      'http://supabase.test/rest/v1/tickers?status=eq.active&select=ticker%2Cstatus&limit=5'
    );
    expect((call.init.headers as Record<string, string>).apikey).toBe('env-service-key');
  });

  test('upsert sends merge-duplicates prefer header and per-job url/key override', async () => {
    const { app, calls } = makeApp();
    const { status } = await execute(app, 'supabase.crud', {
      operation: 'upsert',
      table: 'tickers',
      url: 'http://other.test/',
      key: 'job-key',
      rows: [{ ticker: 'NVDA' }],
      onConflict: 'ticker',
    });
    expect(status).toBe(200);
    const call = calls[0] as RecordedCall;
    expect(call.url).toBe('http://other.test/rest/v1/tickers?on_conflict=ticker');
    expect(call.init.method).toBe('POST');
    expect((call.init.headers as Record<string, string>).Prefer).toContain(
      'resolution=merge-duplicates'
    );
    expect((call.init.headers as Record<string, string>).apikey).toBe('job-key');
  });

  test('update without values is a validation error and does not call upstream', async () => {
    const { app, calls } = makeApp();
    const { status } = await execute(app, 'supabase.crud', {
      operation: 'update',
      table: 'tickers',
      filters: { ticker: 'NVDA' },
    });
    expect(status).toBe(400);
    expect(calls).toHaveLength(0);
  });
});

describe('execution guards', () => {
  test('HF Space environment (SPACE_ID) counts as production', () => {
    expect(loadEnv({ SPACE_ID: 'younginpiniti/api-gateway' }).isProduction).toBe(true);
    expect(loadEnv({ NODE_ENV: 'production' }).isProduction).toBe(true);
    expect(loadEnv({}).isProduction).toBe(false);
  });

  test('production without secret blocks execute with 503', async () => {
    const app = createApp({
      env: { ...testEnv, isProduction: true, apiGatewaySecret: '' },
      fetchImpl: createFakeFetch([]),
    });
    const { status, body } = await execute(app, 'llm.chatCompletions', { prompt: 'hi' });
    expect(status).toBe(503);
    expect((body.error as Record<string, unknown>).code).toBe('CONFIG_MISSING');
  });

  test('execute requires the configured secret', async () => {
    const { app } = makeApp();
    const { status, body } = await execute(app, 'llm.chatCompletions', { prompt: 'hi' }, null);
    expect(status).toBe(401);
    expect((body.error as Record<string, unknown>).code).toBe('UNAUTHORIZED');
  });

  test('unknown job is 404 and missing prompt/messages is 400', async () => {
    const { app } = makeApp();
    expect((await execute(app, 'llm.unknown', {})).status).toBe(404);
    expect((await execute(app, 'llm.chatCompletions', {})).status).toBe(400);
  });

  test('GET /models proxies and normalizes the gateway model list without a token', async () => {
    const { app, calls } = makeApp();
    const response = await app.handle(new Request('http://localhost/models'));
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      object: string;
      total: number;
      data: Array<Record<string, unknown>>;
    };
    expect(body.object).toBe('list');
    expect(body.total).toBe(2);
    expect(body.data[0]).toMatchObject({
      id: 'vendor/text-pro:free',
      inputModalities: ['text', 'image'],
      outputModalities: ['text'],
      supportsTools: true,
      supportedEfforts: ['low', 'medium', 'high'],
    });
    // modality 문자열에서 유도한 이미지 생성 모델
    expect(body.data[1]).toMatchObject({
      id: 'vendor/img-gen:free',
      inputModalities: ['text'],
      outputModalities: ['image'],
      isImageGenerationModel: true,
      supportsTools: false,
    });
    expect(calls.some((call) => call.url === 'http://gateway.test/v1/models')).toBe(true);
  });

  test('llm.models job returns the normalized list as its output', async () => {
    const { app } = makeApp();
    const { status, body } = await execute(app, 'llm.models', { refresh: true });
    expect(status).toBe(200);
    const output = body.output as {
      total: number;
      data: Array<{ id: string; supportsTools?: boolean }>;
    };
    expect(output.total).toBe(2);
    expect(output.data[0]?.id).toBe('vendor/text-pro:free');
  });

  test('chatCompletions accepts minimal/xhigh reasoning efforts from model metadata', async () => {
    const { app, calls } = makeApp();
    const { status } = await execute(app, 'llm.chatCompletions', {
      prompt: 'hi',
      reasoningEffort: 'xhigh',
    });
    expect(status).toBe(200);
    const sent = JSON.parse(String((calls[0] as RecordedCall).init.body)) as Record<
      string,
      unknown
    >;
    expect(sent.reasoning_effort).toBe('xhigh');
  });

  test('upstream failure maps to 502 UPSTREAM_ERROR', async () => {
    const failingFetch = (async () =>
      jsonResponse({ error: { message: 'exhausted' } }, 503)) as unknown as typeof fetch;
    const { app } = makeApp(failingFetch);
    const { status, body } = await execute(app, 'llm.chatCompletions', { prompt: 'hi' });
    expect(status).toBe(502);
    expect((body.error as Record<string, unknown>).code).toBe('UPSTREAM_ERROR');
  });
});

describe('orcarouter provider', () => {
  test('chatCompletions with provider=orcarouter calls OrcaRouter with its own key', async () => {
    const { app, calls } = makeApp();
    const { status, body } = await execute(app, 'llm.chatCompletions', {
      provider: 'orcarouter',
      prompt: 'hi',
      model: 'openai/gpt-5',
    });
    expect(status).toBe(200);
    expect((body.output as Record<string, unknown>).text).toBe('안녕하세요');
    expect(calls).toHaveLength(1);
    const call = calls[0] as RecordedCall;
    expect(call.url).toBe('http://orca.test/api/v1/chat/completions');
    expect((call.init.headers as Record<string, string>).Authorization).toBe(
      'Bearer orca-secret'
    );
  });

  test('unknown provider is a validation error without an upstream call', async () => {
    const { app, calls } = makeApp();
    const { status, body } = await execute(app, 'llm.chatCompletions', {
      provider: 'bogus',
      prompt: 'hi',
    });
    expect(status).toBe(400);
    expect((body.error as Record<string, unknown>).code).toBe('VALIDATION_ERROR');
    expect(calls).toHaveLength(0);
  });

  test('orcarouter without an API key is blocked with 503 CONFIG_MISSING', async () => {
    const calls: RecordedCall[] = [];
    const app = createApp({
      env: { ...testEnv, orcarouterApiKey: '' },
      fetchImpl: createFakeFetch(calls),
      webDistDir: 'C:\\nonexistent-api-gateway-dist',
    });
    const { status, body } = await execute(app, 'llm.chatCompletions', {
      provider: 'orcarouter',
      prompt: 'hi',
    });
    expect(status).toBe(503);
    expect((body.error as Record<string, unknown>).code).toBe('CONFIG_MISSING');
    expect(calls).toHaveLength(0);
  });

  test('GET /models?provider=orcarouter normalizes the OrcaRouter catalog', async () => {
    const { app, calls } = makeApp();
    const response = await app.handle(new Request('http://localhost/models?provider=orcarouter'));
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      total: number;
      data: Array<Record<string, unknown>>;
    };
    expect(body.total).toBe(1);
    expect(body.data[0]).toMatchObject({
      id: 'openai/gpt-5',
      provider: 'orcarouter',
      providerName: 'OrcaRouter',
      inputModalities: ['text', 'image'],
      outputModalities: ['text'],
      supportsTools: true,
      supportsReasoning: true,
      contextLength: 400000,
    });
    expect(calls.some((call) => call.url === 'http://orca.test/api/v1/models')).toBe(true);
  });

  test('GET /models?provider=all merges both catalogs and tags providers', async () => {
    const { app } = makeApp();
    const response = await app.handle(new Request('http://localhost/models?provider=all'));
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      total: number;
      data: Array<{ id: string; provider?: string }>;
    };
    expect(body.total).toBe(3);
    expect(body.data.map((model) => model.provider)).toEqual([
      'reportist',
      'reportist',
      'orcarouter',
    ]);
  });

  test('GET /models?provider=bogus is a validation error', async () => {
    const { app } = makeApp();
    const response = await app.handle(new Request('http://localhost/models?provider=bogus'));
    expect(response.status).toBe(400);
  });

  test('llm.models job with provider=orcarouter returns the OrcaRouter list', async () => {
    const { app, calls } = makeApp();
    const { status, body } = await execute(app, 'llm.models', { provider: 'orcarouter' });
    expect(status).toBe(200);
    const output = body.output as {
      total: number;
      data: Array<{ id: string; provider?: string }>;
    };
    expect(output.total).toBe(1);
    expect(output.data[0]).toMatchObject({ id: 'openai/gpt-5', provider: 'orcarouter' });
    expect(calls.some((call) => call.url === 'http://orca.test/api/v1/models')).toBe(true);
  });
});
