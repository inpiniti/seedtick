import { describe, expect, test } from 'bun:test';
import { createApp } from '../src/app.ts';
import type { ApiGatewayEnv } from '../src/config/env.ts';
import {
  cleanSubtitleRuleBased,
  getQuickCutTargetCountRange,
} from '../src/domain/jobs/videoJobs.ts';

const testEnv: ApiGatewayEnv = {
  port: 7860,
  nodeEnv: 'test',
  isProduction: false,
  apiGatewaySecret: 'test-secret',
  upstreamGatewayUrl: 'http://gateway.test',
  upstreamGatewaySecret: 'upstream-secret',
  supabaseUrl: 'http://supabase.test',
  supabaseKey: 'env-service-key',
};

interface RecordedCall {
  url: string;
  init: RequestInit;
  body: Record<string, unknown>;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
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

function streamChatResponse(content: string): Response {
  const mid = Math.floor(content.length / 2);
  return sseResponse([
    JSON.stringify({ model: 'vision-test', choices: [{ delta: { content: content.slice(0, mid) } }] }),
    JSON.stringify({
      model: 'vision-test',
      choices: [{ delta: { content: content.slice(mid) }, finish_reason: 'stop' }],
    }),
    '[DONE]',
  ]);
}

const STORY_CONTENT = JSON.stringify({
  videoTitle: '하루의 명장면',
  bestThumbnailTimestamp: 4.2,
  bestThumbnailReason: '가장 환하게 웃는 표정',
  segments: [
    {
      start: 1,
      end: 9,
      reason: '긴 구간',
      rotation: 90,
      cropPosition: 'top',
      horizontalPosition: 'center',
    },
    { start: 6, end: 7.5, reason: '겹침', cropPosition: 'center', horizontalPosition: 'left' },
  ],
});

const QUICK_CONTENT = JSON.stringify({
  videoTitle: '빠른 컷',
  segments: [
    { start: 0.2, end: 3.0, reason: '긴 컷', cropPosition: 'center', horizontalPosition: 'center' },
    { start: 5, end: 6, reason: '두 번째', cropPosition: 'center', horizontalPosition: 'center' },
    { start: 5.4, end: 6.4, reason: '너무 가까움', cropPosition: 'center', horizontalPosition: 'center' },
    { start: 10, end: 11, reason: '세 번째', cropPosition: 'bottom', horizontalPosition: 'right' },
  ],
});

type FakeMode =
  | 'story'
  | 'quick'
  | 'empty'
  | 'refine'
  | 'refineFail'
  | 'voice'
  | 'voiceOpusOnly'
  | 'voiceRetry';

function createFakeFetch(calls: RecordedCall[], mode: FakeMode): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const finalInit = init ?? {};
    let body: Record<string, unknown> = {};
    try {
      body = JSON.parse(String(finalInit.body ?? '{}')) as Record<string, unknown>;
    } catch {
      body = {};
    }
    calls.push({ url, init: finalInit, body });
    const parsed = new URL(url);

    if (parsed.pathname === '/v1/audio/speech/models') {
      const opusOnly = mode === 'voiceOpusOnly';
      return jsonResponse({
        object: 'list',
        model: parsed.searchParams.get('model'),
        voice_type: 'enum',
        voices: ['voice-a', 'voice-b'],
        response_formats: opusOnly ? ['opus'] : ['wav', 'mp3'],
        timestamp_granularities: opusOnly ? [] : ['word'],
        languages: ['ko'],
      });
    }

    if (parsed.pathname === '/v1/audio/speech') {
      const wantsTimestamps = Array.isArray(body.timestamp_granularities);
      if (mode === 'voiceRetry' && wantsTimestamps) {
        return jsonResponse({ error: { message: '타임스탬프 미지원' } }, 400);
      }
      if (wantsTimestamps) {
        return jsonResponse({
          audio: 'AQID',
          media_type: 'audio/mpeg',
          words: [
            { text: '안녕', start: 0, end: 0.5 },
            { text: '월드', start: 0.5, end: 1 },
          ],
        });
      }
      return new Response(new Uint8Array([1, 2, 3]), {
        headers: { 'content-type': 'audio/mpeg' },
      });
    }

    if (parsed.pathname === '/v1/chat/completions') {
      const messages = (body.messages ?? []) as Array<Record<string, unknown>>;
      const systemText = String(messages.find((m) => m.role === 'system')?.content ?? '');
      const userContent = messages.find((m) => m.role === 'user')?.content;
      const userText = Array.isArray(userContent)
        ? userContent.map((p) => String((p as Record<string, unknown>).text ?? '')).join('\n')
        : String(userContent ?? '');

      if (systemText.includes('professional YouTube vlog editor')) {
        if (mode === 'refineFail') return jsonResponse({ error: { message: 'down' } }, 503);
        const refined = JSON.stringify({
          refinedSubtitles: [
            { ref: 1, index: 1, id: 'v-1', subtitle: '카드 꼭 쥐고 탐색 중' },
            { ref: 1, index: 1, id: 'v-2', subtitle: '잘못 연결되면 안 되는 자막' },
          ],
        });
        if (body.stream === true) return streamChatResponse(refined);
        return jsonResponse({ choices: [{ message: { content: refined } }] });
      }

      if (userText.includes('quick-cut montage editor')) {
        if (body.stream === true) return streamChatResponse(QUICK_CONTENT);
        return jsonResponse({ choices: [{ message: { content: QUICK_CONTENT } }] });
      }

      if (mode === 'empty') {
        if (body.stream === true) return streamChatResponse('not json at all');
        return jsonResponse({ choices: [{ message: { content: 'still not json' } }] });
      }

      const content = mode === 'quick' ? QUICK_CONTENT : STORY_CONTENT;
      if (body.stream === true) return streamChatResponse(content);
      return jsonResponse({ choices: [{ message: { content } }] });
    }

    return jsonResponse({ error: { message: `unhandled ${url}` } }, 404);
  }) as typeof fetch;
}

function makeApp(mode: FakeMode) {
  const calls: RecordedCall[] = [];
  const app = createApp({
    env: testEnv,
    fetchImpl: createFakeFetch(calls, mode),
    webDistDir: 'C:\\nonexistent-api-gateway-dist',
  });
  return { app, calls };
}

async function execute(
  app: ReturnType<typeof createApp>,
  jobId: string,
  input: Record<string, unknown>,
  extraHeaders: Record<string, string> = {}
): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await app.handle(
    new Request(`http://localhost/jobs/${jobId}/execute`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer test-secret',
        ...extraHeaders,
      },
      body: JSON.stringify({ input }),
    })
  );
  const body = (await response.json()) as Record<string, unknown>;
  return { status: response.status, body };
}

function outputOf(body: Record<string, unknown>): Record<string, unknown> {
  expect(body.ok).toBe(true);
  return body.output as Record<string, unknown>;
}

describe('video.analyzeHighlights', () => {
  test('프롬프트를 붙여 호출하고 긴 구간을 트리밍·병합해 반환한다', async () => {
    const { app, calls } = makeApp('story');
    const { status, body } = await execute(app, 'video.analyzeHighlights', {
      frames: [
        { timestamp: 0, dataUrl: 'data:image/jpeg;base64,AAA' },
        { timestamp: 1.5, dataUrl: 'data:image/jpeg;base64,BBB' },
        { timestamp: 3, dataUrl: 'data:image/jpeg;base64,CCC' },
      ],
      videoDuration: 10,
      videoName: 'clip.mp4',
      model: 'vision-test',
      reasoningEffort: 'low',
      highlightMode: 'story',
      locale: 'ko',
    });
    expect(status).toBe(200);
    const output = outputOf(body);
    expect(output.videoTitle).toBe('하루의 명장면');
    expect(output.bestThumbnailTimestamp).toBe(4.2);

    const segments = output.segments as Array<Record<string, unknown>>;
    expect(segments).toHaveLength(1);
    // 1~9초 구간은 5.5초 초과라 중앙 4초(3~7)로 트리밍되고, 6~7.5 구간과 병합된다.
    expect(segments[0]?.start).toBe(3);
    expect(segments[0]?.end).toBe(7.5);
    expect(segments[0]?.duration).toBe(4.5);
    expect(segments[0]?.rotation).toBe(90);
    expect(segments[0]?.cropOffsetYRatio).toBe(0.15);
    expect(segments[0]?.reason).toBe('긴 구간 + 겹침');

    const upstream = calls.find((c) => c.url.includes('/v1/chat/completions'));
    expect(upstream).toBeDefined();
    expect((upstream?.init.headers as Record<string, string>)?.Authorization).toBe(
      'Bearer upstream-secret'
    );
    expect(upstream?.body.temperature).toBe(0.2);
    expect(upstream?.body.zdr).toBe(true);
    expect(upstream?.body.data_collection).toBe('deny');
    expect(upstream?.body.reasoning_effort).toBe('low');
    const messages = upstream?.body.messages as Array<Record<string, unknown>>;
    const content = messages[0]?.content as Array<Record<string, unknown>>;
    expect(String(content[0]?.text)).toContain('elite cinematic video director');
    expect(String(content[1]?.text)).toContain('[Frame #1 at timestamp 0.0s]');
    expect(content[2]).toMatchObject({ type: 'image_url' });
  });

  test('quick-cut은 긴 컷을 1초로 줄이고 간격이 너무 가까운 컷을 버린다', async () => {
    const { app, calls } = makeApp('quick');
    const { status, body } = await execute(app, 'video.analyzeHighlights', {
      frames: [{ timestamp: 0, dataUrl: 'data:image/jpeg;base64,AAA' }],
      videoDuration: 20,
      videoName: 'clip.mp4',
      highlightMode: 'quick-cut',
    });
    expect(status).toBe(200);
    const output = outputOf(body);
    const segments = output.segments as Array<Record<string, unknown>>;
    expect(segments.map((s) => s.start)).toEqual([1.1, 5, 10]);
    expect(segments[0]?.end).toBe(2.1);

    const upstream = calls.find((c) => c.url.includes('/v1/chat/completions'));
    const messages = upstream?.body.messages as Array<Record<string, unknown>>;
    const content = messages[0]?.content as Array<Record<string, unknown>>;
    expect(String(content[0]?.text)).toContain('quick-cut montage editor');
  });

  test('유효 구간이 없으면 502로 실패한다', async () => {
    const { app } = makeApp('empty');
    const { status, body } = await execute(app, 'video.analyzeHighlights', {
      frames: [{ timestamp: 0, dataUrl: 'data:image/jpeg;base64,AAA' }],
      videoDuration: 8,
      videoName: 'clip.mp4',
    });
    expect(status).toBe(502);
    expect(body.ok).toBe(false);
    const error = body.error as Record<string, unknown>;
    expect(error.code).toBe('UPSTREAM_ERROR');
    expect(String(error.message)).toContain('유효한 하이라이트 구간');
  });

  test('BYOK X-User 헤더를 업스트림으로 전파한다', async () => {
    const { app, calls } = makeApp('story');
    const { status } = await execute(
      app,
      'video.analyzeHighlights',
      {
        frames: [{ timestamp: 0, dataUrl: 'data:image/jpeg;base64,AAA' }],
        videoDuration: 10,
        videoName: 'clip.mp4',
        model: 'gpt-4o-mini',
      },
      { 'x-user-api-key': 'user-key-1', 'x-user-provider': 'openai' }
    );
    expect(status).toBe(200);
    const upstream = calls.find((c) => c.url.includes('/v1/chat/completions'));
    const headers = upstream?.init.headers as Record<string, string>;
    expect(headers['x-user-api-key']).toBe('user-key-1');
    expect(headers['x-user-provider']).toBe('openai');
  });
});

describe('video.refineSubtitles', () => {
  test('ref/index/id가 일치하는 항목만 채택하고 나머지는 룰 폴백한다', async () => {
    const { app, calls } = makeApp('refine');
    const { status, body } = await execute(app, 'video.refineSubtitles', {
      segments: [
        { id: 'v-1', originalText: '아기가 카드를 들고 움직이는 박진감 넘치는 액션 순간' },
        { id: 'v-2', originalText: '케이크 먹는 모습' },
      ],
      tone: 'vlog',
      locale: 'ko',
      videoTitle: '우리집 아기',
      model: 'vision-test',
    });
    expect(status).toBe(200);
    const output = outputOf(body);
    const subtitles = output.subtitles as Record<string, string>;
    expect(subtitles['v-1']).toBe('카드 꼭 쥐고 탐색 중');
    expect(subtitles['v-2']).toBe('케이크 먹기');
    expect(output.failedBatches).toBe(0);
    expect(output.totalBatches).toBe(1);

    const upstream = calls.find((c) => c.url.includes('/v1/chat/completions'));
    const messages = upstream?.body.messages as Array<Record<string, unknown>>;
    expect(messages[0]?.role).toBe('system');
    expect(String(messages[0]?.content)).toContain('professional YouTube vlog editor');
    expect(upstream?.body.temperature).toBe(0.4);
    expect(upstream?.body.reasoning_effort).toBe('low');
  });

  test('업스트림 실패 시 전 청크를 룰 폴백하고 failedBatches를 알린다', async () => {
    const { app } = makeApp('refineFail');
    const { status, body } = await execute(app, 'video.refineSubtitles', {
      segments: [
        { id: 'v-1', originalText: '케이크 먹는 모습' },
        { id: 'v-2', originalText: '바닷가 산책하는 장면' },
      ],
      tone: 'vlog',
      locale: 'ko',
    });
    expect(status).toBe(200);
    const output = outputOf(body);
    const subtitles = output.subtitles as Record<string, string>;
    expect(subtitles['v-1']).toBe('케이크 먹기');
    expect(subtitles['v-2']).toBe('바닷가 산책');
    expect(output.failedBatches).toBe(1);
    expect(output.totalBatches).toBe(1);
  });
});

describe('video jobs helpers', () => {
  test('quick-cut 권장 컷 범위와 룰 정제가 구 클라이언트 규칙과 같다', () => {
    expect(getQuickCutTargetCountRange(5)).toEqual({ min: 1, max: 2 });
    expect(getQuickCutTargetCountRange(30)).toEqual({ min: 4, max: 7 });
    expect(getQuickCutTargetCountRange(120)).toEqual({ min: 8, max: 12 });
    expect(cleanSubtitleRuleBased('최고의 클라이맥스 순간', 'vlog', 'ko')).toBe('소소하고 따뜻한 일상');
  });

  test('카탈로그에 flow가 포함된다', async () => {
    const { app } = makeApp('story');
    const response = await app.handle(new Request('http://localhost/jobs'));
    const body = (await response.json()) as { data: Array<Record<string, unknown>> };
    const entry = body.data.find((j) => j.id === 'video.analyzeHighlights');
    expect(entry).toBeDefined();
    const flow = entry?.flow as Array<Record<string, unknown>>;
    expect(flow).toHaveLength(5);
    expect(flow[0]?.kind).toBe('client');
    expect(flow[flow.length - 1]?.kind).toBe('output');
  });
});

describe('video.synthesizeSpeech', () => {
  test('카탈로그로 음성·형식·타임스탬프를 골라 합성하고 단어 구간을 돌려준다', async () => {
    const { app, calls } = makeApp('voice');
    const { status, body } = await execute(app, 'video.synthesizeSpeech', {
      text: '안녕 월드',
      model: 'tts/model',
      voice: '없는-음성',
    });
    expect(status).toBe(200);
    const output = outputOf(body);
    expect(output.voice).toBe('voice-a');
    const raw = output.raw as Record<string, unknown>;
    expect(raw.audio).toBe('AQID');
    expect(raw.words).toHaveLength(2);

    const catalogCall = calls.find((c) => c.url.includes('/v1/audio/speech/models'));
    expect(catalogCall?.url).toContain('model=tts%2Fmodel');
    const speechCall = calls.find((c) => new URL(c.url).pathname === '/v1/audio/speech');
    expect(speechCall?.body.voice).toBe('voice-a');
    expect(speechCall?.body.response_format).toBe('mp3');
    expect(speechCall?.body.timestamp_granularities).toEqual(['word']);
    expect(speechCall?.body.input).toBe('안녕 월드');
  });

  test('지원 형식이 없으면 mp3로 폴백하고 타임스탬프 미지원이면 요청하지 않는다', async () => {
    const { app, calls } = makeApp('voiceOpusOnly');
    const { status, body } = await execute(app, 'video.synthesizeSpeech', {
      text: '안녕 월드',
      model: 'tts/model',
      voice: 'voice-b',
    });
    expect(status).toBe(200);
    const output = outputOf(body);
    expect(output.voice).toBe('voice-b');
    expect(output.format).toBe('mp3');
    expect(output.audioBase64).toBe('AQID');
    const speechCall = calls.find((c) => new URL(c.url).pathname === '/v1/audio/speech');
    expect(speechCall?.body.response_format).toBe('mp3');
    expect(speechCall?.body.timestamp_granularities).toBeUndefined();
  });

  test('타임스탬프 요청이 거절되면 타임스탬프 없이 다시 시도한다', async () => {
    const { app, calls } = makeApp('voiceRetry');
    const { status, body } = await execute(app, 'video.synthesizeSpeech', {
      text: '안녕 월드',
      model: 'tts/model',
      voice: 'voice-a',
    });
    expect(status).toBe(200);
    const output = outputOf(body);
    expect(output.audioBase64).toBe('AQID');
    const speechCalls = calls.filter((c) => new URL(c.url).pathname === '/v1/audio/speech');
    expect(speechCalls).toHaveLength(2);
    expect(speechCalls[1]?.body.timestamp_granularities).toBeUndefined();
  });
});
