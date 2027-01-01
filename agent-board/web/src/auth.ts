// auth.ts - Agent Board용 Seedtick Auth OAuth(팝업 + 리다이렉트 코드) 클라이언트 헬퍼

const DEFAULT_AUTH_SERVICE_URL = 'https://auth-lilac-sigma.vercel.app';
const OAUTH_STATE_STORAGE_KEY = 'agent_board_seedtick_oauth_state';

export const AUTH_SERVICE_URL = (
  (import.meta.env.VITE_AUTH_SERVICE_URL as string | undefined)?.trim() || DEFAULT_AUTH_SERVICE_URL
).replace(/\/+$/, '');

export interface SeedtickAuthMessage {
  type: 'seedtick-auth';
  token: string;
  expiresAt?: string;
}

export function authServiceOrigin(): string | null {
  try {
    return new URL(AUTH_SERVICE_URL).origin;
  } catch {
    return null;
  }
}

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

function generateOAuthState(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** OAuth 2.0 리다이렉트 로그인 URL을 생성하고 CSRF 검증용 state를 sessionStorage에 기록한다. */
export function buildAuthRedirectUrl(): string {
  const state = generateOAuthState();
  try {
    sessionStorage.setItem(OAUTH_STATE_STORAGE_KEY, state);
  } catch {
    // 저장소 제한 환경에서도 로그인 흐름을 막지 않는다.
  }
  const redirectUri = currentOAuthRedirectUri();
  return `${AUTH_SERVICE_URL}/login?redirect_uri=${encodeURIComponent(redirectUri)}&state=${encodeURIComponent(state)}`;
}

/** 리다이렉트 콜백 URL의 `?code=...&state=...`를 검증·소비하고 주소창에서 제거한다. */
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

/** 팝업 postMessage의 origin·타입·토큰 형식을 모두 확인한다. */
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
    record.token.trim().startsWith('v1.')
  );
}
