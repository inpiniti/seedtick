import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { get } from 'node:http';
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
async function getJson(url: URL): Promise<{ status: number; body: any }> {
  return new Promise((resolve, reject) => {
    get(url, (response) => {
      const chunks: Buffer[] = [];
      response.on('data', (chunk: Buffer) => chunks.push(chunk));
      response.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve({ status: response.statusCode ?? 0, body: text ? JSON.parse(text) : null });
      });
    }).on('error', reject);
  });
}

const servers: ReturnType<typeof Bun.serve>[] = [];

function startServer(fetch: typeof globalThis.fetch, env: Record<string, string | undefined>) {
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: createApiHandler({ env, fetcher: fetch }),
  });
  servers.push(server);
  return server;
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

  test('returns all 200 candidates grouped and ranked within their Naver category', async () => {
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
    expect(body.count).toBe(200);
    expect(body.categories.length).toBeGreaterThan(1);
    expect(body.categories.every((category: { items: unknown[] }) => category.items.length > 0)).toBe(
      true
    );
    expect(requests.length).toBeGreaterThan(1);
    expect(requests.every((request) => request.keyword.length <= 5)).toBe(true);
    expect(requests.every((request) => request.category.length > 0)).toBe(true);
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
});
