// auth.ts - Bearer 토큰 검증 미들웨어

import { Elysia } from 'elysia';
import { env } from '../config/env.ts';
import { requestLogService } from '../domain/request-log/RequestLogService.ts';

// 인증 실패도 요청 로그(Supabase gateway_request_logs + 인메모리 링버퍼)에 남긴다.
// 이전에는 미들웨어에서 끊겨 ProxyService에 도달하지 않아, 잘못된 시크릿으로 온
// 요청이 로그 UI에 전혀 보이지 않았다. 로깅 실패가 본 요청을 깨지 않는다.
function logAuthFailure(pathname: string, detail: string): void {
  try {
    requestLogService.record({
      ts: new Date().toISOString(),
      provider: 'gateway-auth',
      modelId: pathname,
      keyHash: null,
      keyAlias: null,
      status: 'failure',
      httpStatus: 401,
      category: 'unauthorized',
      latencyMs: null,
      source: 'auth',
      detail,
    });
  } catch {
    // 로깅 실패는 무시한다 (persist 자체도 best-effort).
  }
}

// Elysia 1.4의 훅은 기본값이 'local'이라 플러그인 내부 라우트에만 적용된다.
// 앱 전체 라우트에 적용하려면 'global' 스코프를 명시해야 한다.
export const authMiddleware = new Elysia().onBeforeHandle(
  { as: 'global' },
  ({ request, headers, set }) => {
    if (request.method === 'OPTIONS') {
      return;
    }

    const url = new URL(request.url);
    if (
      url.pathname === '/health' ||
      url.pathname === '/gateway' ||
      url.pathname === '/vault' ||
      url.pathname.startsWith('/v1/models')
    ) {
      return;
    }

    // Anthropic 표준 클라이언트는 Authorization 대신 x-api-key 헤더를 보낸다.
    const anthropicKey = headers['x-api-key'];
    if (anthropicKey && anthropicKey === env.gatewaySecret) {
      return;
    }

    const authHeader = headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
      logAuthFailure(url.pathname, 'Authorization header missing or invalid');
      set.status = 401;
      return {
        error: {
          code: 'UNAUTHORIZED',
          message: 'Authorization header missing or invalid',
          type: 'auth_error',
        },
      };
    }

    const token = authHeader.slice(7);
    if (token !== env.gatewaySecret) {
      logAuthFailure(url.pathname, 'Invalid gateway secret');
      set.status = 401;
      return {
        error: {
          code: 'INVALID_TOKEN',
          message: 'Invalid gateway secret',
          type: 'auth_error',
        },
      };
    }
  }
);
