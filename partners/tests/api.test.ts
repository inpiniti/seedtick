import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { createHmac } from 'node:crypto';
import { get } from 'node:http';
import { KEYWORD_COUNT } from '../src/data/keywords';
import { createApiHandler } from '../src/server/app';

// preload로 등록된 happy-dom이 전역 Response/fetch를 교체해 Bun.serve가 거부해요.
// 이 파일의 테스트 동안에만 원래 전역으로 되돌리고, 끝나면 다시 등록해요.
beforeAll(() => {
  GlobalRegistrator.unregister();
});

afterAll(() => {
  GlobalRegistrator.register();
});

// happy-dom preload이 전역 fetch를 교체하므로,
// API 테스트는 실제 TCP 클라이언트(node:http)로 서버를 호출해요.
async function getJson(
  url: URL,
  headers?: Record<string, string>
): Promise<{ status: number; body: any }> {
  return new Promise((resolve, reject) => {
    get(url, { headers }, (response) => {
      const chunks: Buffer[] = [];
      response.on('data', (chunk: Buffer) => chunks.push(chunk));
      response.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve({ status: response.statusCode ?? 0, body: text ? JSON.parse(text) : null });
      });
    }).on('error', reject);
  });
}

function signTestAuthToken(sub: string, secret: string, expOffsetSec = 3600): string {
  const now = Math.floor(Date.now() / 1000);
  const b64 = (buf: Buffer | string) =>
    (typeof buf === 'string' ? Buffer.from(buf, 'utf8') : buf)
      .toString('base64')
      .replace(/\+/gu, '-')
      .replace(/\//gu, '_')
      .replace(/=+$/u, '');
  const payloadPart = b64(
    JSON.stringify({ iss: 'seedtick-auth', sub, iat: now - 10, exp: now + expOffsetSec, ver: 1 })
  );
  const sig = b64(createHmac('sha256', secret).update(`v1.${payloadPart}`).digest());
  return `v1.${payloadPart}.${sig}`;
}

const servers: ReturnType<typeof Bun.serve>[] = [];

function startServer(
  fetch: typeof globalThis.fetch,
  env: Record<string, string | undefined>,
  options: { retryDelaysMs?: number[]; sleep?: (ms: number) => Promise<void> } = {}
) {
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: createApiHandler({
      env,
      fetcher: fetch,
      sleep: async () => {},
      ...options,
    }),
  });
  servers.push(server);
  return server;
}

type NaverCategoryRequest = {
  category: string;
  keyword: Array<{ name: string; param: string[] }>;
  startDate: string;
};

function naverTrendPayload(request: NaverCategoryRequest) {
  return {
    results: request.keyword.map(({ name, param }, index) => ({
      title: name,
      keyword: param,
      data: [{ period: request.startDate, ratio: index === 0 ? 100 : 50 }],
    })),
  };
}

afterEach(() => {
  for (const server of servers.splice(0)) server.stop(true);
});

describe('GET /api/keywords', () => {
  test('explains missing server credentials without calling providers', async () => {
    let providerCalls = 0;
    const server = startServer(
      (async () => {
        providerCalls += 1;
        return Response.json({});
      }) as unknown as typeof globalThis.fetch,
      {}
    );

    const { status: responseStatus, body } = await getJson(
      new URL('/api/keywords', server.url)
    );

    expect(responseStatus).toBe(503);
    expect(body.error).toContain('NAVER_CLIENT_ID');
    expect(providerCalls).toBe(0);
  });

  test('returns all candidates grouped and ranked within their Naver category', async () => {
    const requests: Array<{ category: string; keyword: Array<{ name: string; param: string[] }> }> =
      [];
    const providerFetch = (async (_input: unknown, init?: { body?: unknown }) => {
      const request = JSON.parse(String(init?.body)) as {
        category: string;
        keyword: Array<{ name: string; param: string[] }>;
        startDate: string;
      };
      requests.push(request);

      return Response.json({
        results: request.keyword.map(({ name, param }, index) => ({
          title: name,
          keyword: param,
          data: [{ period: request.startDate, ratio: index === 0 ? 100 : 50 }],
        })),
      });
    }) as unknown as typeof globalThis.fetch;
    const server = startServer(providerFetch, {
      NAVER_CLIENT_ID: 'test-client-id',
      NAVER_CLIENT_SECRET: 'test-client-secret',
    });

    const { status: responseStatus, body } = await getJson(
      new URL('/api/keywords', server.url)
    );

    expect(responseStatus).toBe(200);
    expect(body.count).toBe(KEYWORD_COUNT);
    expect(body.cached).toBe(false);
    expect(body.categories.length).toBeGreaterThan(1);
    expect(body.categories.every((category: { items: unknown[] }) => category.items.length > 0)).toBe(
      true
    );
    expect(requests.length).toBeGreaterThan(1);
    expect(requests.every((request) => request.keyword.length <= 5)).toBe(true);
    expect(requests.every((request) => request.category.length > 0)).toBe(true);
  });

  test('retries a transient 500 from Naver and still returns keywords', async () => {
    let failedOnce = false;
    let succeededAfterFailure = false;
    const providerFetch = (async (_input: unknown, init?: { body?: unknown }) => {
      const request = JSON.parse(String(init?.body)) as NaverCategoryRequest;
      if (!failedOnce) {
        failedOnce = true;
        return new Response('temporary failure', { status: 500 });
      }
      succeededAfterFailure = true;
      return Response.json(naverTrendPayload(request));
    }) as unknown as typeof globalThis.fetch;
    const server = startServer(providerFetch, {
      NAVER_CLIENT_ID: 'test-client-id',
      NAVER_CLIENT_SECRET: 'test-client-secret',
    });

    const { status: responseStatus, body } = await getJson(
      new URL('/api/keywords', server.url)
    );

    expect(failedOnce).toBe(true);
    expect(succeededAfterFailure).toBe(true);
    expect(responseStatus).toBe(200);
    expect(body.count).toBe(KEYWORD_COUNT);
    expect(body.categories.every((category: { items: unknown[] }) => category.items.length > 0)).toBe(
      true
    );
  });

  test('skips batches that keep failing and returns the remaining categories', async () => {
    let failingBatchCalls = 0;
    const providerFetch = (async (_input: unknown, init?: { body?: unknown }) => {
      const request = JSON.parse(String(init?.body)) as NaverCategoryRequest;
      const terms = request.keyword.map((group) => group.param[0]);
      if (terms.includes('프라이팬')) {
        failingBatchCalls += 1;
        return new Response('bad gateway', { status: 503 });
      }
      return Response.json(naverTrendPayload(request));
    }) as unknown as typeof globalThis.fetch;
    const server = startServer(providerFetch, {
      NAVER_CLIENT_ID: 'test-client-id',
      NAVER_CLIENT_SECRET: 'test-client-secret',
    });

    const { status: responseStatus, body } = await getJson(
      new URL('/api/keywords', server.url)
    );

    expect(responseStatus).toBe(200);
    expect(body.count).toBe(KEYWORD_COUNT);
    expect(body.categories.every((category: { items: unknown[] }) => Array.isArray(category.items))).toBe(
      true
    );
    const totalItems = body.categories.reduce(
      (sum: number, category: { items: unknown[] }) => sum + category.items.length,
      0
    );
    expect(totalItems).toBeGreaterThan(0);
    expect(totalItems).toBeLessThan(KEYWORD_COUNT);
    const returnedTerms = body.categories.flatMap((category: { items: Array<{ term: string }> }) =>
      category.items.map((item) => item.term)
    );
    expect(returnedTerms).not.toContain('프라이팬');
    expect(failingBatchCalls).toBe(3);
  });

  test('returns 502 after retries when every Naver request fails', async () => {
    let providerCalls = 0;
    const server = startServer(
      (async () => {
        providerCalls += 1;
        return new Response('down', { status: 503 });
      }) as unknown as typeof globalThis.fetch,
      {
        NAVER_CLIENT_ID: 'test-client-id',
        NAVER_CLIENT_SECRET: 'test-client-secret',
      }
    );

    const { status: responseStatus, body } = await getJson(
      new URL('/api/keywords', server.url)
    );

    expect(responseStatus).toBe(502);
    expect(body.error).toContain('네이버');
    expect(providerCalls).toBeGreaterThan(1);
  });

  test('keeps concurrent Naver keyword requests capped at a small number', async () => {
    let activeRequests = 0;
    let maxActiveRequests = 0;
    const providerFetch = (async (_input: unknown, init?: { body?: unknown }) => {
      activeRequests += 1;
      maxActiveRequests = Math.max(maxActiveRequests, activeRequests);
      try {
        await new Promise((resolve) => setTimeout(resolve, 5));
        const request = JSON.parse(String(init?.body)) as NaverCategoryRequest;
        return Response.json(naverTrendPayload(request));
      } finally {
        activeRequests -= 1;
      }
    }) as unknown as typeof globalThis.fetch;
    const server = startServer(providerFetch, {
      NAVER_CLIENT_ID: 'test-client-id',
      NAVER_CLIENT_SECRET: 'test-client-secret',
    });

    const { status: responseStatus } = await getJson(new URL('/api/keywords', server.url));

    expect(responseStatus).toBe(200);
    expect(maxActiveRequests).toBeGreaterThan(1);
    expect(maxActiveRequests).toBeLessThanOrEqual(3);
  });

  test('surfaces provider failures instead of returning an empty success response', async () => {
    const server = startServer(
      (async () => new Response('provider unavailable', { status: 429 })) as unknown as typeof globalThis.fetch,
      {
        NAVER_CLIENT_ID: 'test-client-id',
        NAVER_CLIENT_SECRET: 'test-client-secret',
      }
    );

    const { status: responseStatus, body } = await getJson(
      new URL('/api/keywords', server.url)
    );

    expect(responseStatus).toBe(502);
    expect(body.error).toContain('네이버');
  });

  test('stores the first result in Supabase and serves the same-day cache without more Naver calls', async () => {
    let naverCalls = 0;
    let storedPayload: unknown = null;
    const providerFetch = (async (input: unknown, init?: { method?: string; body?: unknown }) => {
      const url = String(input);
      if (url.includes('/rest/v1/partners_keyword_cache')) {
        const method = init?.method ?? 'GET';
        if (method === 'POST') {
          storedPayload = (JSON.parse(String(init?.body)) as { payload: unknown }).payload;
          return new Response(null, { status: 201 });
        }
        if (method === 'DELETE') return new Response(null, { status: 204 });
        return Response.json(storedPayload ? [{ payload: storedPayload }] : []);
      }

      naverCalls += 1;
      const request = JSON.parse(String(init?.body)) as {
        keyword: Array<{ name: string; param: string[] }>;
        startDate: string;
      };
      return Response.json({
        results: request.keyword.map(({ name, param }, index) => ({
          title: name,
          keyword: param,
          data: [{ period: request.startDate, ratio: index === 0 ? 100 : 50 }],
        })),
      });
    }) as unknown as typeof globalThis.fetch;
    const server = startServer(providerFetch, {
      NAVER_CLIENT_ID: 'test-client-id',
      NAVER_CLIENT_SECRET: 'test-client-secret',
      SUPABASE_URL: 'https://test.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-key',
    });

    const first = await getJson(new URL('/api/keywords', server.url));
    const callsAfterFirst = naverCalls;

    expect(first.status).toBe(200);
    expect(first.body.cached).toBe(false);
    expect(first.body.count).toBe(KEYWORD_COUNT);
    expect(callsAfterFirst).toBeGreaterThan(0);
    expect(storedPayload).not.toBeNull();

    const second = await getJson(new URL('/api/keywords', server.url));

    expect(second.status).toBe(200);
    expect(second.body.cached).toBe(true);
    expect(second.body.count).toBe(KEYWORD_COUNT);
    expect(naverCalls).toBe(callsAfterFirst);
  });

  test('ignores a stale-shape cached payload, refetches once, and overwrites it', async () => {
    let naverCalls = 0;
    let storedPayload: unknown = {
      count: 516,
      source: '네이버 쇼핑인사이트',
      generatedAt: '2026-12-22T01:00:00.000Z',
      startDate: '2026-11-22',
      endDate: '2026-12-21',
      comparisonNote: '옛 형식 캐시',
      categories: [{ id: 'living', name: '주방', items: [] }],
    };
    const providerFetch = (async (input: unknown, init?: { method?: string; body?: unknown }) => {
      const url = String(input);
      if (url.includes('/rest/v1/partners_keyword_cache')) {
        const method = init?.method ?? 'GET';
        if (method === 'POST') {
          storedPayload = (JSON.parse(String(init?.body)) as { payload: unknown }).payload;
          return new Response(null, { status: 201 });
        }
        if (method === 'DELETE') return new Response(null, { status: 204 });
        return Response.json(storedPayload ? [{ payload: storedPayload }] : []);
      }

      naverCalls += 1;
      const request = JSON.parse(String(init?.body)) as {
        keyword: Array<{ name: string; param: string[] }>;
        startDate: string;
      };
      return Response.json({
        results: request.keyword.map(({ name, param }, index) => ({
          title: name,
          keyword: param,
          data: [{ period: request.startDate, ratio: index === 0 ? 100 : 50 }],
        })),
      });
    }) as unknown as typeof globalThis.fetch;
    const server = startServer(providerFetch, {
      NAVER_CLIENT_ID: 'test-client-id',
      NAVER_CLIENT_SECRET: 'test-client-secret',
      SUPABASE_URL: 'https://test.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-key',
    });

    const first = await getJson(new URL('/api/keywords', server.url));
    const callsAfterFirst = naverCalls;

    expect(first.status).toBe(200);
    expect(first.body.cached).toBe(false);
    expect(first.body.count).toBe(KEYWORD_COUNT);
    expect(callsAfterFirst).toBeGreaterThan(0);
    expect((storedPayload as { cacheVersion?: number }).cacheVersion).toBe(2);

    const second = await getJson(new URL('/api/keywords', server.url));

    expect(second.body.cached).toBe(true);
    expect(naverCalls).toBe(callsAfterFirst);
  });
});

describe('GET /api/naver-products', () => {
  test('explains missing Naver credentials without calling the provider', async () => {
    let providerCalls = 0;
    const server = startServer(
      (async () => {
        providerCalls += 1;
        return Response.json({});
      }) as unknown as typeof globalThis.fetch,
      {}
    );

    const { status, body } = await getJson(
      new URL('/api/naver-products?keyword=%ED%85%80%EB%B8%94%EB%9F%AC', server.url)
    );

    expect(status).toBe(503);
    expect(body.error).toContain('NAVER_CLIENT_ID');
    expect(providerCalls).toBe(0);
  });

  test('parses shopping search results, strips highlight tags, and skips zero prices', async () => {
    const providerFetch = (async () => {
      return Response.json({
        items: [
          {
            title: '<b>텀블러</b> 1L &quot;특가&quot;',
            link: 'https://search.shopping.naver.com/catalog/2001',
            image: 'https://example.com/naver-tumbler.jpg',
            lprice: 15900,
            hprice: 19900,
            mallName: '스마트스토어A',
            productId: 2001,
          },
          {
            title: '가격 없는 상품',
            link: 'https://search.shopping.naver.com/catalog/2002',
            image: 'https://example.com/no-price.jpg',
            lprice: 0,
            hprice: 0,
            mallName: '스마트스토어B',
            productId: 2002,
          },
        ],
      });
    }) as unknown as typeof globalThis.fetch;
    const server = startServer(providerFetch, {
      NAVER_CLIENT_ID: 'test-client-id',
      NAVER_CLIENT_SECRET: 'test-client-secret',
    });

    const { status, body } = await getJson(
      new URL('/api/naver-products?keyword=%ED%85%80%EB%B8%94%EB%9F%AC', server.url)
    );

    expect(status).toBe(200);
    expect(body.count).toBe(1);
    expect(body.products[0].name).toBe('텀블러 1L "특가"');
    expect(body.products[0].price).toBe(15900);
    expect(body.products[0].source).toBe('naver');
    expect(body.products[0].mallName).toBe('스마트스토어A');
  });

  test('surfaces Naver provider failures as 502', async () => {
    const server = startServer(
      (async () => new Response('forbidden', { status: 403 })) as unknown as typeof globalThis.fetch,
      {
        NAVER_CLIENT_ID: 'test-client-id',
        NAVER_CLIENT_SECRET: 'test-client-secret',
      }
    );

    const { status, body } = await getJson(
      new URL('/api/naver-products?keyword=%ED%85%80%EB%B8%94%EB%9F%AC', server.url)
    );

    expect(status).toBe(502);
    expect(body.error).toContain('네이버');
  });
});

describe('Seedtick Auth 인증 게이트', () => {
  const AUTH_SECRET = 'partners-shared-auth-secret';

  test('AUTH_TOKEN_SECRET이 설정되면 미인증 요청을 401로 막고 유효한 v1 토큰은 통과시킨다', async () => {
    const providerFetch = (async () =>
      Response.json({
        items: [
          {
            title: '텀블러',
            link: 'https://search.shopping.naver.com/catalog/3001',
            image: 'https://example.com/t.jpg',
            lprice: 12000,
            mallName: '테스트몰',
            productId: 3001,
          },
        ],
      })) as unknown as typeof globalThis.fetch;

    const server = startServer(providerFetch, {
      AUTH_TOKEN_SECRET: AUTH_SECRET,
      NAVER_CLIENT_ID: 'id',
      NAVER_CLIENT_SECRET: 'secret',
    });

    const unauthStatus = await getJson(new URL('/api/auth/status', server.url));
    expect(unauthStatus.status).toBe(200);
    expect(unauthStatus.body).toEqual({ authRequired: true, authenticated: false });

    const unauthKeywords = await getJson(new URL('/api/keywords', server.url));
    expect(unauthKeywords.status).toBe(401);
    expect(unauthKeywords.body.code).toBe('UNAUTHORIZED');

    const badToken = signTestAuthToken('owner', 'wrong-secret');
    const badRes = await getJson(
      new URL('/api/naver-products?keyword=%ED%85%80%EB%B8%94%EB%9F%AC', server.url),
      { Authorization: `Bearer ${badToken}` }
    );
    expect(badRes.status).toBe(401);

    const validToken = signTestAuthToken('owner', AUTH_SECRET);
    const authStatus = await getJson(new URL('/api/auth/status', server.url), {
      Authorization: `Bearer ${validToken}`,
    });
    expect(authStatus.status).toBe(200);
    expect(authStatus.body.authRequired).toBe(true);
    expect(authStatus.body.authenticated).toBe(true);
    expect(authStatus.body.sub).toBe('owner');

    const okRes = await getJson(
      new URL('/api/naver-products?keyword=%ED%85%80%EB%B8%94%EB%9F%AC', server.url),
      { Authorization: `Bearer ${validToken}` }
    );
    expect(okRes.status).toBe(200);
    expect(okRes.body.count).toBe(1);
  });
});
