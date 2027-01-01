/**
 * Seedtick Auth v1 클라이언트 헬퍼.
 * 토큰 서명 검증은 서버 몫이고, 브라우저에서는 payload를 디코드해 만료·로그인 상태 표시에만 사용한다.
 */

const DEFAULT_AUTH_SERVICE_URL = 'https://auth-lilac-sigma.vercel.app';

export const AUTH_SERVICE_URL = (
  import.meta.env.VITE_AUTH_SERVICE_URL?.trim() || DEFAULT_AUTH_SERVICE_URL
).replace(/\/+$/, '');

export const AUTH_TOKEN_STORAGE_KEY = 'api-gateway-auth-token';

export interface AuthTokenPayload {
  iss: string;
  sub: string;
  iat: number;
  exp: number;
  ver: number;
}

export interface AuthSession {
  token: string;
  payload: AuthTokenPayload;
}

export interface SeedtickAuthMessage {
  type: 'seedtick-auth';
  token: string;
  expiresAt?: string;
}

const TOKEN_PATTERN = /^v1\.([A-Za-z0-9_-]+)\.[A-Za-z0-9_-]+$/;

function decodeBase64Url(value: string): string | null {
  try {
    const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

/** `v1.<payload>.<signature>` 형식을 확인하고 payload JSON을 꺼낸다. */
export function parseAuthToken(token: string): AuthTokenPayload | null {
  const match = TOKEN_PATTERN.exec(token.trim());
  if (!match) return null;
  const raw = decodeBase64Url(match[1]);
  if (!raw) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;

  const payload = parsed as Record<string, unknown>;
  if (payload.iss !== 'seedtick-auth' || payload.ver !== 1) return null;
  if (typeof payload.sub !== 'string' || payload.sub.trim() === '') return null;
  if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp)) return null;
  if (typeof payload.iat !== 'number' || !Number.isFinite(payload.iat)) return null;

  return {
    iss: payload.iss,
    sub: payload.sub,
    iat: payload.iat,
    exp: payload.exp,
    ver: payload.ver,
  };
}

export function isAuthPayloadFresh(payload: AuthTokenPayload, nowMs = Date.now()): boolean {
  return payload.exp * 1000 > nowMs;
}

/** 저장된 Auth 토큰 중 만료되지 않고 payload가 올바른 토큰만 돌려준다. */
export function readStoredAuthToken(nowMs = Date.now()): string | null {
  try {
    const token = localStorage.getItem(AUTH_TOKEN_STORAGE_KEY);
    if (!token) return null;
    const payload = parseAuthToken(token);
    if (!payload || !isAuthPayloadFresh(payload, nowMs)) {
      localStorage.removeItem(AUTH_TOKEN_STORAGE_KEY);
      return null;
    }
    return token;
  } catch {
    return null;
  }
}

export function readStoredAuthSession(nowMs = Date.now()): AuthSession | null {
  try {
    const token = localStorage.getItem(AUTH_TOKEN_STORAGE_KEY);
    if (!token) return null;
    const payload = parseAuthToken(token);
    if (!payload || !isAuthPayloadFresh(payload, nowMs)) {
      localStorage.removeItem(AUTH_TOKEN_STORAGE_KEY);
      return null;
    }
    return { token, payload };
  } catch {
    return null;
  }
}

/** 만료·형식이 유효한 토큰만 저장하고 세션을 돌려준다. */
export function writeStoredAuthToken(token: string, nowMs = Date.now()): AuthSession | null {
  const payload = parseAuthToken(token);
  if (!payload || !isAuthPayloadFresh(payload, nowMs)) return null;
  try {
    localStorage.setItem(AUTH_TOKEN_STORAGE_KEY, token);
  } catch {
    return null;
  }
  return { token, payload };
}

export function clearStoredAuthToken(): void {
  try {
    localStorage.removeItem(AUTH_TOKEN_STORAGE_KEY);
  } catch {
    // 저장소를 쓸 수 없는 환경에서는 상태만 초기화한다.
  }
}

export function authServiceOrigin(): string | null {
  try {
    return new URL(AUTH_SERVICE_URL).origin;
  } catch {
    return null;
  }
}

const OAUTH_STATE_STORAGE_KEY = 'api-gateway-oauth-state';

export function currentOAuthRedirectUri(): string {
  const url = new URL(window.location.href);
  url.searchParams.delete('code');
  url.searchParams.delete('state');
  url.hash = '';
  return url.toString();
}

export function buildAuthPopupUrl(): string {
  return `${AUTH_SERVICE_URL}/login?popup=1&origin=${encodeURIComponent(window.location.origin)}`;
}

export function buildAuthRedirectUrl(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  const state = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  try {
    sessionStorage.setItem(OAUTH_STATE_STORAGE_KEY, state);
  } catch {
    // 저장소 제한 환경은 무시한다.
  }
  return `${AUTH_SERVICE_URL}/login?redirect_uri=${encodeURIComponent(currentOAuthRedirectUri())}&state=${encodeURIComponent(state)}`;
}

export function consumeOAuthCallback():
  | { kind: 'none' }
  | { kind: 'code'; code: string; redirectUri: string }
  | { kind: 'error'; message: string } {
  const url = new URL(window.location.href);
  const code = url.searchParams.get('code')?.trim() ?? '';
  const state = url.searchParams.get('state')?.trim() ?? '';
  if (!code) return { kind: 'none' };

  const redirectUri = currentOAuthRedirectUri();
  url.searchParams.delete('code');
  url.searchParams.delete('state');
  try {
    window.history.replaceState(null, '', url.toString());
  } catch {
    // history API 제한 시 무시
  }

  let expectedState: string | null = null;
  try {
    expectedState = sessionStorage.getItem(OAUTH_STATE_STORAGE_KEY);
    sessionStorage.removeItem(OAUTH_STATE_STORAGE_KEY);
  } catch {
    expectedState = null;
  }

  if (expectedState && state !== expectedState) {
    return {
      kind: 'error',
      message: '로그인 보안 상태값이 일치하지 않아요. 다시 로그인해 주세요.',
    };
  }
  return { kind: 'code', code, redirectUri };
}

export async function exchangeOAuthCode(code: string, redirectUri: string): Promise<string> {
  const res = await fetch(`${AUTH_SERVICE_URL}/auth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, redirectUri }),
  });
  const data = (await res.json().catch(() => null)) as {
    token?: unknown;
    error?: { message?: unknown };
  } | null;
  if (!res.ok || typeof data?.token !== 'string') {
    const msg =
      typeof data?.error?.message === 'string'
        ? data.error.message
        : '로그인 코드 확인에 실패했어요. 다시 로그인해 주세요.';
    throw new Error(msg);
  }
  return data.token;
}

/** Auth 서비스 origin과 `seedtick-auth` 메시지 타입·토큰 문자열을 모두 확인한다. */
export function isTrustedAuthMessage(
  event: MessageEvent,
  expectedOrigin: string | null
): event is MessageEvent<SeedtickAuthMessage> {
  if (!expectedOrigin || event.origin !== expectedOrigin) return false;
  const data: unknown = event.data;
  if (!data || typeof data !== 'object') return false;
  const record = data as Record<string, unknown>;
  return (
    record.type === 'seedtick-auth' &&
    typeof record.token === 'string' &&
    record.token.trim().length > 0
  );
}

export function formatAuthExpiry(expSeconds: number): string {
  return new Date(expSeconds * 1000).toLocaleString('ko-KR', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}
