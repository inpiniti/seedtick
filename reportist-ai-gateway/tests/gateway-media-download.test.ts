// gateway-media-download.test.ts - 모바일(iOS Chrome/Safari)·데스크톱 MP4 임시 다운로드 엔드포인트 및 UI 저장 처리 검증
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { app } from '../src/app.ts';
import { env } from '../src/config/env.ts';
import {
  GatewayMediaStore,
  gatewayMediaStore,
  sanitizeDownloadFilename,
} from '../src/domain/media/GatewayMediaStore.ts';
import {
  HUGGINGFACE_ZEROGPU_QUOTA_URL,
  huggingFaceQuotaCache,
} from '../src/domain/music/HuggingFaceQuota.ts';
import { proxyService } from '../src/domain/proxy/ProxyService.ts';
import { HUGGINGFACE_VIDEO_MODEL_ID } from '../src/domain/video/HuggingFaceVideo.ts';
import { authHeader } from './test-auth.ts';

const originalFetch = globalThis.fetch;
const originalSupabase = { url: env.supabaseUrl, key: env.supabaseServiceKey };
const MP4_BYTES = new Uint8Array([
  0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34,
]);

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

function mockVideoTestFetch(seed = 31415): typeof fetch {
  return (async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('/rest/v1/gateway_api_keys')) {
      return new Response(
        JSON.stringify([
          {
            id: 'hf-media-key-1',
            provider: 'huggingface',
            alias: 'HF-Media',
            api_key: 'hf_media_test_key_7777',
            key_hash: 'key_7777',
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
    if (url.endsWith('/gradio_api/call/generate_video') && init?.method === 'POST') {
      return new Response(JSON.stringify({ event_id: 'media-evt-001' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.includes('/gradio_api/call/generate_video/media-evt-001')) {
      return sseResponse([
        `event: complete\ndata: ${JSON.stringify([
          {
            path: '/tmp/ltx_out.mp4',
            url: 'https://lightricks-ltx-2-3.hf.space/gradio_api/file=/tmp/ltx_out.mp4',
            mime_type: 'video/mp4',
            meta: { _type: 'gradio.FileData' },
          },
          seed,
        ])}\n\n`,
      ]);
    }
    if (url.includes('/gradio_api/file=/tmp/ltx_out.mp4')) {
      return new Response(MP4_BYTES, { status: 200, headers: { 'Content-Type': 'video/mp4' } });
    }
    return originalFetch(input as never, init);
  }) as unknown as typeof fetch;
}

function extractInlineScript(html: string): string {
  const start = html.indexOf('<script>');
  const end = html.lastIndexOf('</script>');
  if (start === -1 || end === -1 || end <= start) {
    throw new Error('inline <script> block not found');
  }
  return html.slice(start + '<script>'.length, end);
}

interface FakeEl {
  tag: string;
  className: string;
  textContent: string;
  href?: string;
  download?: string;
  type?: string;
  children: FakeEl[];
  listeners: Record<string, Array<(ev: { preventDefault: () => void }) => void>>;
  appendChild: (child: FakeEl) => FakeEl;
  addEventListener: (event: string, fn: (ev: { preventDefault: () => void }) => void) => void;
}

function createFakeDocument() {
  return {
    createElement(tag: string): FakeEl {
      const node: FakeEl = {
        tag,
        className: '',
        textContent: '',
        children: [],
        listeners: {},
        appendChild(child: FakeEl) {
          this.children.push(child);
          return child;
        },
        addEventListener(event, fn) {
          this.listeners[event] = this.listeners[event] ?? [];
          this.listeners[event].push(fn);
        },
      };
      return node;
    },
  };
}

describe('GatewayMediaStore - 임시 미디어 다운로드 캐시', () => {
  test('랜덤 토큰·정규화된 파일명으로 저장하고 정확히 일치할 때만 반환한다', () => {
    let now = 1_000_000;
    const store = new GatewayMediaStore({
      ttlMs: 60_000,
      maxEntries: 4,
      maxTotalBytes: 1024,
      now: () => now,
    });

    const saved = store.put({
      bytes: MP4_BYTES,
      contentType: 'video/mp4',
      filename: 'ltx-video-42.mp4',
    });
    if (!saved) throw new Error('expected saved media handle');
    expect(saved.filename).toBe('ltx-video-42.mp4');
    expect(saved.downloadUrl).toBe(`/gateway/media/${saved.token}/ltx-video-42.mp4`);
    expect(saved.token.length).toBeGreaterThanOrEqual(24);

    const fetched = store.get(saved.token, 'ltx-video-42.mp4');
    if (!fetched) throw new Error('expected fetched media item');
    expect(fetched.contentType).toBe('video/mp4');
    expect(Array.from(fetched.bytes)).toEqual(Array.from(MP4_BYTES));

    // 파일명이 다르거나 토큰 형식이 잘못되면 거부한다
    expect(store.get(saved.token, 'other.mp4')).toBeNull();
    expect(store.get('short', 'ltx-video-42.mp4')).toBeNull();

    // TTL이 지나면 만료되어 null을 반환한다
    now += 60_001;
    expect(store.get(saved.token, 'ltx-video-42.mp4')).toBeNull();
    expect(store.size).toBe(0);
    expect(store.byteSize).toBe(0);
  });

  test('개수·바이트 한도를 넘기면 오래된 항목부터 제거하고 빈/초과 페이로드는 저장하지 않는다', () => {
    const store = new GatewayMediaStore({
      ttlMs: 60_000,
      maxEntries: 2,
      maxTotalBytes: 20,
    });

    expect(
      store.put({ bytes: new Uint8Array(0), contentType: 'video/mp4', filename: 'empty.mp4' })
    ).toBeNull();
    expect(
      store.put({ bytes: new Uint8Array(21), contentType: 'video/mp4', filename: 'huge.mp4' })
    ).toBeNull();

    const first = store.put({
      bytes: new Uint8Array(10),
      contentType: 'video/mp4',
      filename: 'one.mp4',
    });
    const second = store.put({
      bytes: new Uint8Array(10),
      contentType: 'video/mp4',
      filename: 'two.mp4',
    });
    const third = store.put({
      bytes: new Uint8Array(10),
      contentType: 'video/mp4',
      filename: 'three.mp4',
    });
    if (!first || !second || !third) throw new Error('expected handles');

    expect(store.get(first.token, 'one.mp4')).toBeNull();
    expect(store.get(second.token, 'two.mp4')).not.toBeNull();
    expect(store.get(third.token, 'three.mp4')).not.toBeNull();
    expect(store.size).toBe(2);
    expect(store.byteSize).toBe(20);
  });

  test('sanitizeDownloadFilename 은 경로 이동·헤더 주입 문자를 제거한다', () => {
    expect(sanitizeDownloadFilename('../../etc/passwd";\r\n.mp4')).toBe('passwd-.mp4');
    expect(sanitizeDownloadFilename('...hidden.mp4')).toBe('hidden.mp4');
    expect(sanitizeDownloadFilename('')).toBe('video.mp4');
  });
});

describe('HTTP /gateway/media/:token/:filename 및 모바일 MP4 저장 UI', () => {
  beforeEach(() => {
    gatewayMediaStore.clear();
    huggingFaceQuotaCache.clear();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    env.supabaseUrl = originalSupabase.url;
    env.supabaseServiceKey = originalSupabase.key;
    gatewayMediaStore.clear();
    huggingFaceQuotaCache.clear();
  });

  test('POST /gateway/test 는 videoDownloadUrl을 반환하고 무인증 GET으로 attachment MP4를 내려준다', async () => {
    env.supabaseUrl = 'https://example.supabase.co';
    env.supabaseServiceKey = 'service-role-key';
    globalThis.fetch = mockVideoTestFetch(31415);

    const res = await req('/gateway/test', {
      method: 'POST',
      headers: { ...authHeader(), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: 'huggingface',
        keyId: 'hf-media-key-1',
        model: HUGGINGFACE_VIDEO_MODEL_ID,
        videoOutput: true,
        videoSeconds: 5,
        messages: [{ role: 'user', content: 'A rabbit riding a bicycle on a dirt path' }],
      }),
    });

    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      video: string;
      videoDownloadUrl: string;
      videoFilename: string;
    };
    expect(json.video).toStartWith('data:video/mp4;base64,');
    expect(json.videoFilename).toBe('ltx-video-31415.mp4');
    expect(json.videoDownloadUrl).toMatch(
      /^\/gateway\/media\/[A-Za-z0-9_-]{24,64}\/ltx-video-31415\.mp4$/
    );

    // 브라우저 <a href> 다운로드는 Authorization 헤더 없이 호출된다.
    const dlRes = await req(json.videoDownloadUrl);
    expect(dlRes.status).toBe(200);
    expect(dlRes.headers.get('content-type')).toBe('video/mp4');
    expect(dlRes.headers.get('content-disposition')).toBe(
      'attachment; filename="ltx-video-31415.mp4"'
    );
    expect(dlRes.headers.get('cache-control')).toBe('private, no-store');
    expect(dlRes.headers.get('x-content-type-options')).toBe('nosniff');
    const dlBytes = new Uint8Array(await dlRes.arrayBuffer());
    expect(Array.from(dlBytes)).toEqual(Array.from(MP4_BYTES));

    // 파일명 변조나 잘못된 토큰은 404를 반환한다.
    const wrongNameUrl = json.videoDownloadUrl.replace('ltx-video-31415.mp4', 'tampered.mp4');
    expect((await req(wrongNameUrl)).status).toBe(404);
    const htmlNotFound = await req('/gateway/media/invalid_token_1234567890123456/missing.mp4', {
      headers: { Accept: 'text/html' },
    });
    expect(htmlNotFound.status).toBe(404);
    expect(htmlNotFound.headers.get('content-type')).toContain('text/html');
  });

  test('POST /v1/videos/generations 는 X-Video-Download-Url 헤더를 노출하고 해당 URL로 MP4를 내려준다', async () => {
    const spy = spyOn(proxyService, 'generateVideo').mockResolvedValueOnce({
      body: MP4_BYTES.buffer.slice(0),
      contentType: 'video/mp4',
      model: HUGGINGFACE_VIDEO_MODEL_ID,
      seconds: 5,
      width: 768,
      height: 512,
      aspectRatio: '16:9',
      quality: 'standard',
      mode: 't2v',
      loop: false,
      seed: 98765,
    });

    try {
      const res = await req('/v1/videos/generations', {
        method: 'POST',
        headers: { ...authHeader(), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: HUGGINGFACE_VIDEO_MODEL_ID,
          prompt: 'Sunny forest path',
          seconds: 5,
        }),
      });
      expect(res.status).toBe(200);
      const downloadUrl = res.headers.get('x-video-download-url');
      if (!downloadUrl) throw new Error('expected X-Video-Download-Url header');
      expect(downloadUrl).toMatch(/^\/gateway\/media\/[A-Za-z0-9_-]{24,64}\/ltx-video-98765\.mp4$/);
      expect(res.headers.get('access-control-expose-headers')).toContain('X-Video-Download-Url');

      const dlRes = await req(downloadUrl);
      expect(dlRes.status).toBe(200);
      expect(dlRes.headers.get('content-disposition')).toBe(
        'attachment; filename="ltx-video-98765.mp4"'
      );
      expect(Array.from(new Uint8Array(await dlRes.arrayBuffer()))).toEqual(Array.from(MP4_BYTES));
    } finally {
      spy.mockRestore();
    }
  });

  test('GET /gateway HTML 은 문법 오류가 없고 iOS Chrome과 데스크톱에서 각각 올바른 MP4 저장 액션을 만든다', async () => {
    const res = await req('/gateway');
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('a.btn{text-decoration:none}');
    expect(html).toContain('res.videoDownloadUrl');
    expect(html).toContain("res.headers.get('x-video-download-url')");
    expect(html).not.toContain('dl.href = res.video;');

    // 인라인 스크립트 전체 문법 검증
    const script = extractInlineScript(html);
    expect(() => new Function(script)).not.toThrow();

    // 헬퍼 함수 구간만 분리해 iOS Chrome(CriOS)과 데스크톱 동작을 직접 검증한다.
    const helperStart = script.indexOf('function isIosBrowser()');
    const helperEnd = script.indexOf('function clearChat()');
    expect(helperStart).toBeGreaterThan(-1);
    expect(helperEnd).toBeGreaterThan(helperStart);
    const helperSource = script.slice(helperStart, helperEnd);

    const runHelpers = (nav: {
      userAgent: string;
      platform?: string;
      maxTouchPoints?: number;
      canShare?: (d: { files: File[] }) => boolean;
      share?: (d: { files: File[]; title?: string }) => Promise<void>;
    }) => {
      const fakeDoc = createFakeDocument();
      const factory = new Function(
        'navigator',
        'document',
        'toast',
        `${helperSource}\nreturn { isIosBrowser, isMobileBrowser, dataUrlToBlob, buildVideoActionRow };`
      );
      return factory(nav, fakeDoc, () => {}) as {
        isIosBrowser: () => boolean;
        isMobileBrowser: () => boolean;
        dataUrlToBlob: (dataUrl: string) => Blob | null;
        buildVideoActionRow: (opts: {
          blob: Blob | null;
          blobUrl: string;
          downloadUrl: string;
          fallbackDataUrl?: string;
          filename: string;
        }) => FakeEl;
      };
    };

    const dataUrl = `data:video/mp4;base64,${Buffer.from(MP4_BYTES).toString('base64')}`;

    // 1) iPhone Chrome(CriOS): data:/blob: 대신 서버 attachment URL 사용(download 속성 생략) + 사진첩·공유 버튼 표시
    const sharedCalls: Array<{ files: File[]; title?: string }> = [];
    const iosHelpers = runHelpers({
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/134.0.0.0 Mobile/15E148 Safari/604.1',
      canShare: (d) => Array.isArray(d.files) && d.files.length === 1,
      share: async (d) => {
        sharedCalls.push(d);
      },
    });
    expect(iosHelpers.isIosBrowser()).toBe(true);
    const iosBlob = iosHelpers.dataUrlToBlob(dataUrl);
    if (!iosBlob) throw new Error('expected decoded blob');
    expect(Array.from(new Uint8Array(await iosBlob.arrayBuffer()))).toEqual(Array.from(MP4_BYTES));

    const iosRow = iosHelpers.buildVideoActionRow({
      blob: iosBlob,
      blobUrl: 'blob:https://example.com/123',
      downloadUrl: '/gateway/media/token12345678901234567890/ltx-video-31415.mp4',
      fallbackDataUrl: dataUrl,
      filename: 'ltx-video-31415.mp4',
    });
    expect(iosRow.children.length).toBe(2);
    expect(iosRow.children[0]?.tag).toBe('a');
    expect(iosRow.children[0]?.textContent).toBe('MP4 저장하기');
    expect(iosRow.children[0]?.href).toBe(
      '/gateway/media/token12345678901234567890/ltx-video-31415.mp4'
    );
    expect(iosRow.children[0]?.download).toBeUndefined();
    expect(iosRow.children[1]?.tag).toBe('button');
    expect(iosRow.children[1]?.textContent).toBe('사진첩 · 공유');

    const shareClick = iosRow.children[1]?.listeners.click?.[0];
    if (!shareClick) throw new Error('expected share click listener');
    shareClick({ preventDefault: () => {} });
    expect(sharedCalls.length).toBe(1);
    expect(sharedCalls[0]?.files[0]?.name).toBe('ltx-video-31415.mp4');

    // 2) 데스크톱 Chrome: Blob URL + download 속성 사용, 모바일 공유 버튼 미표시
    const desktopHelpers = runHelpers({
      userAgent:
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36',
      canShare: () => true,
      share: async () => {},
    });
    expect(desktopHelpers.isIosBrowser()).toBe(false);
    expect(desktopHelpers.isMobileBrowser()).toBe(false);
    const desktopRow = desktopHelpers.buildVideoActionRow({
      blob: iosBlob,
      blobUrl: 'blob:https://example.com/456',
      downloadUrl: '/gateway/media/token12345678901234567890/ltx-video-31415.mp4',
      fallbackDataUrl: dataUrl,
      filename: 'ltx-video-31415.mp4',
    });
    expect(desktopRow.children.length).toBe(1);
    expect(desktopRow.children[0]?.href).toBe('blob:https://example.com/456');
    expect(desktopRow.children[0]?.download).toBe('ltx-video-31415.mp4');
  });
});
