import { describe, expect, test } from 'bun:test';
import { createApp } from '../src/app.ts';
import type { ApiGatewayEnv } from '../src/config/env.ts';
import { createHypeScheduler, nextKstCollectTime } from '../src/domain/hypeScheduler.ts';
import { kstDateString } from '../src/domain/jobs/youtubeJobs.ts';

const testEnv: ApiGatewayEnv = {
  port: 7860,
  nodeEnv: 'test',
  isProduction: false,
  apiGatewaySecret: 'test-secret',
  upstreamGatewayUrl: 'http://gateway.test',
  upstreamGatewaySecret: 'upstream-secret',
  supabaseUrl: 'http://supabase.test',
  supabaseKey: 'env-service-key',
  hypeSupabaseUrl: 'http://hype.test',
  hypeSupabaseKey: 'hype-key',
  hypeSummaryLimit: 20,
};

function shelfItem(videoId: string, title: string, channel: string, channelId: string) {
  return {
    gridVideoRenderer: {
      videoId,
      title: { runs: [{ text: title }] },
      shortBylineText: {
        runs: [{ text: channel, navigationEndpoint: { browseEndpoint: { browseId: channelId } } }],
      },
      badges: [{ metadataBadgeRenderer: { label: '하이프 순위 1위' } }],
    },
  };
}

const feedData = {
  contents: {
    twoColumnBrowseResultsRenderer: {
      tabs: [
        {
          tabRenderer: {
            title: '하이프',
            selected: true,
            content: {
              sectionListRenderer: {
                contents: [
                  {
                    itemSectionRenderer: {
                      contents: [
                        {
                          shelfRenderer: {
                            title: { simpleText: 'Top 100' },
                            content: {
                              horizontalListRenderer: {
                                items: [
                                  shelfItem('aaaaaaaaaaa', '1위 영상', '채널A', 'UCaaaaaaaaa'),
                                ],
                              },
                            },
                            menu: {
                              menuRenderer: {
                                topLevelButtons: [
                                  {
                                    buttonRenderer: {
                                      navigationEndpoint: {
                                        browseEndpoint: { browseId: 'VLOLHtest123' },
                                      },
                                    },
                                  },
                                ],
                              },
                            },
                          },
                        },
                      ],
                    },
                  },
                ],
              },
            },
          },
        },
      ],
    },
  },
};

function lockup(contentId: string, title: string, channel: string, channelId: string) {
  return {
    lockupViewModel: {
      contentId,
      contentImage: { thumbnailViewModel: { overlays: [] } },
      metadata: {
        lockupMetadataViewModel: {
          title: { content: title },
          metadata: {
            contentMetadataViewModel: {
              metadataRows: [
                {
                  metadataParts: [
                    {
                      text: {
                        content: channel,
                        commandRuns: [
                          {
                            onTap: {
                              innertubeCommand: { browseEndpoint: { browseId: channelId } },
                            },
                          },
                        ],
                      },
                    },
                  ],
                },
                {
                  metadataParts: [
                    { text: { content: '조회수 1만회' } },
                    { text: { content: '3일 전' } },
                  ],
                },
              ],
            },
          },
        },
      },
    },
  };
}

const playlistData = {
  contents: [
    lockup('aaaaaaaaaaa', '1위 영상', '채널A', 'UCaaaaaaaaa'),
    lockup('bbbbbbbbbbb', '2위 영상', '채널B', 'UCbbbbbbbbb'),
  ],
};

const watchPlayer = {
  videoDetails: {
    title: '1위 영상',
    author: '채널A',
    channelId: 'UCaaaaaaaaa',
    lengthSeconds: '100',
    shortDescription: '영상 설명입니다.',
  },
  captions: { playerCaptionsTracklistRenderer: { captionTracks: [] } },
};

interface StoredVideo extends Record<string, unknown> {
  video_id: string;
  summary_core?: string | null;
}

function createHarness(options: { brokenWatch?: boolean; failChat?: boolean } = {}) {
  const videos = new Map<string, StoredVideo>();
  const snapshots: Array<Record<string, unknown>> = [];
  const entries: Array<Record<string, unknown>> = [];
  let snapshotSeq = 0;
  const chatBodies: Array<Record<string, unknown>> = [];

  const jsonResponse = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json', 'content-range': '0-0/1' },
    });

  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const parsed = new URL(url);
    const method = init?.method ?? 'GET';
    const bodyText = typeof init?.body === 'string' ? init.body : '';

    if (parsed.pathname === '/v1/chat/completions') {
      chatBodies.push(JSON.parse(bodyText || '{}') as Record<string, unknown>);
      if (options.failChat) return jsonResponse({ error: 'llm down' }, 500);
      return jsonResponse({
        choices: [
          {
            message: {
              content: JSON.stringify({
                core: '핵심 요약입니다.',
                timeline: ['시작'],
                hypeFactors: ['반응 요인'],
                keywords: ['키워드'],
              }),
            },
          },
        ],
      });
    }

    if (parsed.pathname === '/feed/hype') {
      return new Response(`<script>var ytInitialData = ${JSON.stringify(feedData)};</script>`, {
        headers: { 'content-type': 'text/html' },
      });
    }
    if (parsed.pathname === '/playlist') {
      return new Response(`<script>var ytInitialData = ${JSON.stringify(playlistData)};</script>`, {
        headers: { 'content-type': 'text/html' },
      });
    }
    if (parsed.pathname === '/watch') {
      if (options.brokenWatch) {
        return new Response('<html><body>watch page parse failed</body></html>', {
          headers: { 'content-type': 'text/html' },
        });
      }
      return new Response(
        `<script>var ytInitialPlayerResponse = ${JSON.stringify(watchPlayer)};</script>`,
        { headers: { 'content-type': 'text/html' } }
      );
    }

    if (parsed.pathname === '/rest/v1/videos') {
      if (method === 'POST') {
        const rows = JSON.parse(bodyText || '[]') as StoredVideo[];
        for (const row of rows)
          videos.set(row.video_id, { ...(videos.get(row.video_id) ?? {}), ...row });
        return jsonResponse(rows, 201);
      }
      if (method === 'PATCH') {
        const videoId = (parsed.searchParams.get('video_id') ?? 'eq.').replace('eq.', '');
        const values = JSON.parse(bodyText || '{}') as Record<string, unknown>;
        const current = videos.get(videoId);
        if (current) videos.set(videoId, { ...current, ...values });
        return jsonResponse([values]);
      }
      return jsonResponse([...videos.values()]);
    }

    if (parsed.pathname === '/rest/v1/snapshots') {
      if (method === 'POST') {
        const rows = JSON.parse(bodyText || '[]') as Array<Record<string, unknown>>;
        const row = rows[0] ?? {};
        const existing = snapshots.find(
          (item) => item.snapshot_date === row.snapshot_date && item.country === row.country
        );
        const saved = existing ? { ...existing, ...row } : { ...row, id: `snap-${++snapshotSeq}` };
        if (!existing) snapshots.push(saved);
        else Object.assign(existing, saved);
        const headers = init?.headers as Record<string, string> | undefined;
        if (String(headers?.Accept ?? '').includes('pgrst.object')) return jsonResponse(saved, 201);
        return jsonResponse([saved], 201);
      }
      const dateFilter = parsed.searchParams.get('snapshot_date');
      let rows = [...snapshots].sort((a, b) =>
        String(b.snapshot_date).localeCompare(String(a.snapshot_date))
      );
      if (dateFilter?.startsWith('eq.'))
        rows = rows.filter((row) => row.snapshot_date === dateFilter.slice(3));
      return jsonResponse(rows);
    }

    if (parsed.pathname === '/rest/v1/snapshot_entries') {
      if (method === 'POST') {
        const rows = JSON.parse(bodyText || '[]') as Array<Record<string, unknown>>;
        entries.push(...rows);
        return jsonResponse(rows, 201);
      }
      if (method === 'DELETE') {
        const snapshotId = (parsed.searchParams.get('snapshot_id') ?? 'eq.').replace('eq.', '');
        for (let i = entries.length - 1; i >= 0; i--) {
          if (entries[i]?.snapshot_id === snapshotId) entries.splice(i, 1);
        }
        return jsonResponse([]);
      }
      const query = parsed.searchParams.get('snapshot_id') ?? '';
      const snapshotId = query.replace('eq.', '');
      const rows = entries
        .filter((entry) => entry.snapshot_id === snapshotId)
        .sort((a, b) => Number(a.rank) - Number(b.rank))
        .map((entry) => ({
          board: entry.board,
          topic: entry.topic,
          rank: entry.rank,
          badge_label: entry.badge_label,
          videos: videos.get(String(entry.video_id)) ?? null,
        }));
      return jsonResponse(rows);
    }

    return jsonResponse({ error: `unhandled ${url}` }, 404);
  }) as typeof fetch;

  const app = createApp({ env: testEnv, fetchImpl, webDistDir: 'C:\\nonexistent-dist' });
  return { app, videos, snapshots, entries, chatBodies };
}

async function executeJob(
  app: ReturnType<typeof createApp>,
  jobId: string,
  input: Record<string, unknown>
) {
  const response = await app.handle(
    new Request(`http://localhost/jobs/${jobId}/execute`, {
      method: 'POST',
      headers: { authorization: 'Bearer test-secret', 'content-type': 'application/json' },
      body: JSON.stringify({ input }),
    })
  );
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

async function executeCollect(app: ReturnType<typeof createApp>, input: Record<string, unknown>) {
  return executeJob(app, 'youtube.hypeCollectDaily', input);
}

describe('youtube.hypeCollectDaily', () => {
  test('collects snapshot, entries and one summary into hype supabase', async () => {
    const { app, videos, snapshots, entries, chatBodies } = createHarness();
    const { status, body } = await executeCollect(app, { summaryLimit: 1 });
    expect(status).toBe(200);
    expect(body.output).toMatchObject({
      country: 'KR',
      boardCount: 1,
      entryCount: 2,
      videoCount: 2,
      summariesCreated: 1,
      summariesFailed: 0,
    });
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0]?.snapshot_date).toBe(kstDateString());
    expect(entries).toHaveLength(2);
    expect(videos.size).toBe(2);
    expect([...videos.values()].filter((video) => video.summary_core)).toHaveLength(1);
    expect(chatBodies).toHaveLength(1);
  });

  test('falls back to title/channel/description when transcript fetch fails', async () => {
    const { app, videos, chatBodies } = createHarness({ brokenWatch: true });
    const { status, body } = await executeCollect(app, { summaryLimit: 1 });
    expect(status).toBe(200);
    expect(body.output).toMatchObject({ summariesCreated: 1, summariesFailed: 0 });
    expect((body.output as Record<string, unknown>).summariesFailedReasons).toEqual([]);
    expect(chatBodies).toHaveLength(1);
    const prompt = JSON.stringify(chatBodies[0]);
    expect(prompt).toContain('영상 제목: 1위 영상');
    expect(prompt).toContain('채널명: 채널A');
    expect(prompt).toContain('자료 종류: 설명란');
    const summarized = [...videos.values()].find((video) => video.video_id === 'aaaaaaaaaaa');
    expect(summarized?.summary_core).toBe('핵심 요약입니다.');
    expect(summarized?.summary_source).toBe('description');
  });

  test('records failure reasons and retries LLM once', async () => {
    const { app, chatBodies } = createHarness({ failChat: true });
    const { status, body } = await executeCollect(app, { summaryLimit: 1 });
    expect(status).toBe(200);
    const output = body.output as Record<string, unknown>;
    expect(output).toMatchObject({ summariesCreated: 0, summariesFailed: 1 });
    expect(chatBodies).toHaveLength(2);
    const reasons = output.summariesFailedReasons as Array<Record<string, unknown>>;
    expect(reasons).toHaveLength(1);
    expect(reasons[0]).toMatchObject({ videoId: 'aaaaaaaaaaa', stage: 'llm' });
    expect(typeof reasons[0]?.message).toBe('string');
    expect(String(reasons[0]?.message).length).toBeGreaterThan(0);
    expect(String(reasons[0]?.message).length).toBeLessThanOrEqual(300);
  });

  test('public hype routes serve dates and snapshot from gateway', async () => {
    const { app } = createHarness();
    await executeCollect(app, { summaryLimit: 0 });

    const datesResponse = await app.handle(new Request('http://localhost/hype/dates'));
    expect(datesResponse.status).toBe(200);
    const datesBody = (await datesResponse.json()) as { data: string[] };
    expect(datesBody.data[0]).toBe(kstDateString());

    const snapshotResponse = await app.handle(
      new Request(`http://localhost/hype/snapshot?date=${kstDateString()}`)
    );
    expect(snapshotResponse.status).toBe(200);
    const snapshotBody = (await snapshotResponse.json()) as {
      boards: Array<{ board: string; entries: Array<{ videoId: string; summary: unknown }> }>;
      previousRanks: Record<string, number>;
    };
    expect(snapshotBody.boards[0]?.board).toBe('overall');
    expect(snapshotBody.boards[0]?.entries).toHaveLength(2);
    expect(snapshotBody.boards[0]?.entries[0]?.videoId).toBe('aaaaaaaaaaa');
    expect(snapshotBody.previousRanks).toEqual({});
  });

  test('hype routes return 503 when hype supabase is not configured', async () => {
    const fetchImpl = (async () => new Response('{}', { status: 200 })) as unknown as typeof fetch;
    const app = createApp({
      env: {
        ...testEnv,
        hypeSupabaseUrl: undefined,
        hypeSupabaseKey: undefined,
        supabaseUrl: '',
        supabaseKey: '',
      },
      fetchImpl,
      webDistDir: 'C:\\nonexistent-dist',
    });
    const response = await app.handle(new Request('http://localhost/hype/dates'));
    expect(response.status).toBe(503);
  });

  test('hype routes return 503 CONFIG_MISSING when schema table is missing (PGRST205)', async () => {
    const fetchImpl = (async () =>
      new Response(
        JSON.stringify({
          code: 'PGRST205',
          details: null,
          hint: null,
          message: "Could not find the table 'public.snapshots' in the schema cache",
        }),
        { status: 404, headers: { 'content-type': 'application/json' } }
      )) as unknown as typeof fetch;
    const app = createApp({
      env: testEnv,
      fetchImpl,
      webDistDir: 'C:\\nonexistent-dist',
    });
    const response = await app.handle(new Request('http://localhost/hype/dates'));
    expect(response.status).toBe(503);
    const body = (await response.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe('CONFIG_MISSING');
    expect(body.error.message).toContain('snapshots');
  });
});

describe('youtube.hypeSummarize', () => {
  test('summarizes only videos without summary_core and writes no snapshot', async () => {
    const { app, videos, snapshots, chatBodies } = createHarness();
    videos.set('aaaaaaaaaaa', {
      video_id: 'aaaaaaaaaaa',
      title: '이미 요약된 영상',
      channel_name: '채널A',
      description: '설명 A',
      summary_core: '기존 요약',
    });
    videos.set('bbbbbbbbbbb', {
      video_id: 'bbbbbbbbbbb',
      title: '요약 없는 영상',
      channel_name: '채널B',
      description: '설명 B',
      summary_core: null,
    });

    const { status, body } = await executeJob(app, 'youtube.hypeSummarize', {});
    expect(status).toBe(200);
    expect(body.output).toMatchObject({
      candidates: 1,
      summariesCreated: 1,
      summariesFailed: 0,
      summariesFailedReasons: [],
    });
    expect(chatBodies).toHaveLength(1);
    expect(snapshots).toHaveLength(0);
    expect(videos.get('aaaaaaaaaaa')?.summary_core).toBe('기존 요약');
    expect(videos.get('bbbbbbbbbbb')?.summary_core).toBe('핵심 요약입니다.');
  });
});

describe('hype scheduler', () => {
  test('nextKstCollectTime lands on 23:50 KST', () => {
    // 2026-12-17 23:49 KST = 14:49 UTC
    expect(nextKstCollectTime(new Date('2026-12-17T14:49:00Z')).toISOString()).toBe(
      '2026-12-17T14:50:00.000Z'
    );
    // 2026-12-17 23:51 KST = 14:51 UTC → 다음 날
    expect(nextKstCollectTime(new Date('2026-12-17T14:51:00Z')).toISOString()).toBe(
      '2026-12-18T14:50:00.000Z'
    );
  });

  test('catches up immediately when today 23:50 already passed', async () => {
    let calls = 0;
    const scheduler = createHypeScheduler({
      enabled: true,
      now: () => new Date('2026-12-17T14:55:00Z'), // 12-17 23:55 KST (23:50을 막 지난 시점)
      collect: async () => {
        calls += 1;
        return { ok: true };
      },
      log: () => {},
      logError: () => {},
    });
    scheduler.start();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(calls).toBe(1);
  });

  test('retries after failure and does not rerun the same day after success', async () => {
    let calls = 0;
    const errorLogs: string[] = [];
    const scheduler = createHypeScheduler({
      enabled: true,
      now: () => new Date('2026-12-17T14:55:00Z'), // 12-17 23:55 KST
      collect: async () => {
        calls += 1;
        if (calls === 1) throw new Error('temporary failure');
        return { ok: true };
      },
      retryBaseDelayMs: 5,
      retryMaxDelayMs: 20,
      maxRetries: 3,
      log: () => {},
      logError: (message) => {
        errorLogs.push(message);
      },
    });
    scheduler.start();
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(calls).toBe(2);
    expect(errorLogs.some((message) => message.includes('collect failed'))).toBe(true);

    // 성공으로 확정된 뒤에는 같은 날 다시 시도하지 않는다.
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(calls).toBe(2);
  });

  test('gives up after exceeding the retry limit', async () => {
    let calls = 0;
    const errorLogs: string[] = [];
    const scheduler = createHypeScheduler({
      enabled: true,
      now: () => new Date('2026-12-17T14:55:00Z'),
      collect: async () => {
        calls += 1;
        throw new Error('persistent failure');
      },
      retryBaseDelayMs: 5,
      retryMaxDelayMs: 10,
      maxRetries: 2,
      log: () => {},
      logError: (message) => {
        errorLogs.push(message);
      },
    });
    scheduler.start();
    await new Promise((resolve) => setTimeout(resolve, 120));
    // 첫 시도 + 재시도 2회 = 총 3회에서 멈춘다.
    expect(calls).toBe(3);
    expect(errorLogs.some((message) => message.includes('gave up'))).toBe(true);

    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(calls).toBe(3);
  });

  test('disabled scheduler does nothing', async () => {
    let calls = 0;
    const scheduler = createHypeScheduler({
      enabled: false,
      now: () => new Date('2026-12-17T16:00:00Z'),
      collect: async () => {
        calls += 1;
      },
      log: () => {},
      logError: () => {},
    });
    scheduler.start();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(calls).toBe(0);
  });
});
