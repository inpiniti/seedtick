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

// 장시간 실행되는 분석 요청(스크리너·리포트 생성 등)을 고려해 넉넉하게 잡는다.
export const DEFAULT_UPSTREAM_TIMEOUT_MS = 300_000;
// 프록시가 메모리에 버퍼링할 요청 본문 상한 (기본 1MiB).
export const DEFAULT_MAX_REQUEST_BODY_BYTES = 1024 * 1024;

export interface EngineRouteOptions {
  upstreamTimeoutMs?: number;
  maxRequestBodyBytes?: number;
}

function isForwardableHeader(name: string): boolean {
  return !HOP_BY_HOP_HEADERS.has(name.toLowerCase());
}

function isNullBodyStatus(status: number): boolean {
  return status === 204 || status === 205 || status === 304;
}

function payloadTooLargeDetail(maxBytes: number): string {
  return `요청 본문이 최대 ${maxBytes}바이트를 초과했어요.`;
}

// 분석 엔진(FastAPI, ../engine)의 /api/* 요청을 내부 주소로 그대로 넘긴다.
// 경로·쿼리·본문·상태코드를 바꾸지 않아 기존 호출자 계약(스크리너·리포트·타이밍·스케줄러)을 유지한다.
export function createEngineRoute(
  env: ApiGatewayEnv,
  fetchImpl?: typeof fetch,
  options: EngineRouteOptions = {}
) {
  const doFetch = fetchImpl ?? fetch;
  const upstreamTimeoutMs = options.upstreamTimeoutMs ?? DEFAULT_UPSTREAM_TIMEOUT_MS;
  const maxRequestBodyBytes = options.maxRequestBodyBytes ?? DEFAULT_MAX_REQUEST_BODY_BYTES;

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
    let body: ArrayBuffer | undefined;
    if (hasBody) {
      const contentLength = Number(request.headers.get('content-length') ?? '');
      if (Number.isFinite(contentLength) && contentLength > maxRequestBodyBytes) {
        set.status = 413;
        return { detail: payloadTooLargeDetail(maxRequestBodyBytes) };
      }
      body = await request.arrayBuffer();
      if (body.byteLength > maxRequestBodyBytes) {
        set.status = 413;
        return { detail: payloadTooLargeDetail(maxRequestBodyBytes) };
      }
    }

    // 업스트림 타임아웃과 클라이언트 요청 취소(request.signal)를 모두 업스트림 fetch에 전파한다.
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, upstreamTimeoutMs);
    const onClientAbort = () => controller.abort();
    if (request.signal.aborted) {
      controller.abort();
    } else {
      request.signal.addEventListener('abort', onClientAbort, { once: true });
    }

    try {
      const upstream = await doFetch(target, {
        method: request.method,
        headers,
        body,
        redirect: 'manual',
        signal: controller.signal,
      });

      // 본문까지 타임아웃 범위 안에서 읽어 장시간 응답도 안전하게 끊는다.
      const responseBody = isNullBodyStatus(upstream.status)
        ? null
        : await upstream.arrayBuffer();

      const responseHeaders = new Headers();
      upstream.headers.forEach((value, key) => {
        if (isForwardableHeader(key)) responseHeaders.set(key, value);
      });
      responseHeaders.set('access-control-allow-origin', '*');

      return new Response(responseBody, {
        status: upstream.status,
        headers: responseHeaders,
      });
    } catch {
      if (timedOut) {
        set.status = 504;
        return { detail: '분석 엔진 응답 시간이 초과되었어요.' };
      }
      // 연결 실패 또는 클라이언트 요청 취소 모두 502 JSON으로 응답한다.
      set.status = 502;
      return { detail: '분석 엔진에 연결하지 못했어요.' };
    } finally {
      clearTimeout(timer);
      request.signal.removeEventListener('abort', onClientAbort);
    }
  });
}
