import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { app } from '../src/app.ts';
import { env } from '../src/config/env.ts';
import { AUTH_COOKIE_NAME } from '../src/domain/auth/AuthCookie.ts';
import { signAuthToken, verifyAuthToken } from '../src/domain/auth/AuthToken.ts';

const TEST_AUTH_SECRET = 'test-auth-token-secret';

const originalEnv = {
  authLoginId: env.authLoginId,
  authLoginPassword: env.authLoginPassword,
  authTokenSecret: env.authTokenSecret,
  authTokenTtlDays: env.authTokenTtlDays,
  authAllowedOrigins: [...env.authAllowedOrigins],
};

function req(path: string, init?: RequestInit): Promise<Response> {
  return app.handle(new Request(`http://localhost${path}`, init));
}

function jsonRequest(
  path: string,
  body: unknown,
  headers?: Record<string, string>
): Promise<Response> {
  return req(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

async function login(): Promise<{ token: string; cookie: string }> {
  const res = await jsonRequest('/auth/login', {
    loginId: 'owner',
    password: 'correct-password',
  });
  expect(res.status).toBe(200);
  const json = (await res.json()) as { token: string };
  const setCookie = res.headers.get('set-cookie') ?? '';
  const cookiePair = setCookie.split(';')[0] ?? '';
  return { token: json.token, cookie: cookiePair };
}

describe('seedtick-auth routes', () => {
  beforeEach(() => {
    env.authLoginId = 'owner';
    env.authLoginPassword = 'correct-password';
    env.authTokenSecret = TEST_AUTH_SECRET;
    env.authTokenTtlDays = 30;
    env.authAllowedOrigins = [
      'https://seedtick-auth.vercel.app',
      'https://service-hub-delta-six.vercel.app',
      'http://localhost:5173',
    ];
  });

  afterEach(() => {
    env.authLoginId = originalEnv.authLoginId;
    env.authLoginPassword = originalEnv.authLoginPassword;
    env.authTokenSecret = originalEnv.authTokenSecret;
    env.authTokenTtlDays = originalEnv.authTokenTtlDays;
    env.authAllowedOrigins = originalEnv.authAllowedOrigins;
  });

  test('GET /health는 ok를 반환한다', async () => {
    const res = await req('/health');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok' });
  });

  test('OPTIONS /*는 204를 반환하고 와일드카드 CORS 헤더를 붙이지 않는다', async () => {
    const res = await req('/auth/login', { method: 'OPTIONS' });
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
  });

  test('POST /auth/login 성공 시 v1 토큰과 HttpOnly 쿠키를 반환한다', async () => {
    const res = await jsonRequest('/auth/login', {
      loginId: 'owner',
      password: 'correct-password',
    });
    expect(res.status).toBe(200);
    const json = (await res.json()) as { token: string; sub: string; expiresAt: string };
    expect(json.sub).toBe('owner');
    expect(json.token.startsWith('v1.')).toBe(true);
    expect(Number.isNaN(Date.parse(json.expiresAt))).toBe(false);

    const verified = verifyAuthToken(json.token, TEST_AUTH_SECRET);
    expect(verified.valid).toBe(true);
    if (verified.valid) {
      expect(verified.sub).toBe('owner');
      expect(verified.exp - verified.iat).toBe(30 * 86400);
    }

    const setCookie = res.headers.get('set-cookie') ?? '';
    expect(setCookie).toContain(`${AUTH_COOKIE_NAME}=${json.token}`);
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('Secure');
    expect(setCookie).toContain('SameSite=Lax');
    expect(setCookie).toContain('Path=/');
    expect(setCookie).toContain(`Max-Age=${30 * 86400}`);
  });

  test('자격증명이 틀리면 401 INVALID_CREDENTIALS를 반환한다', async () => {
    const wrongPassword = await jsonRequest('/auth/login', {
      loginId: 'owner',
      password: 'wrong-password',
    });
    expect(wrongPassword.status).toBe(401);
    expect(await wrongPassword.json()).toEqual({
      error: { code: 'INVALID_CREDENTIALS', message: '아이디 또는 비밀번호가 맞지 않아요.' },
    });

    const wrongId = await jsonRequest('/auth/login', {
      loginId: 'intruder',
      password: 'correct-password',
    });
    expect(wrongId.status).toBe(401);
    expect((await wrongId.json()) as { error?: { code?: string } }).toMatchObject({
      error: { code: 'INVALID_CREDENTIALS' },
    });
  });

  test('Auth 환경변수가 비어 있으면 503 AUTH_NOT_CONFIGURED를 반환한다', async () => {
    env.authTokenSecret = '';
    const res = await jsonRequest('/auth/login', {
      loginId: 'owner',
      password: 'correct-password',
    });
    expect(res.status).toBe(503);
    expect(((await res.json()) as { error?: { code?: string } }).error?.code).toBe(
      'AUTH_NOT_CONFIGURED'
    );

    env.authTokenSecret = TEST_AUTH_SECRET;
    env.authLoginId = '';
    const missingId = await jsonRequest('/auth/login', {
      loginId: 'owner',
      password: 'correct-password',
    });
    expect(missingId.status).toBe(503);
  });

  test('GET /auth/session은 쿠키 또는 Bearer 토큰을 검증한다', async () => {
    const { token, cookie } = await login();

    const byCookie = await req('/auth/session', { headers: { cookie } });
    expect(byCookie.status).toBe(200);
    expect(await byCookie.json()).toMatchObject({ authenticated: true, sub: 'owner' });

    const byBearer = await req('/auth/session', {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(await byBearer.json()).toMatchObject({ authenticated: true, sub: 'owner' });

    const invalid = await req('/auth/session', {
      headers: { cookie: `${AUTH_COOKIE_NAME}=v1.forged.signature` },
    });
    expect(await invalid.json()).toEqual({ authenticated: false });

    const noToken = await req('/auth/session');
    expect(await noToken.json()).toEqual({ authenticated: false });
  });

  test('POST /auth/logout은 쿠키를 만료시키고 ok를 반환한다', async () => {
    const res = await req('/auth/logout', { method: 'POST' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    const setCookie = res.headers.get('set-cookie') ?? '';
    expect(setCookie).toContain(`${AUTH_COOKIE_NAME}=`);
    expect(setCookie).toContain('Max-Age=0');
  });

  test('GET /auth/verify는 Bearer 토큰의 유효성과 sub/exp를 반환한다', async () => {
    const { token } = await login();
    const valid = await req('/auth/verify', { headers: { authorization: `Bearer ${token}` } });
    expect(valid.status).toBe(200);
    const validJson = (await valid.json()) as { valid: boolean; sub?: string; exp?: number };
    expect(validJson.valid).toBe(true);
    expect(validJson.sub).toBe('owner');
    expect(typeof validJson.exp).toBe('number');

    const invalid = await req('/auth/verify', {
      headers: { authorization: 'Bearer v1.forged.signature' },
    });
    expect(invalid.status).toBe(200);
    expect(await invalid.json()).toEqual({ valid: false });

    const none = await req('/auth/verify');
    expect(await none.json()).toEqual({ valid: false });

    env.authTokenSecret = '';
    const missingSecret = await req('/auth/verify', {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(missingSecret.status).toBe(200);
    expect(await missingSecret.json()).toEqual({ valid: false });
  });

  test('GET /는 로그인 전 홈(소개·로그인 폼·토큰 발급 안내)을 렌더링한다', async () => {
    const res = await req('/');
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain(
      'Seedtick Auth — 한 번 로그인하면 시크릿 인증이 필요한 서비스에서 토큰을 발급해요'
    );
    expect(html).toContain('토큰 발급');
    expect(html).toContain('id="loginForm"');
    expect(html).toContain('autocomplete="username"');
    expect(html).toContain('autocomplete="current-password"');
    expect(html).toContain('role="alert"');
    expect(html).not.toContain('id="logoutButton"');
  });

  test('GET /는 로그인된 경우 "로그인됨 · id"와 로그아웃 버튼을 보여주고 토큰 원문은 노출하지 않는다', async () => {
    const { token, cookie } = await login();
    const res = await req('/', { headers: { cookie } });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('로그인됨 · owner');
    expect(html).toContain('id="logoutButton"');
    expect(html).not.toContain('id="loginForm"');
    expect(html).not.toContain(token);
  });

  test('GET /는 Auth 미설정 시 환경변수 안내를 보여주고 로그인 폼을 숨긴다', async () => {
    env.authTokenSecret = '';
    const res = await req('/');
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('AUTH_LOGIN_ID');
    expect(html).toContain('AUTH_TOKEN_SECRET');
    expect(html).not.toContain('id="loginForm"');
  });

  test('GET /login은 접근성 속성과 로딩 상태를 포함한 로그인 폼을 반환한다', async () => {
    const res = await req('/login');
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('Seedtick 로그인');
    expect(html).toContain('autocomplete="username"');
    expect(html).toContain('autocomplete="current-password"');
    expect(html).toContain('role="alert"');
    expect(html).toContain("fetch('/auth/login'");
    expect(html).toContain('로그인 중…');
  });

  test('GET /login 팝업 origin은 허용목록에 있는 값만 사용한다', async () => {
    const allowed = await req(
      '/login?popup=1&origin=https%3A%2F%2Fservice-hub-delta-six.vercel.app'
    );
    const allowedHtml = await allowed.text();
    expect(allowedHtml).toContain('https://service-hub-delta-six.vercel.app');
    expect(allowedHtml).toContain('postMessage');

    const denied = await req('/login?popup=1&origin=https%3A%2F%2Fevil.example');
    const deniedHtml = await denied.text();
    expect(deniedHtml).not.toContain('https://evil.example');
    expect(deniedHtml).toContain('"popup":false');
  });

  test('GET /login next는 같은 출처 상대경로만 허용한다', async () => {
    const ok = await req('/login?next=%2Fdashboard%3Ftab%3Dmain');
    expect(await ok.text()).toContain('"/dashboard?tab=main"');

    const external = await req('/login?next=https%3A%2F%2Fevil.example%2Fsteal');
    expect(await external.text()).not.toContain('evil.example');

    const protocolRelative = await req('/login?next=%2F%2Fevil.example');
    expect(await protocolRelative.text()).not.toContain('evil.example');
  });

  test('GET /login은 유효한 쿠키 세션이 있으면 즉시 리다이렉트 또는 팝업 완료 처리한다', async () => {
    const { token, cookie } = await login();

    const redirect = await req('/login', { headers: { cookie } });
    expect(redirect.status).toBe(302);
    expect(redirect.headers.get('location')).toBe('/');

    const redirectNext = await req('/login?next=%2Fsettings', { headers: { cookie } });
    expect(redirectNext.status).toBe(302);
    expect(redirectNext.headers.get('location')).toBe('/settings');

    const popup = await req(
      '/login?popup=1&origin=https%3A%2F%2Fservice-hub-delta-six.vercel.app',
      { headers: { cookie } }
    );
    expect(popup.status).toBe(200);
    const popupHtml = await popup.text();
    expect(popupHtml).toContain(token);
    expect(popupHtml).toContain('postMessage');
    expect(popupHtml).toContain('window.close()');
  });

  test('GET /login은 Auth 미설정 시 설정 안내만 표시한다', async () => {
    env.authTokenSecret = '';
    const res = await req('/login');
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('Auth 설정이 필요해요');
    expect(html).toContain('AUTH_LOGIN_ID');
    expect(html).toContain('AUTH_TOKEN_SECRET');
    expect(html).not.toContain('id="loginForm"');
  });

  test('만료된 토큰은 세션/검증에서 거부된다', async () => {
    const expired = signAuthToken({
      sub: 'owner',
      ttlSeconds: 10,
      secret: TEST_AUTH_SECRET,
      nowSeconds: 1000,
    });

    const verify = await req('/auth/verify', {
      headers: { authorization: `Bearer ${expired.token}` },
    });
    expect(await verify.json()).toEqual({ valid: false });

    const session = await req('/auth/session', {
      headers: { cookie: `${AUTH_COOKIE_NAME}=${expired.token}` },
    });
    expect(await session.json()).toEqual({ authenticated: false });
  });

  test('OAuth 리다이렉트 흐름: 로그인 완료 시 허용된 redirect_uri로 인가 코드를 발급하고 /auth/token으로 교환한다', async () => {
    const redirectUri = 'https://service-hub-delta-six.vercel.app/';

    // 1. 로그인 POST에서 redirectUrl(code+state 포함)을 돌려준다
    const loginRes = await jsonRequest('/auth/login', {
      loginId: 'owner',
      password: 'correct-password',
      redirectUri,
      state: 'csrf-state-123',
    });
    expect(loginRes.status).toBe(200);
    const loginJson = (await loginRes.json()) as { redirectUrl?: string; token: string };
    expect(loginJson.redirectUrl).toBeDefined();
    const callbackUrl = new URL(loginJson.redirectUrl as string);
    expect(callbackUrl.origin).toBe('https://service-hub-delta-six.vercel.app');
    expect(callbackUrl.searchParams.get('state')).toBe('csrf-state-123');
    const code = callbackUrl.searchParams.get('code') ?? '';
    expect(code.startsWith('c1.')).toBe(true);

    // 2. /auth/token은 허용 Origin CORS 헤더와 함께 v1 토큰으로 교환한다
    const tokenRes = await jsonRequest(
      '/auth/token',
      { code, redirectUri },
      { origin: 'https://service-hub-delta-six.vercel.app' }
    );
    expect(tokenRes.status).toBe(200);
    expect(tokenRes.headers.get('access-control-allow-origin')).toBe(
      'https://service-hub-delta-six.vercel.app'
    );
    const tokenJson = (await tokenRes.json()) as { token: string; sub: string; expiresAt: string };
    expect(tokenJson.sub).toBe('owner');
    expect(verifyAuthToken(tokenJson.token, TEST_AUTH_SECRET).valid).toBe(true);

    // 3. 다른 redirectUri로 교환하면 401 INVALID_CODE로 거부된다
    const mismatch = await jsonRequest('/auth/token', {
      code,
      redirectUri: 'http://localhost:5173/',
    });
    expect(mismatch.status).toBe(401);
    expect(((await mismatch.json()) as { error?: { code?: string } }).error?.code).toBe(
      'INVALID_CODE'
    );
  });

  test('OAuth 리다이렉트 흐름: 이미 쿠키 세션이 있으면 GET /login이 즉시 302 콜백으로 이동하고 미허용 origin은 무시한다', async () => {
    const { cookie } = await login();
    const allowedCallback = 'https://service-hub-delta-six.vercel.app/board';
    const ssoRes = await req(
      `/login?redirect_uri=${encodeURIComponent(allowedCallback)}&state=s1`,
      { headers: { cookie } }
    );
    expect(ssoRes.status).toBe(302);
    const loc = new URL(ssoRes.headers.get('location') ?? '');
    expect(`${loc.origin}${loc.pathname}`).toBe(allowedCallback);
    expect(loc.searchParams.get('state')).toBe('s1');
    expect((loc.searchParams.get('code') ?? '').startsWith('c1.')).toBe(true);

    const denied = await req(
      `/login?redirect_uri=${encodeURIComponent('https://evil.example/steal')}&state=s2`,
      { headers: { cookie } }
    );
    expect(denied.status).toBe(302);
    expect(denied.headers.get('location')).toBe('/');
  });

  test('OPTIONS /*는 허용된 Origin에만 정확한 CORS 헤더를 붙이고 미허용 Origin은 차단한다', async () => {
    const allowed = await req('/auth/token', {
      method: 'OPTIONS',
      headers: { origin: 'https://service-hub-delta-six.vercel.app' },
    });
    expect(allowed.status).toBe(204);
    expect(allowed.headers.get('access-control-allow-origin')).toBe(
      'https://service-hub-delta-six.vercel.app'
    );

    const denied = await req('/auth/token', {
      method: 'OPTIONS',
      headers: { origin: 'https://evil.example' },
    });
    expect(denied.status).toBe(204);
    expect(denied.headers.get('access-control-allow-origin')).toBeNull();
  });
});
