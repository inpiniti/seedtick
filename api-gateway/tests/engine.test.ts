import { describe, expect, test } from 'bun:test';
import { createApp } from '../src/app.ts';
import type { ApiGatewayEnv } from '../src/config/env.ts';
import type { EngineRouteOptions } from '../src/routes/engine.ts';

const baseEnv: ApiGatewayEnv = {
  port: 7860,
  nodeEnv: 'test',
  isProduction: false,
  apiGatewaySecret: 'test-secret',
  upstreamGatewayUrl: 'http://gateway.test',
  upstreamGatewaySecret: 'upstream-secret',
  supabaseUrl: 'http://supabase.test',
  supabaseKey: 'env-service-key',
  engineUrl: 'http://engine.test',
};

const noDist = 'C:\\nonexistent-api-gateway-dist';

function makeApp(env: ApiGatewayEnv, fetchImpl: typeof fetch, engineProxy?: EngineRouteOptions) {
  return createApp({ env, fetchImpl, webDistDir: noDist, engineProxy });
}

describe('engine proxy (/api/*)', () => {
  test('forwards path, query and method to the engine', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(input), init });
      return new Response(JSON.stringify({ items: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    const app = makeApp(baseEnv, fetchImpl);
    const response = await app.handle(
      new Request('http://localhost/api/timing/benchmark?period=1y')
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('access-control-allow-origin')).toBe('*');
    expect(await response.json()).toEqual({ items: [] });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('http://engine.test/api/timing/benchmark?period=1y');
    expect(calls[0].init?.method).toBe('GET');
  });

  test('forwards multi-segment path and query string', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(input), init });
      return new Response(JSON.stringify({ ticker: 'NVDA', bars: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    const app = makeApp(baseEnv, fetchImpl);
    const response = await app.handle(
      new Request('http://localhost/api/screener/chart/NVDA?range=6mo&interval=1d')
    );

    expect(response.status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('http://engine.test/api/screener/chart/NVDA?range=6mo&interval=1d');
    expect(calls[0].init?.method).toBe('GET');
    expect(await response.json()).toEqual({ ticker: 'NVDA', bars: [] });
  });

  test('forwards deeply nested path segments on POST', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(input), init });
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    const app = makeApp(baseEnv, fetchImpl);
    const response = await app.handle(
      new Request('http://localhost/api/timing/rounds/round-123/records', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ticker: 'AAPL' }),
      })
    );

    expect(response.status).toBe(200);
    expect(calls[0].url).toBe('http://engine.test/api/timing/rounds/round-123/records');
    expect(calls[0].init?.method).toBe('PATCH');
  });

  test('forwards request body and authorization header on POST', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(input), init });
      return new Response(JSON.stringify({ success: true }), {
        status: 201,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    const app = makeApp(baseEnv, fetchImpl);
    const response = await app.handle(
      new Request('http://localhost/api/timing/rounds', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer admin-jwt' },
        body: JSON.stringify({ benchmark: 'sp500' }),
      })
    );

    expect(response.status).toBe(201);
    const headers = new Headers(calls[0].init?.headers);
    expect(headers.get('authorization')).toBe('Bearer admin-jwt');
    expect(headers.get('content-type')).toBe('application/json');
    expect(String(calls[0].init?.body)).not.toBe('');
  });

  test('returns 503 when the engine URL is not configured', async () => {
    let called = false;
    const fetchImpl = (async () => {
      called = true;
      return new Response('{}');
    }) as unknown as typeof fetch;

    const app = makeApp({ ...baseEnv, engineUrl: undefined }, fetchImpl);
    const response = await app.handle(new Request('http://localhost/api/screener/run'));

    expect(response.status).toBe(503);
    expect(called).toBe(false);
  });

  test('returns 502 JSON detail when the engine is unreachable', async () => {
    const fetchImpl = (async () => {
      throw new Error('connect ECONNREFUSED');
    }) as unknown as typeof fetch;

    const app = makeApp(baseEnv, fetchImpl);
    const response = await app.handle(new Request('http://localhost/api/screener/run'));

    expect(response.status).toBe(502);
    const body = (await response.json()) as Record<string, unknown>;
    expect(typeof body.detail).toBe('string');
  });

  test('returns 413 JSON detail when the request body exceeds the limit', async () => {
    let called = false;
    const fetchImpl = (async () => {
      called = true;
      return new Response('{}');
    }) as unknown as typeof fetch;

    const app = makeApp(baseEnv, fetchImpl, { maxRequestBodyBytes: 16 });
    const response = await app.handle(
      new Request('http://localhost/api/report/generate', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ticker: 'NVDA', padding: 'x'.repeat(64) }),
      })
    );

    expect(response.status).toBe(413);
    expect(called).toBe(false);
    const body = (await response.json()) as Record<string, unknown>;
    expect(typeof body.detail).toBe('string');
  });

  test('returns 504 JSON detail when the upstream times out and aborts the upstream call', async () => {
    let aborted = false;
    const fetchImpl = (async (_input: string | URL | Request, init?: RequestInit) => {
      return await new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal;
        const fail = () => {
          aborted = true;
          reject(new DOMException('The operation timed out.', 'TimeoutError'));
        };
        if (signal?.aborted) {
          fail();
          return;
        }
        signal?.addEventListener('abort', fail, { once: true });
      });
    }) as typeof fetch;

    const app = makeApp(baseEnv, fetchImpl, { upstreamTimeoutMs: 20 });
    const response = await app.handle(new Request('http://localhost/api/screener/chart/NVDA'));

    expect(response.status).toBe(504);
    expect(aborted).toBe(true);
    const body = (await response.json()) as Record<string, unknown>;
    expect(typeof body.detail).toBe('string');
  });
});

describe('health includes engine status', () => {
  test('merges engine health fields when the engine responds', async () => {
    const fetchImpl = (async (input: string | URL | Request) => {
      expect(String(input)).toBe('http://engine.test/health');
      return new Response(
        JSON.stringify({
          status: 'healthy',
          env: 'production',
          dry_run: false,
          us_market_today: { is_open: true, status_text: '정규장' },
          kr_market_today: { is_open: false, status_text: '휴장' },
        }),
        { headers: { 'content-type': 'application/json' } }
      );
    }) as typeof fetch;

    const app = makeApp(baseEnv, fetchImpl);
    const response = await app.handle(new Request('http://localhost/health'));

    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      ok: true,
      service: 'api-gateway',
      engine: 'up',
      status: 'healthy',
      env: 'production',
      dry_run: false,
      us_market_today: { is_open: true, status_text: '정규장' },
    });
  });

  test('returns 503 and reports engine down when unreachable', async () => {
    const fetchImpl = (async () => {
      throw new Error('connect ECONNREFUSED');
    }) as unknown as typeof fetch;

    const app = makeApp(baseEnv, fetchImpl);
    const response = await app.handle(new Request('http://localhost/health'));

    expect(response.status).toBe(503);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toMatchObject({ ok: false, service: 'api-gateway', engine: 'down' });
    expect(body.status).toBe('unhealthy');
  });
});
