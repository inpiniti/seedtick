// huggingface-video.test.ts - Hugging Face ZeroGPU 영상 생성(Lightricks LTX-2.3 Distilled 22B · 1× 저차감) 검증
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { app } from '../src/app.ts';
import { env } from '../src/config/env.ts';
import { ProviderModelCatalog } from '../src/domain/models/ProviderModelCatalog.ts';
import {
  HUGGINGFACE_ZEROGPU_QUOTA_URL,
  formatVideoLogDetail,
  huggingFaceQuotaCache,
} from '../src/domain/music/HuggingFaceQuota.ts';
import { ProxyService, proxyService } from '../src/domain/proxy/ProxyService.ts';
import { requestLogService } from '../src/domain/request-log/RequestLogService.ts';
import {
  HUGGINGFACE_VIDEO_DEFAULT_SECONDS,
  HUGGINGFACE_VIDEO_FLF_SPACE_BASE_URL,
  HUGGINGFACE_VIDEO_MODEL_ID,
  callHuggingFaceVideo,
  extractVideoResult,
  normalizeHuggingFaceVideoModel,
  resolveVideoDimensions,
  validateVideoInput,
} from '../src/domain/video/HuggingFaceVideo.ts';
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

// 최소한의 MP4 ftyp 헤더 시그니처 바이트
const MP4_BYTES = new Uint8Array([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70]);
// 1x1 PNG data URL
const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7Z0S8AAAAASUVORK5CYII=';

function mockVideoSpaceFetch(options?: {
  upload?: () => Response;
  submit?: (init?: RequestInit) => Response;
  stream?: () => Response;
  file?: () => Response;
  quota?: (authHeaderValue: string) => Response;
  seed?: number;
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
          current: 260,
          resetsAt: '2026-12-28T00:00:00.000Z',
          overquotaUsed: 0,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.endsWith('/gradio_api/upload') && init?.method === 'POST') {
      return options?.upload
        ? options.upload()
        : new Response(JSON.stringify(['/tmp/gradio/abc123/input.png']), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
    }
    if (url.endsWith('/gradio_api/call/generate_video') && init?.method === 'POST') {
      return options?.submit
        ? options.submit(init)
        : new Response(JSON.stringify({ event_id: 'vid-evt-001' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
    }
    if (url.includes('/gradio_api/call/generate_video/vid-evt-001')) {
      return options?.stream
        ? options.stream()
        : sseResponse([
            'event: generating\ndata: null\n\n',
            `event: complete\ndata: ${JSON.stringify([
              {
                path: '/tmp/ltx_out.mp4',
                url: 'https://lightricks-ltx-2-3.hf.space/gradio_api/file=/tmp/ltx_out.mp4',
                mime_type: 'video/mp4',
                meta: { _type: 'gradio.FileData' },
              },
              options?.seed ?? 777123,
            ])}\n\n`,
          ]);
    }
    if (url.includes('/gradio_api/file=/tmp/ltx_out.mp4')) {
      return options?.file
        ? options.file()
        : new Response(MP4_BYTES, { status: 200, headers: { 'Content-Type': 'video/mp4' } });
    }
    return originalFetch(input as never, init);
  }) as unknown as typeof fetch;
}

describe('HuggingFaceVideo - 프로토콜·검증 유틸', () => {
  test('normalizeHuggingFaceVideoModel 은 LTX-2.3 별칭을 정식 ID로 맞추고 타 모델은 거부한다', () => {
    expect(normalizeHuggingFaceVideoModel(undefined)).toBe(HUGGINGFACE_VIDEO_MODEL_ID);
    expect(normalizeHuggingFaceVideoModel('')).toBe(HUGGINGFACE_VIDEO_MODEL_ID);
    expect(normalizeHuggingFaceVideoModel('ltx-2.3-distilled')).toBe(HUGGINGFACE_VIDEO_MODEL_ID);
    expect(normalizeHuggingFaceVideoModel('Lightricks/LTX-2-3')).toBe(HUGGINGFACE_VIDEO_MODEL_ID);
    expect(normalizeHuggingFaceVideoModel('huggingface/ltx-2.3-distilled')).toBe(
      HUGGINGFACE_VIDEO_MODEL_ID
    );
    expect(normalizeHuggingFaceVideoModel('huggingface/ace-music-v1-flash')).toBeNull();
    expect(normalizeHuggingFaceVideoModel('unknown/video')).toBeNull();
  });

  test('resolveVideoDimensions 는 기본 standard(저차감)과 high 프리셋 및 64배수 보정을 처리한다', () => {
    expect(resolveVideoDimensions({})).toEqual({
      aspectRatio: '16:9',
      quality: 'standard',
      width: 768,
      height: 512,
    });
    expect(resolveVideoDimensions({ aspectRatio: '9:16', quality: 'standard' })).toEqual({
      aspectRatio: '9:16',
      quality: 'standard',
      width: 512,
      height: 768,
    });
    expect(resolveVideoDimensions({ aspectRatio: '16:9', quality: 'high' })).toEqual({
      aspectRatio: '16:9',
      quality: 'high',
      width: 1536,
      height: 1024,
    });
    expect(resolveVideoDimensions({ width: 700, height: 500 })).toEqual({
      aspectRatio: '16:9',
      quality: 'standard',
      width: 704,
      height: 512,
    });
  });

  test('validateVideoInput 은 빈 프롬프트·잘못된 이미지·이미지 없는 loop를 거부하고 길이를 1~10초로 보정한다', () => {
    expect(validateVideoInput({ prompt: '   ' }).ok).toBe(false);
    expect(validateVideoInput({ prompt: 'a'.repeat(2001) }).ok).toBe(false);
    expect(validateVideoInput({ prompt: '해변 파도', image: 'not-a-valid-image' }).ok).toBe(false);
    expect(validateVideoInput({ prompt: '무한 루프', loop: true }).ok).toBe(false);

    const low = validateVideoInput({ prompt: '숲속 아침 햇살', seconds: 0.2 });
    expect(low.ok).toBe(true);
    if (low.ok) {
      expect(low.value.seconds).toBe(1);
      expect(low.value.mode).toBe('t2v');
      expect(low.value.loop).toBe(false);
      expect(low.value.width).toBe(768);
      expect(low.value.height).toBe(512);
    }

    const high = validateVideoInput({
      prompt: '도시 야경 타임랩스',
      seconds: 99,
      aspectRatio: '9:16',
      quality: 'high',
      image: TINY_PNG_DATA_URL,
    });
    expect(high.ok).toBe(true);
    if (high.ok) {
      expect(high.value.seconds).toBe(10);
      expect(high.value.mode).toBe('i2v');
      expect(high.value.width).toBe(1024);
      expect(high.value.height).toBe(1536);
    }

    const loopValidated = validateVideoInput({
      prompt: '곰돌이가 제자리에서 손 흔들기',
      seconds: 5,
      image: TINY_PNG_DATA_URL,
      loop: true,
    });
    expect(loopValidated.ok).toBe(true);
    if (loopValidated.ok) {
      expect(loopValidated.value.mode).toBe('loop');
      expect(loopValidated.value.loop).toBe(true);
      expect(loopValidated.value.lastImage).toBe(TINY_PNG_DATA_URL);
    }
  });

  test('extractVideoResult 는 FileData·중첩 video 객체·null 오류 응답을 구분한다', () => {
    expect(
      extractVideoResult(
        JSON.stringify([{ url: 'https://x.hf.space/gradio_api/file=/tmp/a.mp4' }, 42])
      )
    ).toEqual({ videoUrl: 'https://x.hf.space/gradio_api/file=/tmp/a.mp4', seed: 42 });

    expect(
      extractVideoResult(JSON.stringify([{ video: { path: '/tmp/nested.mp4' } }, 99]))
    ).toEqual({ videoUrl: '/tmp/nested.mp4', seed: 99 });

    expect(extractVideoResult(JSON.stringify([null, 123]))).toEqual({
      videoUrl: '',
      seed: 123,
    });
  });

  test('formatVideoLogDetail 은 길이·해상도·방식·GPU 소모량·시드를 요약한다', () => {
    expect(
      formatVideoLogDetail({
        seconds: 3,
        width: 768,
        height: 512,
        mode: 't2v',
        gpuUsedSeconds: 24.5,
        gpuRemainingSeconds: 275.5,
        gpuBaseSeconds: 300,
        seed: 777,
      })
    ).toBe('길이 3초 · 768×512 · T2V · GPU 24.5초 사용 · 남은 275.5/300초 · seed 777');
  });
});

describe('callHuggingFaceVideo - Gradio SSE 호출', () => {
  test('T2V 성공 시 정확한 인자 순서([null, prompt, duration, enhance, seed, randomize, height, width])로 호출하고 MP4를 돌려준다', async () => {
    const capture: { calls: Array<{ url: string; init?: RequestInit }> } = { calls: [] };
    const result = await callHuggingFaceVideo(
      'hf_video_token_1234',
      {
        prompt: 'A red fox walking in snow',
        seconds: 3,
        width: 768,
        height: 512,
        enhancePrompt: false,
      },
      { fetchImpl: mockVideoSpaceFetch({ capture, seed: 888999 }) }
    );

    expect(result.ok).toBe(true);
    expect(result.contentType).toBe('video/mp4');
    expect(result.seed).toBe(888999);
    expect(result.generationId).toBe('vid-evt-001');
    expect(result.video).toBeDefined();
    if (result.video) expect(new Uint8Array(result.video)).toEqual(MP4_BYTES);

    const submitCall = capture.calls.find((c) => c.url.endsWith('/gradio_api/call/generate_video'));
    expect(submitCall).toBeDefined();
    expect((submitCall?.init?.headers as Record<string, string>)?.Authorization).toBe(
      'Bearer hf_video_token_1234'
    );
    const body = JSON.parse(String(submitCall?.init?.body)) as { data: unknown[] };
    // Lightricks/LTX-2-3 app.py 순서: height([6]) -> width([7])
    expect(body.data).toEqual([null, 'A red fox walking in snow', 3, false, 10, true, 512, 768]);
  });

  test('I2V data URL 이미지 첨부 시 /gradio_api/upload 후 FileData 객체를 첫 인자로 보낸다', async () => {
    const capture: { calls: Array<{ url: string; init?: RequestInit }> } = { calls: [] };
    const result = await callHuggingFaceVideo(
      'hf_video_token_i2v',
      {
        prompt: 'Gentle breeze moving the hair',
        seconds: 4,
        width: 512,
        height: 768,
        seed: 42,
        image: TINY_PNG_DATA_URL,
      },
      { fetchImpl: mockVideoSpaceFetch({ capture, seed: 42 }) }
    );

    expect(result.ok).toBe(true);
    expect(capture.calls.some((c) => c.url.endsWith('/gradio_api/upload'))).toBe(true);
    const submitCall = capture.calls.find((c) => c.url.endsWith('/gradio_api/call/generate_video'));
    const body = JSON.parse(String(submitCall?.init?.body)) as { data: unknown[] };
    expect(body.data[0]).toEqual({
      path: '/tmp/gradio/abc123/input.png',
      orig_name: 'input.png',
      mime_type: 'image/png',
      is_stream: false,
      meta: { _type: 'gradio.FileData' },
    });
    expect(body.data[4]).toBe(42);
    expect(body.data[5]).toBe(false);
    expect(body.data[6]).toBe(768);
    expect(body.data[7]).toBe(512);
  });

  test('loop=true 무한 루프는 First-Last-Frame Space로 호출하고 업로드 1회로 첫·끝 프레임에 동일 이미지를 넣는다', async () => {
    const capture: { calls: Array<{ url: string; init?: RequestInit }> } = { calls: [] };
    const result = await callHuggingFaceVideo(
      'hf_video_token_loop',
      {
        prompt: 'Cute bear waving happily in place',
        seconds: 5,
        width: 768,
        height: 512,
        seed: 77,
        image: TINY_PNG_DATA_URL,
        loop: true,
      },
      { fetchImpl: mockVideoSpaceFetch({ capture, seed: 77 }) }
    );

    expect(result.ok).toBe(true);
    const uploadCalls = capture.calls.filter((c) => c.url.endsWith('/gradio_api/upload'));
    expect(uploadCalls).toHaveLength(1);
    expect(uploadCalls[0]?.url).toBe(`${HUGGINGFACE_VIDEO_FLF_SPACE_BASE_URL}/gradio_api/upload`);

    const submitCall = capture.calls.find((c) => c.url.endsWith('/gradio_api/call/generate_video'));
    expect(submitCall?.url).toBe(
      `${HUGGINGFACE_VIDEO_FLF_SPACE_BASE_URL}/gradio_api/call/generate_video`
    );
    const body = JSON.parse(String(submitCall?.init?.body)) as { data: unknown[] };
    const expectedFileData = {
      path: '/tmp/gradio/abc123/input.png',
      orig_name: 'input.png',
      mime_type: 'image/png',
      is_stream: false,
      meta: { _type: 'gradio.FileData' },
    };
    // linoyts/LTX-2-3-First-Last-Frame 10개 인자: [first, last, audio, prompt, duration, enhance, seed, randomize, height, width]
    expect(body.data).toEqual([
      expectedFileData,
      expectedFileData,
      null,
      'Cute bear waving happily in place',
      5,
      false,
      77,
      false,
      512,
      768,
    ]);
  });

  test('Space가 내부 예외로 [null, seed]를 반환하면 502 실패로 처리한다', async () => {
    const result = await callHuggingFaceVideo(
      'hf_video_token_null',
      { prompt: 'test', seconds: 3, width: 768, height: 512 },
      {
        fetchImpl: mockVideoSpaceFetch({
          stream: () => sseResponse(['event: complete\ndata: [null, 42]\n\n']),
        }),
      }
    );
    expect(result.ok).toBe(false);
    expect(result.status).toBe(502);
    expect(result.errorBody).toContain('영상을 생성하지 못했어요');
  });

  test('SSE error 이벤트에 ZeroGPU quota 메시지가 오면 429로 분류한다', async () => {
    const result = await callHuggingFaceVideo(
      'hf_video_token_429',
      { prompt: 'test', seconds: 3, width: 768, height: 512 },
      {
        fetchImpl: mockVideoSpaceFetch({
          stream: () =>
            sseResponse([
              'event: error\ndata: "You have exceeded your ZeroGPU quota (300s/day)."\n\n',
            ]),
        }),
      }
    );
    expect(result.ok).toBe(false);
    expect(result.status).toBe(429);
  });
});

describe('ProviderModelCatalog - Hugging Face 영상 모델', () => {
  test('네트워크 조회 없이 LTX-2.3 Distilled 영상 모델을 함께 노출한다', async () => {
    const catalog = new ProviderModelCatalog();
    const models = await catalog.listModels('huggingface');
    const videoModel = models.find((m) => m.id === HUGGINGFACE_VIDEO_MODEL_ID);
    expect(videoModel).toBeDefined();
    expect(videoModel).toMatchObject({
      id: HUGGINGFACE_VIDEO_MODEL_ID,
      inputModalities: ['text', 'image'],
      outputModalities: ['video'],
      isVideoGenerationModel: true,
    });
  });
});

describe('ProxyService.generateVideo', () => {
  beforeEach(() => {
    huggingFaceQuotaCache.clear();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    env.supabaseUrl = originalSupabase.url;
    env.supabaseServiceKey = originalSupabase.key;
    huggingFaceQuotaCache.clear();
  });

  test('잔여 ZeroGPU 시간이 가장 긴 HF 키를 우선 선택하고 소모량·로그를 기록한다', async () => {
    const service = new ProxyService(undefined, [
      { provider: 'huggingface', keys: ['hf_vid_low_key_1111', 'hf_vid_high_key_2222'] },
    ]);
    let highCalls = 0;
    let usedAuth = '';
    globalThis.fetch = mockVideoSpaceFetch({
      quota: (auth) => {
        if (auth.includes('hf_vid_low_key_1111')) {
          return new Response(
            JSON.stringify({ base: 300, current: 80, resetsAt: '2026-12-28T00:00:00.000Z' }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        highCalls += 1;
        const remaining = highCalls === 1 ? 280 : 252;
        return new Response(
          JSON.stringify({ base: 300, current: remaining, resetsAt: '2026-12-28T00:00:00.000Z' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      },
      submit: (init) => {
        usedAuth = (init?.headers as Record<string, string>)?.Authorization ?? '';
        return new Response(JSON.stringify({ event_id: 'vid-evt-001' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
      seed: 5511,
    });

    const result = await service.generateVideo({
      prompt: 'Cozy rainy window with warm lamp light',
      seconds: 3,
    });

    expect('error' in result).toBe(false);
    if (!('error' in result)) {
      expect(usedAuth).toBe('Bearer hf_vid_high_key_2222');
      expect(result.model).toBe(HUGGINGFACE_VIDEO_MODEL_ID);
      expect(result.width).toBe(768);
      expect(result.height).toBe(512);
      expect(result.mode).toBe('t2v');
      expect(result.seed).toBe(5511);
      expect(result.gpuUsage?.usedSeconds).toBe(28);
      expect(result.gpuUsage?.remainingSeconds).toBe(252);
      expect(result.gpuUsage?.keyHash).toBe('key_2222');
    }

    const latest = requestLogService.listRecent(1)[0];
    expect(latest?.source).toBe('video');
    expect(latest?.modelId).toBe(HUGGINGFACE_VIDEO_MODEL_ID);
    expect(latest?.detail).toContain('GPU 28초 사용');
  });

  test('무료 쿼터 0초 키는 선제 스킵하고 다음 키로 생성한다', async () => {
    const service = new ProxyService(undefined, [
      { provider: 'huggingface', keys: ['hf_vid_empty_0001', 'hf_vid_ready_0002'] },
    ]);
    const submittedAuths: string[] = [];
    globalThis.fetch = mockVideoSpaceFetch({
      quota: (auth) => {
        const current = auth.includes('hf_vid_empty_0001') ? 0 : 210;
        return new Response(
          JSON.stringify({
            base: 300,
            current,
            resetsAt: '2026-12-28T00:00:00.000Z',
            overquotaUsed: 0,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      },
      submit: (init) => {
        submittedAuths.push((init?.headers as Record<string, string>)?.Authorization ?? '');
        return new Response(JSON.stringify({ event_id: 'vid-evt-001' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    });

    const result = await service.generateVideo({ prompt: 'Calm mountain lake at dawn' });
    expect('error' in result).toBe(false);
    expect(submittedAuths).toEqual(['Bearer hf_vid_ready_0002']);
  });
});

describe('HTTP 라우트 /v1/videos/* 및 /gateway UI 영상 테스트', () => {
  beforeEach(() => {
    huggingFaceQuotaCache.clear();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    env.supabaseUrl = originalSupabase.url;
    env.supabaseServiceKey = originalSupabase.key;
    huggingFaceQuotaCache.clear();
  });

  test('POST /v1/videos/generations 는 기본 mp4 바이트와 ZeroGPU/영상 헤더를 반환한다', async () => {
    const spy = spyOn(proxyService, 'generateVideo').mockResolvedValueOnce({
      contentType: 'video/mp4',
      body: MP4_BYTES.buffer.slice(0),
      model: HUGGINGFACE_VIDEO_MODEL_ID,
      seconds: HUGGINGFACE_VIDEO_DEFAULT_SECONDS,
      width: 768,
      height: 512,
      aspectRatio: '16:9',
      quality: 'standard',
      mode: 't2v',
      loop: false,
      seed: 9090,
      generationId: 'vid-evt-hdr',
      gpuUsage: {
        usedSeconds: 26,
        remainingSeconds: 274,
        baseSeconds: 300,
        resetsAt: '2026-12-28T00:00:00.000Z',
        overquotaUsedSeconds: 0,
        keyHash: 'abcd1234',
        keyAlias: 'HF-1',
      },
    });

    try {
      const res = await req('/v1/videos/generations', {
        method: 'POST',
        headers: { ...authHeader(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: 'Ocean waves at sunset', seconds: 3 }),
      });
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe('video/mp4');
      expect(res.headers.get('x-video-model')).toBe(HUGGINGFACE_VIDEO_MODEL_ID);
      expect(res.headers.get('x-video-width')).toBe('768');
      expect(res.headers.get('x-video-height')).toBe('512');
      expect(res.headers.get('x-video-mode')).toBe('t2v');
      expect(res.headers.get('x-video-loop')).toBe('false');
      expect(res.headers.get('x-video-seed')).toBe('9090');
      expect(res.headers.get('x-zerogpu-used-seconds')).toBe('26');
      expect(res.headers.get('x-zerogpu-remaining-seconds')).toBe('274');
      const bytes = new Uint8Array(await res.arrayBuffer());
      expect(bytes).toEqual(MP4_BYTES);
    } finally {
      spy.mockRestore();
    }
  });

  test('POST /v1/videos/generations?response_format=json 은 data URL과 gpu_usage JSON을 돌려준다', async () => {
    const spy = spyOn(proxyService, 'generateVideo').mockResolvedValueOnce({
      contentType: 'video/mp4',
      body: MP4_BYTES.buffer.slice(0),
      model: HUGGINGFACE_VIDEO_MODEL_ID,
      seconds: 5,
      width: 512,
      height: 768,
      aspectRatio: '9:16',
      quality: 'standard',
      mode: 'i2v',
      loop: false,
      seed: 1234,
      gpuUsage: {
        usedSeconds: 35,
        remainingSeconds: 265,
        baseSeconds: 300,
        resetsAt: '2026-12-28T00:00:00.000Z',
        overquotaUsedSeconds: 0,
        keyHash: 'beef0001',
        keyAlias: null,
      },
    });

    try {
      const res = await req('/v1/videos/generations', {
        method: 'POST',
        headers: { ...authHeader(), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: 'Vertical forest waterfall',
          seconds: 5,
          aspect_ratio: '9:16',
          image: TINY_PNG_DATA_URL,
          response_format: 'json',
        }),
      });
      expect(res.status).toBe(200);
      const json = (await res.json()) as {
        object: string;
        model: string;
        width: number;
        height: number;
        mode: string;
        gpu_usage: { used_seconds: number; remaining_seconds: number };
        data: Array<{ url: string }>;
      };
      expect(json.object).toBe('video.generation');
      expect(json.model).toBe(HUGGINGFACE_VIDEO_MODEL_ID);
      expect(json.width).toBe(512);
      expect(json.height).toBe(768);
      expect(json.mode).toBe('i2v');
      expect(json.gpu_usage.used_seconds).toBe(35);
      expect(json.data[0]?.url).toStartWith('data:video/mp4;base64,');
    } finally {
      spy.mockRestore();
    }
  });

  test('GET /v1/videos/quota 는 Hugging Face ZeroGPU 잔여량 요약을 반환한다', async () => {
    const spy = spyOn(proxyService, 'getHuggingFaceQuotaSummary').mockResolvedValueOnce({
      totalBaseSeconds: 300,
      totalRemainingSeconds: 250,
      totalUsedSeconds: 50,
      totalOverquotaUsedSeconds: 0,
      keyCount: 1,
      queriedOkCount: 1,
      availableKeyCount: 1,
      exhaustedKeyCount: 0,
      bestKeyHash: '11112222',
      fetchedAt: '2026-12-27T14:00:00.000Z',
      keys: [
        {
          alias: 'HF-Main',
          masked: 'hf_a…2222',
          hash: '11112222',
          enabled: true,
          ok: true,
          baseSeconds: 300,
          remainingSeconds: 250,
          usedSeconds: 50,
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
      const res = await req('/v1/videos/quota', { headers: authHeader() });
      expect(res.status).toBe(200);
      const json = (await res.json()) as {
        object: string;
        total_remaining_seconds: number;
        best_key_hash: string;
      };
      expect(json.object).toBe('video.quota');
      expect(json.total_remaining_seconds).toBe(250);
      expect(json.best_key_hash).toBe('11112222');
    } finally {
      spy.mockRestore();
    }
  });

  test('GET /gateway HTML 에 영상 옵션 바·API 테스터 엔드포인트가 포함된다', async () => {
    const res = await req('/gateway');
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('id="videoRow"');
    expect(html).toContain('id="videoSeconds"');
    expect(html).toContain('id="videoAspect"');
    expect(html).toContain('id="videoQuality"');
    expect(html).toContain('id="videoLoop"');
    expect(html).toContain('/v1/videos/generations');
    expect(html).toContain('/v1/videos/quota');
  });

  test('POST /gateway/test 는 Hugging Face 영상 모델로 T2V·I2V 영상을 생성하고 video data URL을 돌려준다', async () => {
    env.supabaseUrl = 'https://example.supabase.co';
    env.supabaseServiceKey = 'service-role-key';
    let quotaCount = 0;
    const spaceFetch = mockVideoSpaceFetch({
      quota: () => {
        quotaCount += 1;
        const current = quotaCount === 1 ? 290 : 265;
        return new Response(
          JSON.stringify({
            base: 300,
            current,
            resetsAt: '2026-12-28T00:00:00.000Z',
            overquotaUsed: 0,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      },
      seed: 31415,
    });
    globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/rest/v1/gateway_api_keys')) {
        return new Response(
          JSON.stringify([
            {
              id: 'hf-key-row-1',
              provider: 'huggingface',
              alias: 'HF-Video',
              api_key: 'hf_test_video_key_9999',
              key_hash: 'key_9999',
              enabled: true,
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return spaceFetch(input as never, init);
    }) as unknown as typeof fetch;

    const res = await req('/gateway/test', {
      method: 'POST',
      headers: { ...authHeader(), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: 'huggingface',
        keyId: 'hf-key-row-1',
        model: HUGGINGFACE_VIDEO_MODEL_ID,
        videoOutput: true,
        videoSeconds: 3,
        videoAspectRatio: '16:9',
        videoQuality: 'standard',
        messages: [
          {
            role: 'user',
            content: [
              { type: 'image_url', image_url: { url: TINY_PNG_DATA_URL } },
              { type: 'text', text: 'Gentle camera pan across a sunlit room' },
            ],
          },
        ],
      }),
    });

    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      video: string;
      model: string;
      videoMeta: {
        seconds: number;
        width: number;
        height: number;
        mode: string;
        seed: number;
        gpuUsage: { usedSeconds: number; remainingSeconds: number; keyHash: string };
      };
    };
    expect(json.model).toBe(HUGGINGFACE_VIDEO_MODEL_ID);
    expect(json.video).toStartWith('data:video/mp4;base64,');
    expect(json.videoMeta.seconds).toBe(3);
    expect(json.videoMeta.width).toBe(768);
    expect(json.videoMeta.height).toBe(512);
    expect(json.videoMeta.mode).toBe('i2v');
    expect(json.videoMeta.seed).toBe(31415);
    expect(json.videoMeta.gpuUsage.usedSeconds).toBe(25);
    expect(json.videoMeta.gpuUsage.remainingSeconds).toBe(265);
  });

  test('POST /gateway/test 는 videoLoop=true 일 때 무한 루프(첫=끝 고정) 모드로 실행하고 이미지 없으면 400을 반환한다', async () => {
    env.supabaseUrl = 'https://example.supabase.co';
    env.supabaseServiceKey = 'service-role-key';
    const capturedUrls: string[] = [];
    const spaceFetch = mockVideoSpaceFetch({
      capture: { calls: [] },
      seed: 2026,
    });
    globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      capturedUrls.push(url);
      if (url.includes('/rest/v1/gateway_api_keys')) {
        return new Response(
          JSON.stringify([
            {
              id: 'hf-key-loop-1',
              provider: 'huggingface',
              alias: 'HF-Loop',
              api_key: 'hf_test_loop_key_5555',
              key_hash: 'key_5555',
              enabled: true,
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return spaceFetch(input as never, init);
    }) as unknown as typeof fetch;

    const missingImg = await req('/gateway/test', {
      method: 'POST',
      headers: { ...authHeader(), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: 'huggingface',
        keyId: 'hf-key-loop-1',
        model: HUGGINGFACE_VIDEO_MODEL_ID,
        videoOutput: true,
        videoLoop: true,
        messages: [{ role: 'user', content: 'Cute bear waving' }],
      }),
    });
    expect(missingImg.status).toBe(400);

    const okRes = await req('/gateway/test', {
      method: 'POST',
      headers: { ...authHeader(), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: 'huggingface',
        keyId: 'hf-key-loop-1',
        model: HUGGINGFACE_VIDEO_MODEL_ID,
        videoOutput: true,
        videoLoop: true,
        videoSeconds: 5,
        videoImage: TINY_PNG_DATA_URL,
        messages: [{ role: 'user', content: 'Cute bear waving gently in place' }],
      }),
    });
    expect(okRes.status).toBe(200);
    const json = (await okRes.json()) as {
      video: string;
      videoMeta: { mode: string; loop: boolean; seconds: number };
    };
    expect(json.video).toStartWith('data:video/mp4;base64,');
    expect(json.videoMeta.mode).toBe('loop');
    expect(json.videoMeta.loop).toBe(true);
    expect(json.videoMeta.seconds).toBe(5);
    expect(
      capturedUrls.some((u) =>
        u.startsWith(`${HUGGINGFACE_VIDEO_FLF_SPACE_BASE_URL}/gradio_api/call/generate_video`)
      )
    ).toBe(true);
  });
});
