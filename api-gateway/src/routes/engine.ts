import { Elysia } from 'elysia';
import type { ApiGatewayEnv } from '../config/env.ts';

// 요청/응답을 그대로 중계할 때는 전송 계층 전용 헤더를 넘기지 않는다.
const HOP_BY_HOP_HEADERS = new Set([
  'host',
  'connection',
  'content-length',
  'transfer-encoding',
  'keep-alive',
  'upgrade',
  'te',
  'trailer',
  'proxy-authorization',
  'proxy-connection',
]);

function isForwardableHeader(name: string): boolean {
  return !HOP_BY_HOP_HEADERS.has(name.toLowerCase());
}

// 분석 엔진(FastAPI, ../engine)의 /api/* 요청을 내부 주소로 그대로 넘긴다.
// 경로·쿼리·본문·상태코드를 바꾸지 않아 기존 호출자 계약(스크리너·리포트·타이밍·스케줄러)을 유지한다.
export function createEngineRoute(env: ApiGatewayEnv, fetchImpl?: typeof fetch) {
  const doFetch = fetchImpl ?? fetch;
  return new Elysia().all('/api/*', async ({ request, set }) => {
    if (!env.engineUrl) {
      set.status = 503;
      return { detail: '분석 엔진 주소(ANALYZER_ENGINE_URL)가 설정되지 않았어요.' };
    }

    const incoming = new URL(request.url);
    const target = `${env.engineUrl}${incoming.pathname}${incoming.search}`;

    const headers = new Headers();
    request.headers.forEach((value, key) => {
      if (isForwardableHeader(key)) headers.set(key, value);
    });
    headers.set('host', new URL(env.engineUrl).host);

    const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
    try {
      const upstream = await doFetch(target, {
        method: request.method,
        headers,
        body: hasBody ? await request.arrayBuffer() : undefined,
        redirect: 'manual',
      });

      const responseHeaders = new Headers();
      upstream.headers.forEach((value, key) => {
        if (isForwardableHeader(key)) responseHeaders.set(key, value);
      });
      responseHeaders.set('access-control-allow-origin', '*');

      return new Response(upstream.body, {
        status: upstream.status,
        headers: responseHeaders,
      });
    } catch {
      set.status = 502;
      return { detail: '분석 엔진에 연결하지 못했어요.' };
    }
  });
}
