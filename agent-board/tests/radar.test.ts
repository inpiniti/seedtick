// radar.test.ts - PM 정기 기술 소식 레더: 출처 수집·실패 무시, 스코어링·중복 제거, 게시글 페이로드, env·스케줄 가드 테스트

import { describe, expect, test } from 'bun:test';
import { resolve } from 'node:path';
import { loadDaemonEnv } from '../src/config/env.ts';
import { isMissingRadarTableError } from '../src/domain/db/SupabaseStore.ts';
import type { Logger } from '../src/domain/logger.ts';
import {
  type RadarRunResult,
  RadarService,
  buildRadarPostBody,
  parsePmRadarEnabled,
  parsePmRadarIntervalHours,
} from '../src/domain/radar/RadarService.ts';
import {
  normalizeRadarUrl,
  scoreRadarCandidate,
  selectRadarItems,
} from '../src/domain/radar/scoring.ts';
import type { RadarCandidate } from '../src/domain/radar/sources.ts';
import { RunnerDaemon } from '../src/domain/runner/RunnerDaemon.ts';
import { InMemoryBoardStore } from './InMemoryBoardStore.ts';

const AGENT_BOARD_ROOT = resolve(import.meta.dir, '..');

function createSilentLogger(): Logger {
  return {
    debug: () => {},
    info: () => {},
    warn: () => {},
    error: () => {},
  };
}

function createCapturingLogger(): Logger & { warnings: string[] } {
  const warnings: string[] = [];
  return {
    warnings,
    debug: () => {},
    info: () => {},
    warn: (message: string) => {
      warnings.push(message);
    },
    error: () => {},
  };
}

function githubTrendingHtml(): string {
  return [
    '<article class="Box-row">',
    '<h2 class="h3 lh-condensed"><a href="/vercel/next.js">vercel / next.js</a></h2>',
    '<p class="col-9 color-fg-muted my-1 pr-4">The React Framework for the Web with AI agent skills</p>',
    '<span class="d-inline-block float-sm-right">1,234 stars today</span>',
    '</article>',
    '<article class="Box-row">',
    '<h2 class="h3 lh-condensed"><a href="/acme/bun-tool">acme / bun-tool</a></h2>',
    '<p class="col-9 color-fg-muted my-1 pr-4">Bun toolkit for sql tooling</p>',
    '<span class="d-inline-block float-sm-right">500 stars today</span>',
    '</article>',
    '<article class="Box-row">',
    '<h2 class="h3 lh-condensed"><a href="/photo/editor">photo / editor</a></h2>',
    '<p class="col-9 color-fg-muted my-1 pr-4">A simple photo editor for desktop</p>',
    '<span class="d-inline-block float-sm-right">10 stars today</span>',
    '</article>',
  ].join('\n');
}

function bestOfJsHtml(): string {
  const project = {
    slug: 'bun-tool',
    name: 'Bun Tool',
    description: 'Bun-first sql toolkit',
    added_at: '2026-01-01',
    created_at: '2025-01-01',
    full_name: 'acme/bun-tool',
    owner_id: 1,
    pushed_at: '2026-01-02',
    contributor_count: 5,
    stars: 1000,
    trends: { daily: 55, weekly: 100, monthly: 200 },
  };
  const escaped = JSON.stringify(project).replace(/"/g, '\\"');
  return `<script>self.__next_f.push([1,"project\\":{${escaped}}"])</script>`;
}

function geekNewsXml(): string {
  return `<?xml version='1.0' encoding='UTF-8'?>
<feed xmlns='http://www.w3.org/2005/Atom'>
<entry>
  <title><![CDATA[Supabase RLS와 TypeScript 타입 안전성 팁]]></title>
  <link rel='alternate' type='text/html' href='https://news.hada.io/topic?id=101&amp;utm_source=geeknews&amp;utm_medium=rss' />
  <content type='html'><![CDATA[<div><p>Supabase RLS 정책을 TypeScript로 안전하게 다루는 방법을 소개합니다.</p></div>]]></content>
</entry>
</feed>`;
}

function hackerNewsItems(): Record<string, unknown> {
  return {
    '1': {
      id: 1,
      type: 'story',
      title: 'Show HN: Elysia MCP agent framework',
      url: 'https://example.com/elysia-agent',
      score: 120,
      descendants: 40,
      by: 'alice',
    },
    '2': {
      id: 2,
      type: 'story',
      title: 'Cooking recipes for busy people',
      url: 'https://example.com/cooking',
      score: 60,
      descendants: 5,
      by: 'bob',
    },
    '3': { id: 3, type: 'comment', text: 'not a story' },
  };
}

interface FetchMockOptions {
  failUrls?: string[];
}

function createRadarFetchMock(options: FetchMockOptions = {}): typeof fetch {
  const hnItems = hackerNewsItems();
  return (async (input: RequestInfo | URL) => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (options.failUrls?.some((prefix) => url.startsWith(prefix))) {
      throw new Error(`network failure for ${url}`);
    }
    if (url.startsWith('https://github.com/trending')) {
      return new Response(githubTrendingHtml(), { status: 200 });
    }
    if (url.startsWith('https://bestofjs.org/projects')) {
      return new Response(bestOfJsHtml(), { status: 200 });
    }
    if (url.startsWith('https://news.hada.io/rss/news')) {
      return new Response(geekNewsXml(), {
        status: 200,
        headers: { 'Content-Type': 'application/atom+xml' },
      });
    }
    if (url === 'https://hacker-news.firebaseio.com/v0/topstories.json') {
      return new Response(JSON.stringify([1, 2, 3]), { status: 200 });
    }
    const hnMatch = url.match(/^https:\/\/hacker-news\.firebaseio\.com\/v0\/item\/(\d+)\.json$/);
    if (hnMatch) {
      const item = hnItems[hnMatch[1] ?? ''];
      if (!item) return new Response('null', { status: 200 });
      return new Response(JSON.stringify(item), { status: 200 });
    }
    return new Response('not found', { status: 404 });
  }) as unknown as typeof fetch;
}

describe('PM 기술 소식 레더 환경변수 파싱', () => {
  test('기본값은 활성 + 168시간(7일)이고 범위(1~720)를 강제한다', () => {
    const env = loadDaemonEnv({}, AGENT_BOARD_ROOT);
    expect(env.pmRadarEnabled).toBe(true);
    expect(env.pmRadarIntervalHours).toBe(168);

    expect(loadDaemonEnv({ PM_RADAR_ENABLED: 'false' }, AGENT_BOARD_ROOT).pmRadarEnabled).toBe(
      false
    );
    expect(loadDaemonEnv({ PM_RADAR_ENABLED: 'FALSE' }, AGENT_BOARD_ROOT).pmRadarEnabled).toBe(
      false
    );
    expect(loadDaemonEnv({ PM_RADAR_ENABLED: '0' }, AGENT_BOARD_ROOT).pmRadarEnabled).toBe(false);
    expect(loadDaemonEnv({ PM_RADAR_ENABLED: 'true' }, AGENT_BOARD_ROOT).pmRadarEnabled).toBe(true);

    expect(
      loadDaemonEnv({ PM_RADAR_INTERVAL_HOURS: '24' }, AGENT_BOARD_ROOT).pmRadarIntervalHours
    ).toBe(24);
    expect(
      loadDaemonEnv({ PM_RADAR_INTERVAL_HOURS: '0' }, AGENT_BOARD_ROOT).pmRadarIntervalHours
    ).toBe(1);
    expect(
      loadDaemonEnv({ PM_RADAR_INTERVAL_HOURS: '9999' }, AGENT_BOARD_ROOT).pmRadarIntervalHours
    ).toBe(720);
    expect(
      loadDaemonEnv({ PM_RADAR_INTERVAL_HOURS: 'abc' }, AGENT_BOARD_ROOT).pmRadarIntervalHours
    ).toBe(168);

    expect(parsePmRadarIntervalHours(undefined)).toBe(168);
    expect(parsePmRadarEnabled(undefined)).toBe(true);
  });
});

describe('기술 소식 스코어링·중복 제거', () => {
  test('키워드 일치가 많을수록 점수가 높고 URL을 정규화한다', () => {
    const strong = scoreRadarCandidate({
      source: 'github-trending',
      sourceLabel: 'GitHub Trending',
      title: 'AI agent skills for TypeScript',
      url: 'https://www.GitHub.com/Vercel/Next.js/?utm_source=newsletter#readme',
      summary: 'MCP toolkit with React support',
      tags: [],
      hotness: 100,
      hotnessLabel: '오늘 +100 stars',
    });
    const weak = scoreRadarCandidate({
      source: 'geeknews',
      sourceLabel: 'GeekNews',
      title: '주말에 가볼 만한 카페',
      url: 'https://example.com/cafe',
      summary: '커피 이야기',
      tags: [],
    });
    expect(strong.matchedKeywords).toEqual(
      expect.arrayContaining(['typescript', 'react', 'next', 'ai', 'agent', 'mcp', 'skill'])
    );
    expect(strong.score).toBeGreaterThan(weak.score);
    expect(strong.normalizedUrl).toBe('https://github.com/vercel/next.js');
    expect(weak.matchedKeywords).toEqual([]);
    // 짧은 키워드(ai)는 단어 중간에서 오탐하지 않는다.
    const falsePositive = scoreRadarCandidate({
      source: 'geeknews',
      sourceLabel: 'GeekNews',
      title: 'She said this was maintainable',
      url: 'https://example.com/said',
      summary: 'plain news',
      tags: [],
    });
    expect(falsePositive.matchedKeywords).not.toContain('ai');
  });

  test('이미 다룬 URL과 후보 간 중복을 제거하고 관련도 상위 항목만 선정한다', () => {
    const candidates: RadarCandidate[] = [
      {
        source: 'github-trending',
        sourceLabel: 'GitHub Trending',
        title: 'acme/bun-tool',
        url: 'https://github.com/acme/bun-tool/',
        summary: 'Bun toolkit',
        tags: [],
        hotness: 500,
      },
      {
        source: 'bestofjs',
        sourceLabel: 'Best of JS',
        title: 'Bun Tool',
        url: 'https://www.github.com/acme/bun-tool?utm_source=x',
        summary: 'Bun toolkit',
        tags: [],
        hotness: 55,
      },
      {
        source: 'geeknews',
        sourceLabel: 'GeekNews',
        title: '이미 다룬 Supabase 글',
        url: 'https://example.com/seen?utm_medium=rss',
        summary: 'Supabase React sql',
        tags: [],
      },
      {
        source: 'geeknews',
        sourceLabel: 'GeekNews',
        title: '관련 없는 글',
        url: 'https://example.com/irrelevant',
        summary: '요리 레시피',
        tags: [],
      },
    ];
    const result = selectRadarItems(candidates, {
      seenUrls: new Set(['https://example.com/seen']),
      limit: 5,
    });
    expect(result.selected.length).toBe(1);
    expect(result.selected[0]?.source).toBe('github-trending');
    expect(result.alreadySeenCount).toBe(1);
    expect(result.duplicateCount).toBe(1);
    expect(result.irrelevantCount).toBe(1);
  });
});

describe('RadarService 출처 수집·게시글 생성', () => {
  test('일부 출처가 실패해도 나머지 소스로 게시글을 만들고 실패 사유는 로그만 남긴다', async () => {
    const store = new InMemoryBoardStore();
    const logger = createCapturingLogger();
    const service = new RadarService(store, {
      logger,
      fetchImpl: createRadarFetchMock({
        failUrls: ['https://github.com/trending', 'https://bestofjs.org', 'https://hacker-news'],
      }),
      now: () => new Date('2027-06-01T09:00:00.000Z'),
    });

    const result = await service.run();
    expect(result.created).toBe(true);
    expect(result.failures.map((f) => f.source).sort()).toEqual(
      ['bestofjs', 'github-trending', 'hackernews'].sort()
    );
    expect(logger.warnings).toContain('기술 소식 레더 출처 수집 실패');
    expect(result.selectedItems.length).toBe(1);
    expect(result.selectedItems[0]?.source).toBe('geeknews');

    const posts = await store.listPosts();
    expect(posts.length).toBe(1);
    const post = posts[0];
    expect(post?.title).toBe('기술 소식 레이더 — 2027-06-01');
    expect(post?.post_type).toBe('report');
    expect(post?.author_type).toBe('system');
    expect(post?.status).toBe('done');
    expect(post?.tags).toEqual(['tech-radar']);
    expect(post?.auto_dispatch_pm).toBe(false);
    expect(post?.body_md).toContain('https://news.hada.io/topic?id=101');
    expect(post?.body_md).toContain('우리 프로젝트 적용 포인트');
    // 실패 사유는 게시글이 아니라 결과·로그에 기록한다.
    expect(post?.body_md).not.toContain('network failure');

    // star-history·youtube는 공식 API/피드가 없어 사유와 함께 제외 목록에 남긴다.
    const skipped = new Map(result.skippedSources.map((s) => [s.source, s.reason]));
    expect(skipped.get('star-history')).toContain('API');
    expect(skipped.get('youtube')).toContain('RSS');
    expect(post?.body_md).toContain('### 수집 제외 출처');
    expect(post?.body_md).toContain('star-history');
  });

  test('globalThis.fetch를 모킹하면 fetch 주입 없이도 실패 무시·수집이 동작한다', async () => {
    const store = new InMemoryBoardStore();
    const originalFetch = globalThis.fetch;
    globalThis.fetch = createRadarFetchMock({ failUrls: ['https://bestofjs.org'] });
    try {
      const service = new RadarService(store, {
        logger: createSilentLogger(),
        now: () => new Date('2027-06-01T09:00:00.000Z'),
      });
      const result = await service.run();
      expect(result.created).toBe(true);
      expect(result.failures.map((f) => f.source)).toEqual(['bestofjs']);
      expect((await store.listPosts()).length).toBe(1);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test('모든 출처를 합쳐 중복 URL을 제거하고 상위 항목만 게시글 페이로드에 담는다', async () => {
    const store = new InMemoryBoardStore();
    const service = new RadarService(store, {
      logger: createSilentLogger(),
      fetchImpl: createRadarFetchMock(),
      now: () => new Date('2027-06-01T09:00:00.000Z'),
      maxItems: 4,
    });

    const result = await service.run();
    expect(result.created).toBe(true);
    expect(result.failures).toEqual([]);
    expect(result.totalCandidates).toBeGreaterThan(4);
    expect(result.selectedItems.length).toBe(4);

    const urls = result.selectedItems.map((item) => normalizeRadarUrl(item.url));
    expect(new Set(urls).size).toBe(urls.length);
    // GitHub Trending과 Best of JS에 동시 등장한 동일 저장소는 한 번만 선정된다.
    expect(urls.filter((u) => u === 'https://github.com/acme/bun-tool').length).toBe(1);
    // 관련도가 낮은 후보는 선정되지 않는다.
    expect(urls).not.toContain('https://github.com/photo/editor');
    expect(urls).not.toContain('https://example.com/cooking');
    // 모든 선정 항목은 하나 이상의 키워드와 일치한다.
    for (const item of result.selectedItems) {
      expect(item.matchedKeywords.length).toBeGreaterThan(0);
      expect(item.applyHint.length).toBeGreaterThan(0);
    }

    const posts = await store.listPosts();
    expect(posts.length).toBe(1);
    const post = posts[0];
    expect(post?.body_md).toContain('## 기술 소식 레이더 — 2027-06-01');
    expect(post?.body_md).toContain('수집 출처');
    expect(post?.body_md).toContain('관련도 점수');
    for (const item of result.selectedItems) {
      expect(post?.body_md).toContain(item.url);
    }
    expect(store.radarItems.length).toBe(result.selectedItems.length);
    expect(store.radarItems.every((item) => item.posted_post_id === post?.id)).toBe(true);
  });

  test('이미 다룬 URL은 재게시하지 않고 주기가 지나야 다시 점검한다', async () => {
    const store = new InMemoryBoardStore();
    let now = new Date('2027-06-01T09:00:00.000Z');
    const service = new RadarService(store, {
      logger: createSilentLogger(),
      fetchImpl: createRadarFetchMock(),
      now: () => now,
    });

    expect(await service.isDue()).toBe(true);
    const first = await service.run();
    expect(first.created).toBe(true);
    expect((await store.listPosts()).length).toBe(1);
    expect(await service.isDue()).toBe(false);

    // 같은 항목만 다시 수집되는 상황: 모두 이미 다룬 URL이라 새 글이 생기지 않는다.
    now = new Date('2027-06-01T10:00:00.000Z');
    const second = await service.run();
    expect(second.created).toBe(false);
    expect(second.postId).toBeNull();
    expect(second.alreadySeenCount).toBeGreaterThan(0);
    expect((await store.listPosts()).length).toBe(1);

    // 주기(168시간)가 지나면 다시 점검 대상이 된다.
    now = new Date(now.getTime() + 169 * 60 * 60 * 1000);
    expect(await service.isDue()).toBe(true);
  });

  test('ab_radar_items 미적용(메서드 없음/예외) 환경에서도 기존 게시글·메모리 폴백으로 동작한다', async () => {
    const store = new InMemoryBoardStore();
    // 테이블 미적용 환경 시뮬레이션: 선택 메서드를 인스턴스에서 제거한다.
    const legacyStore = store as unknown as {
      listRadarItems?: InMemoryBoardStore['listRadarItems'];
      upsertRadarItems?: InMemoryBoardStore['upsertRadarItems'];
    };
    legacyStore.listRadarItems = undefined;
    legacyStore.upsertRadarItems = undefined;

    const service = new RadarService(store, {
      logger: createSilentLogger(),
      fetchImpl: createRadarFetchMock(),
      now: () => new Date('2027-06-01T09:00:00.000Z'),
    });

    const first = await service.run();
    expect(first.created).toBe(true);
    expect((await store.listPosts()).length).toBe(1);

    // 기존 tech-radar 게시글 본문의 URL을 읽어 중복 게시를 막는다.
    const second = await service.run();
    expect(second.created).toBe(false);
    expect((await store.listPosts()).length).toBe(1);

    expect(
      isMissingRadarTableError({ code: 'PGRST205', message: 'Could not find the table' })
    ).toBe(true);
    expect(isMissingRadarTableError({ code: '42P01', message: 'relation does not exist' })).toBe(
      true
    );
    expect(isMissingRadarTableError({ code: 'PGRST205' })).toBe(true);
    expect(isMissingRadarTableError({ code: '23505', message: 'duplicate key' })).toBe(false);
  });

  test('게시글 본문 포맷은 출처 링크·요약·적용 포인트·제외 사유를 포함한다', () => {
    const body = buildRadarPostBody({
      date: '2027-06-01',
      generatedAt: '2027-06-01T09:00:00.000Z',
      items: [
        {
          source: 'github-trending',
          sourceLabel: 'GitHub Trending',
          title: 'acme/bun-tool',
          url: 'https://github.com/acme/bun-tool',
          summary: 'Bun toolkit',
          tags: [],
          hotness: 500,
          hotnessLabel: '오늘 +500 stars',
          normalizedUrl: 'https://github.com/acme/bun-tool',
          score: 12,
          matchedKeywords: ['bun'],
          applyHint: 'Bun·Elysia 백엔드에 적용해 볼 수 있어요.',
        },
      ],
      skippedSources: [{ source: 'youtube', reason: '공식 RSS 없음' }],
    });
    expect(body).toContain('- 출처: GitHub Trending · 오늘 +500 stars');
    expect(body).toContain('- 관련 키워드: `bun`');
    expect(body).toContain('- 우리 프로젝트 적용 포인트: Bun·Elysia 백엔드에 적용해 볼 수 있어요.');
    expect(body).toContain('- youtube: 공식 RSS 없음');
  });
});

describe('RunnerDaemon 기술 소식 레더 스케줄 가드', () => {
  function fakeRadarService(
    overrides: Partial<RadarService> & {
      onIsDue?: () => Promise<boolean>;
      onRun?: () => Promise<RadarRunResult>;
    }
  ): RadarService {
    return {
      isDue: overrides.onIsDue ?? (async () => true),
      run:
        overrides.onRun ??
        (async () => ({
          created: false,
          postId: null,
          postTitle: null,
          selectedItems: [],
          skippedSources: [],
          failures: [],
          totalCandidates: 0,
          alreadySeenCount: 0,
          duplicateCount: 0,
          irrelevantCount: 0,
          summary: 'noop',
        })),
    } as unknown as RadarService;
  }

  test('PM_RADAR_ENABLED=false면 점검을 실행하지 않는다', async () => {
    const store = new InMemoryBoardStore();
    let isDueCalls = 0;
    const env = loadDaemonEnv({ PM_RADAR_ENABLED: 'false' }, AGENT_BOARD_ROOT);
    const daemon = new RunnerDaemon(env, store, {
      logger: createSilentLogger(),
      radarService: fakeRadarService({
        onIsDue: async () => {
          isDueCalls += 1;
          return true;
        },
      }),
    });
    await daemon.runScheduledRadarCheck();
    expect(isDueCalls).toBe(0);
  });

  test('동시 호출 시 in-flight 가드로 점검은 한 번만 실행된다', async () => {
    const store = new InMemoryBoardStore();
    let isDueCalls = 0;
    let runCalls = 0;
    const gate: { release?: () => void } = {};
    const env = loadDaemonEnv({}, AGENT_BOARD_ROOT);
    const daemon = new RunnerDaemon(env, store, {
      logger: createSilentLogger(),
      radarService: fakeRadarService({
        onIsDue: async () => {
          isDueCalls += 1;
          return true;
        },
        onRun: async () => {
          runCalls += 1;
          await new Promise<void>((resolvePromise) => {
            gate.release = resolvePromise;
          });
          return {
            created: false,
            postId: null,
            postTitle: null,
            selectedItems: [],
            skippedSources: [],
            failures: [],
            totalCandidates: 0,
            alreadySeenCount: 0,
            duplicateCount: 0,
            irrelevantCount: 0,
            summary: 'noop',
          };
        },
      }),
    });

    const first = daemon.runScheduledRadarCheck();
    await new Promise((r) => setTimeout(r, 0));
    expect(runCalls).toBe(1);
    const second = daemon.runScheduledRadarCheck();
    await second;
    expect(isDueCalls).toBe(1);
    expect(runCalls).toBe(1);
    gate.release?.();
    await first;
  });

  test('점검 실패는 예외를 삼키고 다음 호출을 막지 않는다', async () => {
    const store = new InMemoryBoardStore();
    let shouldThrow = true;
    let calls = 0;
    const env = loadDaemonEnv({}, AGENT_BOARD_ROOT);
    const daemon = new RunnerDaemon(env, store, {
      logger: createSilentLogger(),
      radarService: fakeRadarService({
        onIsDue: async () => {
          calls += 1;
          if (shouldThrow) throw new Error('boom');
          return false;
        },
      }),
    });
    await daemon.runScheduledRadarCheck();
    expect(calls).toBe(1);
    shouldThrow = false;
    await daemon.runScheduledRadarCheck();
    expect(calls).toBe(2);
  });

  test('tick은 백그라운드로 레더 점검을 트리거한다', async () => {
    const store = new InMemoryBoardStore();
    await store.createUpgradeCheck({
      trigger_type: 'manual',
      checked_at: new Date().toISOString(),
      next_check_at: new Date(Date.now() + 14 * 86400 * 1000).toISOString(),
      status: 'no_changes',
      summary: '초기화',
      findings_json: [],
      applied_changes_json: [],
      snapshot_id: null,
      report_post_id: null,
      error_message: null,
    });
    let isDueCalls = 0;
    const env = loadDaemonEnv({}, AGENT_BOARD_ROOT);
    const daemon = new RunnerDaemon(env, store, {
      logger: createSilentLogger(),
      radarService: fakeRadarService({
        onIsDue: async () => {
          isDueCalls += 1;
          return false;
        },
      }),
    });
    await daemon.tick();
    await new Promise((r) => setTimeout(r, 0));
    expect(isDueCalls).toBe(1);
  });
});
