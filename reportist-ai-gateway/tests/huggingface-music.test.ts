// huggingface-music.test.ts - Hugging Face ZeroGPU 음악 생성(ACE-Music) 연동 검증
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { app } from '../src/app.ts';
import { env } from '../src/config/env.ts';
import { ProviderModelCatalog } from '../src/domain/models/ProviderModelCatalog.ts';
import {
  HUGGINGFACE_MUSIC_MODEL_ID,
  callHuggingFaceMusic,
  normalizeHuggingFaceMusicModel,
  parseSseBlock,
  validateMusicInput,
} from '../src/domain/music/HuggingFaceMusic.ts';
import { ProxyService, proxyService } from '../src/domain/proxy/ProxyService.ts';
import { authHeader } from './test-auth.ts';

const originalFetch = globalThis.fetch;
const originalSupabase = { url: env.supabaseUrl, key: env.supabaseServiceKey };

function req(path: string, init?: RequestInit): Promise<Response> {
  return app.handle(new Request(`http://localhost${path}`, init));
}

function sseResponse(blocks: string[]): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const block of blocks) controller.enqueue(encoder.encode(block));
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

const MP3_BYTES = new Uint8Array([0x49, 0x44, 0x33, 1, 2, 3]);

/** Space 응답 체인(제출 → SSE → mp3 다운로드)을 흉내 내는 fetch 구현을 만든다. */
function mockSpaceFetch(options?: {
  submit?: () => Response;
  stream?: () => Response;
  file?: () => Response;
  capture?: { calls?: Array<{ url: string; init?: RequestInit }> };
}) {
  return (async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    options?.capture?.calls?.push({ url, init });
    if (url.endsWith('/gradio_api/call/compose') && init?.method === 'POST') {
      return options?.submit
        ? options.submit()
        : new Response(JSON.stringify({ event_id: 'evt-123' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
    }
    if (url.includes('/gradio_api/call/compose/evt-123')) {
      return options?.stream
        ? options.stream()
        : sseResponse([
            'event: generating\ndata: null\n\n',
            `event: complete\ndata: ${JSON.stringify({
              mp3_url: '/gradio_api/file=/tmp/song.mp3',
              flac_url: '/gradio_api/file=/tmp/song.flac',
              status: 'Done',
            })}\n\n`,
          ]);
    }
    if (url.includes('/gradio_api/file=/tmp/song.mp3')) {
      return options?.file
        ? options.file()
        : new Response(MP3_BYTES, { status: 200, headers: { 'Content-Type': 'audio/mpeg' } });
    }
    return originalFetch(input as never, init);
  }) as unknown as typeof fetch;
}

describe('HuggingFaceMusic - 프로토콜 유틸', () => {
  test('parseSseBlock 은 event 와 data 를 분리한다', () => {
    expect(parseSseBlock('event: complete\ndata: {"mp3_url":"/x"}')).toEqual({
      event: 'complete',
      data: '{"mp3_url":"/x"}',
    });
    expect(parseSseBlock('event: error\ndata: line1\ndata: line2')).toEqual({
      event: 'error',
      data: 'line1\nline2',
    });
    expect(parseSseBlock(': heartbeat')).toBeNull();
  });

  test('validateMusicInput 은 빈 설명을 거부하고 길이를 10~240초로 보정한다', () => {
    expect(validateMusicInput('   ', undefined, 60).ok).toBe(false);
    const small = validateMusicInput('lo-fi', undefined, 1);
    expect(small).toEqual({ ok: true, seconds: 10 });
    const large = validateMusicInput('lo-fi', undefined, 999);
    expect(large).toEqual({ ok: true, seconds: 240 });
    expect(validateMusicInput('lo-fi', undefined, undefined)).toEqual({ ok: true, seconds: 60 });
    expect(validateMusicInput('a'.repeat(4000), 'b'.repeat(200), 60).ok).toBe(false);
  });

  test('normalizeHuggingFaceMusicModel 은 ACE-Music 별칭을 정식 ID로 맞추고 타 모델은 거부한다', () => {
    expect(normalizeHuggingFaceMusicModel(undefined)).toBe(HUGGINGFACE_MUSIC_MODEL_ID);
    expect(normalizeHuggingFaceMusicModel('ace-music-v1-flash')).toBe(HUGGINGFACE_MUSIC_MODEL_ID);
    expect(normalizeHuggingFaceMusicModel('ACE-Music/ACE-Music-V1-Flash')).toBe(
      HUGGINGFACE_MUSIC_MODEL_ID
    );
    expect(normalizeHuggingFaceMusicModel('other/model')).toBeNull();
  });

  test('callHuggingFaceMusic 은 HF 토큰을 Bearer 로 싣고 data 배열 프로토콜을 따른다', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const result = await callHuggingFaceMusic(
      'hf_test_token_12345678',
      { prompt: '잔잔한 피아노', lyrics: '[Verse] 안녕', seconds: 60, seed: 7 },
      { fetchImpl: mockSpaceFetch({ capture: { calls } }) }
    );
    expect(result.ok).toBe(true);
    expect(result.contentType).toBe('audio/mpeg');
    expect(new Uint8Array(result.audio ?? new ArrayBuffer(0))).toEqual(MP3_BYTES);
    expect(result.generationId).toBe('evt-123');
    expect(calls[0]?.url).toBe(
      'https://ace-music-ace-music-v1-flash.hf.space/gradio_api/call/compose'
    );
    expect((calls[0]?.init?.headers as Record<string, string>).Authorization).toBe(
      'Bearer hf_test_token_12345678'
    );
    const body = JSON.parse(String(calls[0]?.init?.body ?? '{}')) as { data: unknown[] };
    expect(body.data).toEqual(['잔잔한 피아노', '[Verse] 안녕', 60, 7, false, '']);
    expect((calls[1]?.init?.headers as Record<string, string>).Authorization).toBe(
      'Bearer hf_test_token_12345678'
    );
  });

  test('callHuggingFaceMusic 은 ZeroGPU 쿼터 초과 error 이벤트를 429 로 매핑한다', async () => {
    const result = await callHuggingFaceMusic(
      'hf_test_token_12345678',
      { prompt: 'lo-fi', seconds: 60 },
      {
        fetchImpl: mockSpaceFetch({
          stream: () =>
            sseResponse([
              'event: error\ndata: {"error":"You have exceeded your ZeroGPU runs limit. Authenticate with a Hugging Face token for more quota","title":"ZeroGPU quota exceeded"}\n\n',
            ]),
        }),
      }
    );
    expect(result.ok).toBe(false);
    expect(result.status).toBe(429);
    expect(result.errorBody).toContain('ZeroGPU');
  });

  test('callHuggingFaceMusic 은 422 검증 실패를 그대로 상태와 함께 돌려준다', async () => {
    const result = await callHuggingFaceMusic(
      'hf_test_token_12345678',
      { prompt: 'lo-fi', seconds: 60 },
      {
        fetchImpl: mockSpaceFetch({
          submit: () =>
            new Response(JSON.stringify({ detail: [{ msg: 'Field required' }] }), {
              status: 422,
              headers: { 'Content-Type': 'application/json' },
            }),
        }),
      }
    );
    expect(result.ok).toBe(false);
    expect(result.status).toBe(422);
  });
});

describe('ProviderModelCatalog - Hugging Face', () => {
  test('네트워크 조회 없이 ACE-Music 음악 모델 1개를 노출한다', async () => {
    let called = false;
    const catalog = new ProviderModelCatalog((async () => {
      called = true;
      return new Response('{}', { status: 200 });
    }) as unknown as typeof fetch);
    const models = await catalog.listModels('huggingface');
    expect(called).toBe(false);
    expect(models).toHaveLength(1);
    expect(models[0]).toMatchObject({
      id: HUGGINGFACE_MUSIC_MODEL_ID,
      outputModalities: ['music'],
      inputModalities: ['text'],
      isMusicGenerationModel: true,
    });
  });
});

describe('ProxyService.generateMusic', () => {
  test('성공 시 mp3 바이트와 메타데이터를 반환한다', async () => {
    const service = new ProxyService(undefined, [
      { provider: 'huggingface', keys: ['hf_music_key_12345678'] },
    ]);
    const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation(
      mockSpaceFetch() as unknown as typeof fetch
    );
    try {
      const result = await service.generateMusic({
        prompt: '잔잔한 어쿠스틱 기타',
        lyrics: 'hello hello',
        seconds: 45,
      });
      if ('error' in result) throw new Error(result.error.message);
      expect(result.contentType).toBe('audio/mpeg');
      expect(result.seconds).toBe(45);
      expect(result.model).toBe(HUGGINGFACE_MUSIC_MODEL_ID);
      expect(new Uint8Array(result.body)).toEqual(MP3_BYTES);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  test('쿼터 초과(429) 키는 일일 소진으로 막고 다음 키로 로테이션한다', async () => {
    const service = new ProxyService(undefined, [
      { provider: 'huggingface', keys: ['hf_music_key_first1111', 'hf_music_key_second222'] },
    ]);
    const authHeaders: string[] = [];
    const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (
      input: unknown,
      init?: RequestInit
    ) => {
      const url = String(input);
      if (url.endsWith('/gradio_api/call/compose') && init?.method === 'POST') {
        const auth = (init?.headers as Record<string, string>).Authorization;
        authHeaders.push(auth);
        return new Response(JSON.stringify({ event_id: auth?.endsWith('1111') ? 'quota' : 'ok' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/gradio_api/call/compose/quota')) {
        return sseResponse([
          'event: error\ndata: {"error":"You have exceeded your ZeroGPU runs limit."}\n\n',
        ]);
      }
      if (url.includes('/gradio_api/call/compose/ok')) {
        return sseResponse([
          `event: complete\ndata: ${JSON.stringify({ mp3_url: '/gradio_api/file=/tmp/ok.mp3' })}\n\n`,
        ]);
      }
      if (url.includes('/gradio_api/file=/tmp/ok.mp3')) {
        return new Response(MP3_BYTES, { status: 200, headers: { 'Content-Type': 'audio/mpeg' } });
      }
      return originalFetch(input as never, init);
    }) as unknown as typeof fetch);
    try {
      const result = await service.generateMusic({ prompt: '신나는 팝', seconds: 30 });
      if ('error' in result) throw new Error(result.error.message);
      expect(authHeaders).toEqual([
        'Bearer hf_music_key_first1111',
        'Bearer hf_music_key_second222',
      ]);
      expect(new Uint8Array(result.body)).toEqual(MP3_BYTES);

      // 쿼터 소진 키는 다음 요청에서 건너뛰고 바로 두 번째 키를 쓴다.
      const second = await service.generateMusic({ prompt: '신나는 팝', seconds: 30 });
      if ('error' in second) throw new Error(second.error.message);
      expect(authHeaders).toHaveLength(3);
      expect(authHeaders[2]).toBe('Bearer hf_music_key_second222');
    } finally {
      fetchSpy.mockRestore();
    }
  });

  test('설명이 비어 있으면 업스트림을 호출하지 않고 에러를 반환한다', async () => {
    const service = new ProxyService(undefined, [
      { provider: 'huggingface', keys: ['hf_music_key_12345678'] },
    ]);
    const fetchSpy = spyOn(globalThis, 'fetch');
    try {
      const result = await service.generateMusic({ prompt: '   ', seconds: 60 });
      expect('error' in result).toBe(true);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });

  test('Hugging Face 키가 없으면 등록 안내를 반환한다', async () => {
    const service = new ProxyService(undefined, []);
    const result = await service.generateMusic({ prompt: 'lo-fi', seconds: 60 });
    if (!('error' in result)) throw new Error('expected gateway error');
    expect(result.error.code).toBe('GATEWAY_MODEL_NOT_SUPPORTED');
    expect(result.error.message).toContain('Hugging Face API 키');
  });
});

describe('POST /v1/audio/music 라우트', () => {
  afterEach(() => {
    globalThis.fetch = originalFetch;
    env.supabaseUrl = originalSupabase.url;
    env.supabaseServiceKey = originalSupabase.key;
  });

  test('기본 응답은 audio/mpeg 바이트이고 메타 헤더를 싣는다', async () => {
    const spy = spyOn(proxyService, 'generateMusic').mockResolvedValue({
      contentType: 'audio/mpeg',
      body: MP3_BYTES.buffer.slice(0) as ArrayBuffer,
      model: HUGGINGFACE_MUSIC_MODEL_ID,
      seconds: 60,
      generationId: 'gen-music-1',
    });
    try {
      const response = await req('/v1/audio/music', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeader() },
        body: JSON.stringify({ prompt: '잔잔한 피아노' }),
      });
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toBe('audio/mpeg');
      expect(response.headers.get('x-music-model')).toBe(HUGGINGFACE_MUSIC_MODEL_ID);
      expect(response.headers.get('x-music-seconds')).toBe('60');
      expect(response.headers.get('x-generation-id')).toBe('gen-music-1');
      expect(new Uint8Array(await response.arrayBuffer())).toEqual(MP3_BYTES);
      expect(spy).toHaveBeenCalledWith({
        model: undefined,
        prompt: '잔잔한 피아노',
        lyrics: undefined,
        seconds: undefined,
        seed: undefined,
      });
    } finally {
      spy.mockRestore();
    }
  });

  test('response_format=json 이면 data URL JSON 을 반환한다', async () => {
    const spy = spyOn(proxyService, 'generateMusic').mockResolvedValue({
      contentType: 'audio/mpeg',
      body: MP3_BYTES.buffer.slice(0) as ArrayBuffer,
      model: HUGGINGFACE_MUSIC_MODEL_ID,
      seconds: 30,
    });
    try {
      const response = await req('/v1/audio/music', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeader() },
        body: JSON.stringify({ prompt: 'lo-fi', seconds: 30, response_format: 'json' }),
      });
      expect(response.status).toBe(200);
      const json = (await response.json()) as {
        object: string;
        seconds: number;
        data: Array<{ url: string }>;
      };
      expect(json.object).toBe('audio.music');
      expect(json.seconds).toBe(30);
      expect(json.data[0]?.url).toBe(
        `data:audio/mpeg;base64,${Buffer.from(MP3_BYTES).toString('base64')}`
      );
    } finally {
      spy.mockRestore();
    }
  });

  test('인증 없이 호출하면 401 이고, 모델 미지원 에러는 400 을 반환한다', async () => {
    const unauth = await req('/v1/audio/music', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'lo-fi' }),
    });
    expect(unauth.status).toBe(401);

    const spy = spyOn(proxyService, 'generateMusic').mockResolvedValue({
      error: {
        code: 'GATEWAY_MODEL_NOT_SUPPORTED',
        message: '지원하지 않는 음악 모델이에요.',
        type: 'gateway_error',
        attempts: [],
      },
    });
    try {
      const bad = await req('/v1/audio/music', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeader() },
        body: JSON.stringify({ prompt: 'lo-fi', model: 'other' }),
      });
      expect(bad.status).toBe(400);
      const json = (await bad.json()) as { error?: { code?: string } };
      expect(json.error?.code).toBe('GATEWAY_MODEL_NOT_SUPPORTED');
    } finally {
      spy.mockRestore();
    }
  });
});

describe('게이트웨이 관리 UI - Hugging Face 음악 테스트', () => {
  beforeEach(() => {
    env.supabaseUrl = '';
    env.supabaseServiceKey = '';
    globalThis.fetch = originalFetch;
  });

  afterEach(() => {
    env.supabaseUrl = originalSupabase.url;
    env.supabaseServiceKey = originalSupabase.key;
    globalThis.fetch = originalFetch;
  });

  test('GET /gateway 페이지에 Hugging Face 제공자·음악 옵션·음악 API 엔드포인트가 포함된다', async () => {
    const res = await req('/gateway');
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("{ id: 'huggingface', label: 'Hugging Face' }");
    expect(html).toContain('<option value="huggingface">Hugging Face</option>');
    expect(html).toContain('id="musicRow"');
    expect(html).toContain('id="musicSeconds"');
    expect(html).toContain('id="musicLyrics"');
    expect(html).toContain('function isMusicModel(m)');
    expect(html).toContain('function renderMusicOptions()');
    expect(html).toContain("'/v1/audio/music'");
    expect(html).toContain('function sendChat()');
    expect(html).toContain('musicOutput: isMusic');
  });

  test('GET /gateway/models?provider=huggingface 는 음악 모델 목록을 반환한다', async () => {
    const res = await req('/gateway/models?provider=huggingface', { headers: authHeader() });
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      provider: string;
      models: Array<{ id: string; outputModalities: string[] }>;
    };
    expect(json.provider).toBe('huggingface');
    expect(json.models).toHaveLength(1);
    expect(json.models[0]).toMatchObject({
      id: HUGGINGFACE_MUSIC_MODEL_ID,
      outputModalities: ['music'],
    });
  });

  test('POST /gateway/test 는 Hugging Face 키로 음악을 만들어 audio data URL 을 돌려준다', async () => {
    env.supabaseUrl = 'https://example.supabase.co';
    env.supabaseServiceKey = 'service-role-key';
    const spaceCalls: string[] = [];
    globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/rest/v1/gateway_api_keys')) {
        return new Response(
          JSON.stringify([
            {
              id: 'hf-key-1',
              provider: 'huggingface',
              alias: 'HF 음악 키',
              api_key: 'hf_music_test_token1234',
              key_hash: 'oken1234',
              enabled: true,
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('hf.space')) {
        spaceCalls.push(url);
        return mockSpaceFetch()(input as never, init);
      }
      return originalFetch(input as never, init);
    }) as unknown as typeof fetch;

    const res = await req('/gateway/test', {
      method: 'POST',
      headers: { ...authHeader(), 'content-type': 'application/json' },
      body: JSON.stringify({
        provider: 'huggingface',
        keyId: 'hf-key-1',
        model: HUGGINGFACE_MUSIC_MODEL_ID,
        messages: [{ role: 'user', content: '잔잔한 새벽 피아노' }],
        musicOutput: true,
        musicLyrics: '[Verse] 조용한 밤',
        musicSeconds: 60,
      }),
    });
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      audio?: string;
      model?: string;
      music?: { seconds: number; model: string };
    };
    expect(json.model).toBe(HUGGINGFACE_MUSIC_MODEL_ID);
    expect(json.music?.seconds).toBe(60);
    expect(json.audio).toBe(`data:audio/mpeg;base64,${Buffer.from(MP3_BYTES).toString('base64')}`);
    expect(spaceCalls.some((url) => url.endsWith('/gradio_api/call/compose'))).toBe(true);
  });

  test('POST /gateway/test 는 음악 모델을 Hugging Face 가 아닌 키로 보내면 400 으로 안내한다', async () => {
    env.supabaseUrl = 'https://example.supabase.co';
    env.supabaseServiceKey = 'service-role-key';
    globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/rest/v1/gateway_api_keys')) {
        return new Response(
          JSON.stringify([
            {
              id: 'or-key-1',
              provider: 'openrouter',
              alias: 'OR 키',
              api_key: 'or-test-key-12345678',
              key_hash: '12345678',
              enabled: true,
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return originalFetch(input as never, init);
    }) as unknown as typeof fetch;

    const res = await req('/gateway/test', {
      method: 'POST',
      headers: { ...authHeader(), 'content-type': 'application/json' },
      body: JSON.stringify({
        provider: 'openrouter',
        keyId: 'or-key-1',
        keyHash: '12345678',
        model: 'some/text-model',
        messages: [{ role: 'user', content: 'hi' }],
        musicOutput: true,
      }),
    });
    expect(res.status).toBe(400);
    const json = (await res.json()) as { error?: { message?: string } };
    expect(json.error?.message).toContain('Hugging Face 키');
  });

  test('응답에 huggingface 키 등록 여부가 포함된다', async () => {
    const res = await req('/health');
    expect(res.status).toBe(200);
    const json = (await res.json()) as { providers?: Record<string, boolean> };
    expect(json.providers).toHaveProperty('huggingface');
  });

  test('POST /gateway/keys 는 huggingface 제공자 키를 마스킹 없이 DB 에 저장한다', async () => {
    env.supabaseUrl = 'https://example.supabase.co';
    env.supabaseServiceKey = 'service-role-key';
    let storedBody: Record<string, unknown> = {};
    globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/rest/v1/gateway_api_keys') && init?.method === 'POST') {
        storedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        return new Response(
          JSON.stringify([
            {
              id: 'hf-1',
              provider: 'huggingface',
              alias: null,
              api_key: storedBody.api_key,
              key_hash: storedBody.key_hash,
              enabled: true,
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/rest/v1/gateway_api_keys')) {
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return originalFetch(input as never, init);
    }) as unknown as typeof fetch;

    const res = await req('/gateway/keys', {
      method: 'POST',
      headers: { ...authHeader(), 'content-type': 'application/json' },
      body: JSON.stringify({
        provider: 'huggingface',
        alias: '음악용 키',
        apiKey: 'hf_music_ui_key_12345678',
      }),
    });
    expect(res.status).toBe(200);
    expect(storedBody.provider).toBe('huggingface');
    expect(storedBody.api_key).toBe('hf_music_ui_key_12345678');
    const json = (await res.json()) as { masked?: string; hash?: string };
    expect(json.masked).toBe('hf_m…5678');
    expect(json.hash).toBe('12345678');
  });

  test('POST /gateway/test 음악 생성은 마지막 user 메시지만 설명으로 보낸다', async () => {
    env.supabaseUrl = 'https://example.supabase.co';
    env.supabaseServiceKey = 'service-role-key';
    let sentPrompt = '';
    globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/rest/v1/gateway_api_keys')) {
        return new Response(
          JSON.stringify([
            {
              id: 'hf-key-1',
              provider: 'huggingface',
              alias: 'HF 키',
              api_key: 'hf_music_test_token1234',
              key_hash: 'oken1234',
              enabled: true,
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.endsWith('/gradio_api/call/compose') && init?.method === 'POST') {
        const body = JSON.parse(String(init?.body ?? '{}')) as { data: string[] };
        sentPrompt = body.data[0] ?? '';
        return new Response(JSON.stringify({ event_id: 'evt-multi' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/gradio_api/call/compose/evt-multi')) {
        return sseResponse([
          `event: complete\ndata: ${JSON.stringify({ mp3_url: '/gradio_api/file=/tmp/multi.mp3' })}\n\n`,
        ]);
      }
      if (url.includes('/gradio_api/file=/tmp/multi.mp3')) {
        return new Response(MP3_BYTES, { status: 200, headers: { 'Content-Type': 'audio/mpeg' } });
      }
      return originalFetch(input as never, init);
    }) as unknown as typeof fetch;

    const res = await req('/gateway/test', {
      method: 'POST',
      headers: { ...authHeader(), 'content-type': 'application/json' },
      body: JSON.stringify({
        provider: 'huggingface',
        keyId: 'hf-key-1',
        model: HUGGINGFACE_MUSIC_MODEL_ID,
        messages: [
          { role: 'user', content: '첫 번째 곡 설명' },
          { role: 'assistant', content: '(음악을 만들었어요)' },
          { role: 'user', content: '두 번째 곡은 신나는 록으로' },
        ],
        musicOutput: true,
        musicSeconds: 30,
      }),
    });
    expect(res.status).toBe(200);
    expect(sentPrompt).toBe('두 번째 곡은 신나는 록으로');
  });
});
