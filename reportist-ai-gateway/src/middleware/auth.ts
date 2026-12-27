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

// 게이트웨이 시크릿(Bearer 또는 x-api-key)으로 인증됐는지 본다.
// 시크릿이 비어 있으면 절대 인증으로 보지 않아, 미설정 상태가 전체 키 노출로 이어지지 않는다.
export function isGatewayAuthenticated(headers: Record<string, string | undefined>): boolean {
  if (!env.gatewaySecret) return false;
  if (headers['x-api-key'] && headers['x-api-key'] === env.gatewaySecret) return true;
  const authHeader = headers.authorization;
  return Boolean(authHeader?.startsWith('Bearer ') && authHeader.slice(7) === env.gatewaySecret);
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
      url.pathname.startsWith('/v1/models') ||
      (request.method === 'GET' && url.pathname.startsWith('/gateway/media/'))
    ) {
      return;
    }

    // 관리 UI의 읽기 전용 조회(GET 키 목록·모델·로그)는 시크릿 없이도 허용한다.
    // 키 목록은 인증 없을 때 전체 키를 싣지 않고 마스킹만 내려주며(라우트 참조),
    // 테스트 전송·키 등록/수정/삭제 같은 실행·쓰기 경로는 아래 인증을 그대로 거친다.
    // 인증 헤더가 있는데 틀린 경우에는 조용히 통과시키지 않고 기존처럼 401을 반환한다.
    if (
      request.method === 'GET' &&
      (url.pathname === '/gateway/keys' ||
        url.pathname === '/gateway/models' ||
        url.pathname === '/gateway/logs' ||
        url.pathname === '/gateway/huggingface/quota')
    ) {
      if (!headers.authorization && !headers['x-api-key']) return;
      if (isGatewayAuthenticated(headers)) return;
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
