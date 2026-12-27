// huggingface-music.test.ts - Hugging Face ZeroGPU 음악 생성(ACE-Music) 연동 검증
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { app } from '../src/app.ts';
import { env } from '../src/config/env.ts';
import { ProviderModelCatalog } from '../src/domain/models/ProviderModelCatalog.ts';
import {
  HUGGINGFACE_MUSIC_MODEL_ID,
  callHuggingFaceMusic,
  normalizeHuggingFaceMusicModel,
  parseComposeStatus,
  parseSseBlock,
  validateMusicInput,
} from '../src/domain/music/HuggingFaceMusic.ts';
import {
  HUGGINGFACE_ZEROGPU_QUOTA_URL,
  HuggingFaceQuotaCache,
  computeZeroGpuUsageDelta,
  estimateAceMusicReservedGpuSeconds,
  fetchHuggingFaceZeroGpuQuota,
  formatMusicLogDetail,
  huggingFaceQuotaCache,
  isFreeTierZeroGpuExhausted,
  parseZeroGpuQuotaPayload,
} from '../src/domain/music/HuggingFaceQuota.ts';
import { ProxyService, proxyService } from '../src/domain/proxy/ProxyService.ts';
import { requestLogService } from '../src/domain/request-log/RequestLogService.ts';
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

/** Space 응답 체인(제출 → SSE → mp3 다운로드)과 ZeroGPU 쿼터 조회를 흉내 내는 fetch 구현을 만든다. */
function mockSpaceFetch(options?: {
  submit?: () => Response;
  stream?: () => Response;
  file?: () => Response;
  quota?: (authHeaderValue: string) => Response;
  statusText?: string;
  capture?: { calls?: Array<{ url: string; init?: RequestInit }> };
}) {
  return (async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    options?.capture?.calls?.push({ url, init });
    if (url === HUGGINGFACE_ZEROGPU_QUOTA_URL) {
      const auth = (init?.headers as Record<string, string> | undefined)?.Authorization ?? '';
      if (options?.quota) return options.quota(auth);
      return new Response(
        JSON.stringify({
          base: 300,
          current: 240,
          resetsAt: '2026-12-28T00:00:00.000Z',
          overquotaUsed: 0,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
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
              status: options?.statusText ?? 'Done',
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

  test('parseComposeStatus 와 callHuggingFaceMusic 은 Space 완료 status 에서 실제 길이와 시드를 파싱한다', async () => {
    expect(parseComposeStatus('Done: 146 s, seed 28940123')).toEqual({
      actualSeconds: 146,
      seed: 28940123,
    });
    expect(parseComposeStatus('Done: 60.4 s, seed 7')).toEqual({ actualSeconds: 60, seed: 7 });
    expect(parseComposeStatus('Done')).toEqual({});
    expect(parseComposeStatus(null)).toEqual({});

    const result = await callHuggingFaceMusic(
      'hf_test_token_12345678',
      { prompt: 'lo-fi', seconds: 240 },
      { fetchImpl: mockSpaceFetch({ statusText: 'Done: 146 s, seed 99123' }) }
    );
    expect(result.ok).toBe(true);
    expect(result.actualSeconds).toBe(146);
    expect(result.seed).toBe(99123);
    expect(result.statusText).toBe('Done: 146 s, seed 99123');
  });
});

describe('HuggingFaceQuota - ZeroGPU 쿼터 조회·캐시·소모량 계산', () => {
  test('parseZeroGpuQuotaPayload 는 공식 필드와 스네이크케이스를 모두 해석한다', () => {
    const parsed = parseZeroGpuQuotaPayload(
      {
        base: 300,
        current: 218,
        resetsAt: '2026-12-28T00:00:00.000Z',
        overquotaUsed: 0,
      },
      '2026-12-27T13:00:00.000Z'
    );
    expect(parsed).toEqual({
      base: 300,
      remaining: 218,
      used: 82,
      resetsAt: '2026-12-28T00:00:00.000Z',
      overquotaUsed: 0,
      fetchedAt: '2026-12-27T13:00:00.000Z',
    });
    expect(
      parseZeroGpuQuotaPayload({
        base: 2400,
        remaining: 1800,
        resets_at: null,
        overquota_used: 12.5,
      })
    ).toMatchObject({
      base: 2400,
      remaining: 1800,
      used: 600,
      resetsAt: null,
      overquotaUsed: 12.5,
    });
    expect(parseZeroGpuQuotaPayload({ base: -1, current: 10 })).toBeNull();
    expect(parseZeroGpuQuotaPayload(null)).toBeNull();
  });

  test('computeZeroGpuUsageDelta 는 전·후 차이와 유료 초과분을 계산하고 리셋 직후에는 undefined 를 반환한다', () => {
    const before = parseZeroGpuQuotaPayload({
      base: 300,
      current: 250,
      resetsAt: '2026-12-28T00:00:00.000Z',
      overquotaUsed: 0,
    });
    const after = parseZeroGpuQuotaPayload({
      base: 300,
      current: 168,
      resetsAt: '2026-12-28T00:00:00.000Z',
      overquotaUsed: 0,
    });
    expect(computeZeroGpuUsageDelta(before, after)).toBe(82);

    const proBefore = parseZeroGpuQuotaPayload({
      base: 2400,
      current: 10,
      resetsAt: '2026-12-28T00:00:00.000Z',
      overquotaUsed: 0,
    });
    const proAfter = parseZeroGpuQuotaPayload({
      base: 2400,
      current: 0,
      resetsAt: '2026-12-28T00:00:00.000Z',
      overquotaUsed: 35,
    });
    expect(computeZeroGpuUsageDelta(proBefore, proAfter)).toBe(45);

    const resetAfter = parseZeroGpuQuotaPayload({
      base: 300,
      current: 280,
      resetsAt: '2026-12-29T00:00:00.000Z',
      overquotaUsed: 0,
    });
    expect(computeZeroGpuUsageDelta(before, resetAfter)).toBeUndefined();
  });

  test('보조 유틸(예약 시간 추정·무료 소진 판정·로그 상세 포맷)이 기대대로 동작한다', () => {
    expect(estimateAceMusicReservedGpuSeconds(60)).toBe(43);
    expect(estimateAceMusicReservedGpuSeconds(240)).toBe(97);
    const freeZero = parseZeroGpuQuotaPayload({ base: 300, current: 0, overquotaUsed: 0 });
    const proZero = parseZeroGpuQuotaPayload({ base: 2400, current: 0, overquotaUsed: 0 });
    expect(freeZero ? isFreeTierZeroGpuExhausted(freeZero) : false).toBe(true);
    expect(proZero ? isFreeTierZeroGpuExhausted(proZero) : true).toBe(false);
    expect(
      formatMusicLogDetail({
        requestedSeconds: 240,
        actualSeconds: 146,
        gpuUsedSeconds: 82,
        gpuRemainingSeconds: 218,
        gpuBaseSeconds: 300,
        seed: 7,
      })
    ).toBe('요청 240초 · 실제 146초 · GPU 82초 사용 · 남은 218/300초 · seed 7');
  });

  test('fetchHuggingFaceZeroGpuQuota 와 HuggingFaceQuotaCache 는 Bearer 인증과 TTL 캐시·강제 갱신을 처리한다', async () => {
    let callCount = 0;
    let remaining = 260;
    const mockFetch = (async (input: unknown, init?: RequestInit) => {
      callCount += 1;
      expect(String(input)).toBe(HUGGINGFACE_ZEROGPU_QUOTA_URL);
      expect((init?.headers as Record<string, string>).Authorization).toBe(
        'Bearer hf_quota_token_1'
      );
      return new Response(
        JSON.stringify({ base: 300, current: remaining, resetsAt: null, overquotaUsed: 0 }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as unknown as typeof fetch;

    const direct = await fetchHuggingFaceZeroGpuQuota('hf_quota_token_1', { fetchImpl: mockFetch });
    expect(direct.ok).toBe(true);
    if (direct.ok) expect(direct.quota.remaining).toBe(260);

    const cache = new HuggingFaceQuotaCache();
    const first = await cache.get('hf_quota_token_1', { fetchImpl: mockFetch, ttlMs: 60_000 });
    remaining = 180;
    const cached = await cache.get('hf_quota_token_1', { fetchImpl: mockFetch, ttlMs: 60_000 });
    expect(first.ok && first.quota.remaining).toBe(260);
    expect(cached.ok && cached.quota.remaining).toBe(260);
    expect(callCount).toBe(2); // direct 1회 + cache miss 1회

    const refreshed = await cache.get('hf_quota_token_1', {
      fetchImpl: mockFetch,
      forceRefresh: true,
    });
    expect(refreshed.ok && refreshed.quota.remaining).toBe(180);
    expect(callCount).toBe(3);
  });
});

describe('ProviderModelCatalog - Hugging Face', () => {
  test('네트워크 조회 없이 ACE-Music 음악·LTX-2.3 영상 모델을 노출한다', async () => {
    let called = false;
    const catalog = new ProviderModelCatalog((async () => {
      called = true;
      return new Response('{}', { status: 200 });
    }) as unknown as typeof fetch);
    const models = await catalog.listModels('huggingface');
    expect(called).toBe(false);
    expect(models).toHaveLength(2);
    expect(models[0]).toMatchObject({
      id: HUGGINGFACE_MUSIC_MODEL_ID,
      outputModalities: ['music'],
      inputModalities: ['text'],
      isMusicGenerationModel: true,
    });
    expect(models[1]).toMatchObject({
      outputModalities: ['video'],
      inputModalities: ['text', 'image'],
      isVideoGenerationModel: true,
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
      if (url === HUGGINGFACE_ZEROGPU_QUOTA_URL) {
        const auth = (init?.headers as Record<string, string>).Authorization;
        // 첫 번째 키가 실패한 뒤 재조회할 때 0초 소진으로 내려 일일 소진 처리되게 한다.
        const firstHit = authHeaders.includes('Bearer hf_music_key_first1111');
        const current = auth?.endsWith('1111') ? (firstHit ? 0 : 250) : 200;
        return new Response(
          JSON.stringify({
            base: 300,
            current,
            resetsAt: '2026-12-28T00:00:00.000Z',
            overquotaUsed: 0,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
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

  test('여러 HF 키 중 ZeroGPU 잔여 시간이 가장 긴 키를 우선 선택하고 GPU 소모량·실제 길이를 기록한다', async () => {
    const service = new ProxyService(undefined, [
      {
        provider: 'huggingface',
        keys: ['hf_music_key_low00001', 'hf_music_key_max00002', 'hf_music_key_mid00003'],
      },
    ]);
    const remainingByKey: Record<string, number> = {
      'Bearer hf_music_key_low00001': 90,
      'Bearer hf_music_key_max00002': 280,
      'Bearer hf_music_key_mid00003': 160,
    };
    const composeAuths: string[] = [];
    const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (
      input: unknown,
      init?: RequestInit
    ) => {
      const url = String(input);
      const auth = (init?.headers as Record<string, string> | undefined)?.Authorization ?? '';
      if (url === HUGGINGFACE_ZEROGPU_QUOTA_URL) {
        return new Response(
          JSON.stringify({
            base: 300,
            current: remainingByKey[auth] ?? 0,
            resetsAt: '2026-12-28T00:00:00.000Z',
            overquotaUsed: 0,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.endsWith('/gradio_api/call/compose') && init?.method === 'POST') {
        composeAuths.push(auth);
        // 선택된 키에서 70초 차감됐다고 가정
        remainingByKey[auth] = Math.max(0, (remainingByKey[auth] ?? 0) - 70);
        return new Response(JSON.stringify({ event_id: 'evt-best' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/gradio_api/call/compose/evt-best')) {
        return sseResponse([
          `event: complete\ndata: ${JSON.stringify({
            mp3_url: '/gradio_api/file=/tmp/best.mp3',
            status: 'Done: 146 s, seed 4242',
          })}\n\n`,
        ]);
      }
      if (url.includes('/gradio_api/file=/tmp/best.mp3')) {
        return new Response(MP3_BYTES, { status: 200, headers: { 'Content-Type': 'audio/mpeg' } });
      }
      return originalFetch(input as never, init);
    }) as unknown as typeof fetch);

    try {
      const result = await service.generateMusic({ prompt: 'chill lo-fi hip hop', seconds: 240 });
      if ('error' in result) throw new Error(result.error.message);
      expect(composeAuths).toEqual(['Bearer hf_music_key_max00002']);
      expect(result.requestedSeconds).toBe(240);
      expect(result.actualSeconds).toBe(146);
      expect(result.seconds).toBe(146);
      expect(result.seed).toBe(4242);
      expect(result.gpuUsage).toMatchObject({
        usedSeconds: 70,
        remainingSeconds: 210,
        baseSeconds: 300,
        keyHash: 'max00002',
      });
      const latestLog = requestLogService.listRecent(1)[0];
      expect(latestLog?.provider).toBe('huggingface');
      expect(latestLog?.detail).toContain(
        '요청 240초 · 실제 146초 · GPU 70초 사용 · 남은 210/300초'
      );
    } finally {
      fetchSpy.mockRestore();
    }
  });

  test('무료 쿼터가 0초인 키는 Space 호출 전에 건너뛰고, 쿼터 API 실패 시 기존 순서로 폴백한다', async () => {
    const service = new ProxyService(undefined, [
      {
        provider: 'huggingface',
        keys: ['hf_music_key_zero0001', 'hf_music_key_live0002'],
      },
    ]);
    const composeAuths: string[] = [];
    let failQuota = false;
    const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (
      input: unknown,
      init?: RequestInit
    ) => {
      const url = String(input);
      const auth = (init?.headers as Record<string, string> | undefined)?.Authorization ?? '';
      if (url === HUGGINGFACE_ZEROGPU_QUOTA_URL) {
        if (failQuota) {
          return new Response(JSON.stringify({ error: 'temporary failure' }), { status: 500 });
        }
        const current = auth.endsWith('zero0001') ? 0 : 190;
        return new Response(
          JSON.stringify({
            base: 300,
            current,
            resetsAt: '2026-12-28T00:00:00.000Z',
            overquotaUsed: 0,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.endsWith('/gradio_api/call/compose') && init?.method === 'POST') {
        composeAuths.push(auth);
        return new Response(JSON.stringify({ event_id: 'evt-live' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/gradio_api/call/compose/evt-live')) {
        return sseResponse([
          `event: complete\ndata: ${JSON.stringify({
            mp3_url: '/gradio_api/file=/tmp/live.mp3',
            status: 'Done: 60 s, seed 1',
          })}\n\n`,
        ]);
      }
      if (url.includes('/gradio_api/file=/tmp/live.mp3')) {
        return new Response(MP3_BYTES, { status: 200, headers: { 'Content-Type': 'audio/mpeg' } });
      }
      return originalFetch(input as never, init);
    }) as unknown as typeof fetch);

    try {
      const first = await service.generateMusic({ prompt: 'ambient', seconds: 60 });
      if ('error' in first) throw new Error(first.error.message);
      expect(composeAuths).toEqual(['Bearer hf_music_key_live0002']);

      // 쿼터 API가 일시 실패해도 기존 키로 폴백해 성공한다.
      failQuota = true;
      const fallbackService = new ProxyService(undefined, [
        { provider: 'huggingface', keys: ['hf_music_key_fb000001'] },
      ]);
      const second = await fallbackService.generateMusic({ prompt: 'ambient', seconds: 60 });
      if ('error' in second) throw new Error(second.error.message);
      expect(composeAuths[1]).toBe('Bearer hf_music_key_fb000001');
    } finally {
      fetchSpy.mockRestore();
    }
  });
});

describe('POST /v1/audio/music 라우트', () => {
  afterEach(() => {
    globalThis.fetch = originalFetch;
    env.supabaseUrl = originalSupabase.url;
    env.supabaseServiceKey = originalSupabase.key;
  });

  test('기본 응답은 audio/mpeg 바이트이고 메타·ZeroGPU 헤더를 싣는다', async () => {
    const spy = spyOn(proxyService, 'generateMusic').mockResolvedValue({
      contentType: 'audio/mpeg',
      body: MP3_BYTES.buffer.slice(0) as ArrayBuffer,
      model: HUGGINGFACE_MUSIC_MODEL_ID,
      seconds: 146,
      requestedSeconds: 240,
      actualSeconds: 146,
      seed: 777,
      generationId: 'gen-music-1',
      gpuUsage: {
        usedSeconds: 82,
        remainingSeconds: 218,
        baseSeconds: 300,
        resetsAt: '2026-12-28T00:00:00.000Z',
        overquotaUsedSeconds: 0,
        keyHash: 'abcd1234',
        keyAlias: '메인 키',
      },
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
      expect(response.headers.get('x-music-seconds')).toBe('146');
      expect(response.headers.get('x-music-requested-seconds')).toBe('240');
      expect(response.headers.get('x-music-actual-seconds')).toBe('146');
      expect(response.headers.get('x-music-seed')).toBe('777');
      expect(response.headers.get('x-music-key-hash')).toBe('abcd1234');
      expect(response.headers.get('x-zerogpu-used-seconds')).toBe('82');
      expect(response.headers.get('x-zerogpu-remaining-seconds')).toBe('218');
      expect(response.headers.get('x-zerogpu-base-seconds')).toBe('300');
      expect(response.headers.get('x-zerogpu-resets-at')).toBe('2026-12-28T00:00:00.000Z');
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

  test('response_format=json 이면 data URL·실제 길이·gpu_usage JSON 을 반환한다', async () => {
    const spy = spyOn(proxyService, 'generateMusic').mockResolvedValue({
      contentType: 'audio/mpeg',
      body: MP3_BYTES.buffer.slice(0) as ArrayBuffer,
      model: HUGGINGFACE_MUSIC_MODEL_ID,
      seconds: 30,
      requestedSeconds: 60,
      actualSeconds: 30,
      seed: 12,
      gpuUsage: {
        usedSeconds: 34,
        remainingSeconds: 266,
        baseSeconds: 300,
        resetsAt: '2026-12-28T00:00:00.000Z',
        overquotaUsedSeconds: 0,
        keyHash: 'abcd1234',
        keyAlias: 'HF 키',
      },
    });
    try {
      const response = await req('/v1/audio/music', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeader() },
        body: JSON.stringify({ prompt: 'lo-fi', seconds: 60, response_format: 'json' }),
      });
      expect(response.status).toBe(200);
      const json = (await response.json()) as {
        object: string;
        seconds: number;
        requested_seconds: number;
        actual_seconds: number;
        seed: number;
        gpu_usage: { used_seconds: number; remaining_seconds: number; key_hash: string };
        data: Array<{ url: string }>;
      };
      expect(json.object).toBe('audio.music');
      expect(json.seconds).toBe(30);
      expect(json.requested_seconds).toBe(60);
      expect(json.actual_seconds).toBe(30);
      expect(json.seed).toBe(12);
      expect(json.gpu_usage).toMatchObject({
        used_seconds: 34,
        remaining_seconds: 266,
        key_hash: 'abcd1234',
      });
      expect(json.data[0]?.url).toBe(
        `data:audio/mpeg;base64,${Buffer.from(MP3_BYTES).toString('base64')}`
      );
    } finally {
      spy.mockRestore();
    }
  });

  test('GET /v1/audio/music/quota 는 인증이 필요하고 키별 ZeroGPU 잔여량 요약을 반환한다', async () => {
    const unauth = await req('/v1/audio/music/quota');
    expect(unauth.status).toBe(401);

    const spy = spyOn(proxyService, 'getHuggingFaceQuotaSummary').mockResolvedValue({
      totalBaseSeconds: 600,
      totalRemainingSeconds: 450,
      totalUsedSeconds: 150,
      totalOverquotaUsedSeconds: 0,
      keyCount: 2,
      queriedOkCount: 2,
      availableKeyCount: 2,
      exhaustedKeyCount: 0,
      bestKeyHash: 'key22222',
      fetchedAt: '2026-12-27T14:00:00.000Z',
      keys: [
        {
          alias: '키1',
          masked: 'hf_1…1111',
          hash: 'key11111',
          enabled: true,
          ok: true,
          baseSeconds: 300,
          remainingSeconds: 170,
          usedSeconds: 130,
          overquotaUsedSeconds: 0,
          resetsAt: '2026-12-28T00:00:00.000Z',
          fetchedAt: '2026-12-27T14:00:00.000Z',
          error: null,
          locallyBlocked: false,
          activeRequests: 0,
          selectedNext: false,
        },
        {
          alias: '키2',
          masked: 'hf_2…2222',
          hash: 'key22222',
          enabled: true,
          ok: true,
          baseSeconds: 300,
          remainingSeconds: 280,
          usedSeconds: 20,
          overquotaUsedSeconds: 0,
          resetsAt: '2026-12-28T00:00:00.000Z',
          fetchedAt: '2026-12-27T14:00:00.000Z',
          error: null,
          locallyBlocked: false,
          activeRequests: 0,
          selectedNext: true,
        },
      ],
    });
    try {
      const res = await req('/v1/audio/music/quota?refresh=1', { headers: authHeader() });
      expect(res.status).toBe(200);
      expect(spy).toHaveBeenCalledWith({ forceRefresh: true });
      const json = (await res.json()) as {
        object: string;
        total_remaining_seconds: number;
        best_key_hash: string;
        keys: Array<{ key_hash: string; selected_next: boolean; remaining_seconds: number }>;
      };
      expect(json.object).toBe('audio.music.quota');
      expect(json.total_remaining_seconds).toBe(450);
      expect(json.best_key_hash).toBe('key22222');
      expect(json.keys[1]).toMatchObject({
        key_hash: 'key22222',
        selected_next: true,
        remaining_seconds: 280,
      });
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
    huggingFaceQuotaCache.clear();
  });

  afterEach(() => {
    env.supabaseUrl = originalSupabase.url;
    env.supabaseServiceKey = originalSupabase.key;
    globalThis.fetch = originalFetch;
    huggingFaceQuotaCache.clear();
  });

  test('GET /gateway 페이지에 Hugging Face 제공자·음악 옵션·ZeroGPU 쿼터 UI·유효한 JS 가 포함된다', async () => {
    const res = await req('/gateway');
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("{ id: 'huggingface', label: 'Hugging Face' }");
    expect(html).toContain('<option value="huggingface">Hugging Face</option>');
    expect(html).toContain('id="hfQuotaRow"');
    expect(html).toContain('id="musicRow"');
    expect(html).toContain('id="musicSeconds"');
    expect(html).toContain('id="musicLyrics"');
    expect(html).toContain('function isMusicModel(m)');
    expect(html).toContain('function renderMusicOptions()');
    expect(html).toContain('function renderHfQuotaRow()');
    expect(html).toContain('function loadHfQuotas(forceRefresh)');
    expect(html).toContain("'/v1/audio/music'");
    expect(html).toContain("'/v1/audio/music/quota'");
    expect(html).toContain('function sendChat()');
    expect(html).toContain('musicOutput: isMusic');
    // 인라인 <script> 문법 오류가 없는지 파싱으로 검증한다.
    const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
    expect(scriptMatch?.[1]).toBeTruthy();
    expect(() => new Function(scriptMatch?.[1] ?? '')).not.toThrow();
  });

  test('GET /gateway/huggingface/quota 는 시크릿 없이도 키 원문 없이 잔여 GPU 요약을 돌려준다', async () => {
    env.supabaseUrl = 'https://example.supabase.co';
    env.supabaseServiceKey = 'service-role-key';
    globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/rest/v1/gateway_api_keys')) {
        return new Response(
          JSON.stringify([
            {
              id: 'hf-1',
              provider: 'huggingface',
              alias: '키 A',
              api_key: 'hf_secret_alpha_1111',
              key_hash: 'pha_1111',
              enabled: true,
            },
            {
              id: 'hf-2',
              provider: 'huggingface',
              alias: '키 B',
              api_key: 'hf_secret_bravo_2222',
              key_hash: 'avo_2222',
              enabled: true,
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url === HUGGINGFACE_ZEROGPU_QUOTA_URL) {
        const auth = (init?.headers as Record<string, string> | undefined)?.Authorization ?? '';
        const current = auth.endsWith('2222') ? 275 : 120;
        return new Response(
          JSON.stringify({
            base: 300,
            current,
            resetsAt: '2026-12-28T00:00:00.000Z',
            overquotaUsed: 0,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return originalFetch(input as never, init);
    }) as unknown as typeof fetch;

    const res = await req('/gateway/huggingface/quota');
    expect(res.status).toBe(200);
    const rawText = await res.text();
    expect(rawText).not.toContain('hf_secret_alpha_1111');
    expect(rawText).not.toContain('hf_secret_bravo_2222');
    const json = JSON.parse(rawText) as {
      totalBaseSeconds: number;
      totalRemainingSeconds: number;
      bestKeyHash: string;
      keys: Array<{ hash: string; remainingSeconds: number; selectedNext: boolean }>;
    };
    expect(json.totalBaseSeconds).toBe(600);
    expect(json.totalRemainingSeconds).toBe(395);
    expect(json.bestKeyHash).toBe('avo_2222');
    expect(json.keys.find((k) => k.hash === 'avo_2222')?.selectedNext).toBe(true);

    // 잘못된 시크릿은 401 로 차단된다.
    const bad = await req('/gateway/huggingface/quota', {
      headers: { Authorization: 'Bearer wrong-secret' },
    });
    expect(bad.status).toBe(401);
  });

  test('GET /gateway/models?provider=huggingface 는 음악·영상 모델 목록을 반환한다', async () => {
    const res = await req('/gateway/models?provider=huggingface', { headers: authHeader() });
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      provider: string;
      models: Array<{ id: string; outputModalities: string[] }>;
    };
    expect(json.provider).toBe('huggingface');
    expect(json.models).toHaveLength(2);
    expect(json.models[0]).toMatchObject({
      id: HUGGINGFACE_MUSIC_MODEL_ID,
      outputModalities: ['music'],
    });
    expect(json.models[1]?.outputModalities).toEqual(['video']);
  });

  test('POST /gateway/test 는 Hugging Face 키로 음악을 만들어 audio data URL·실제 길이·GPU 사용량을 돌려준다', async () => {
    env.supabaseUrl = 'https://example.supabase.co';
    env.supabaseServiceKey = 'service-role-key';
    const spaceCalls: string[] = [];
    let quotaCalls = 0;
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
      if (url === HUGGINGFACE_ZEROGPU_QUOTA_URL) {
        quotaCalls += 1;
        return new Response(
          JSON.stringify({
            base: 300,
            current: quotaCalls === 1 ? 260 : 192,
            resetsAt: '2026-12-28T00:00:00.000Z',
            overquotaUsed: 0,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('hf.space')) {
        spaceCalls.push(url);
        return mockSpaceFetch({ statusText: 'Done: 146 s, seed 55' })(input as never, init);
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
        musicSeconds: 240,
      }),
    });
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      audio?: string;
      model?: string;
      music?: {
        seconds: number;
        requestedSeconds: number;
        actualSeconds: number;
        seed: number;
        model: string;
        gpuUsage: { usedSeconds: number; remainingSeconds: number; baseSeconds: number };
      };
    };
    expect(json.model).toBe(HUGGINGFACE_MUSIC_MODEL_ID);
    expect(json.music?.seconds).toBe(146);
    expect(json.music?.requestedSeconds).toBe(240);
    expect(json.music?.actualSeconds).toBe(146);
    expect(json.music?.seed).toBe(55);
    expect(json.music?.gpuUsage).toMatchObject({
      usedSeconds: 68,
      remainingSeconds: 192,
      baseSeconds: 300,
    });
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
      if (url === HUGGINGFACE_ZEROGPU_QUOTA_URL) {
        return new Response(
          JSON.stringify({
            base: 300,
            current: 240,
            resetsAt: '2026-12-28T00:00:00.000Z',
            overquotaUsed: 0,
          }),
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
