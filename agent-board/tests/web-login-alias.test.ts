// web-login-alias.test.ts - Agent Board Seedtick Auth OAuth 세션 브리지 서버리스 함수 테스트
import { describe, expect, test } from 'bun:test';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  type LoginEnv,
  type LoginFetch,
  type LoginResponseLike,
  createLoginHandler,
  deriveInternalAuthEmail,
  verifySeedtickAuthCode,
  verifySeedtickAuthToken,
} from '../web/api/login.ts';

const TEST_SECRET = 'shared-seedtick-auth-secret';
const DUMMY_ENV: LoginEnv = {
  supabaseUrl: 'https://board-test.supabase.co',
  supabaseAnonKey: 'dummy-anon-key',
  supabaseServiceRoleKey: 'dummy-service-role-key',
  authTokenSecret: TEST_SECRET,
};

function toBase64Url(value: string | Buffer): string {
  const buf = typeof value === 'string' ? Buffer.from(value, 'utf8') : value;
  return buf.toString('base64').replace(/\+/gu, '-').replace(/\//gu, '_').replace(/=+$/u, '');
}

function signV1Token(sub: string, secret = TEST_SECRET, exp = 2000, iat = 1000): string {
  const payload = toBase64Url(JSON.stringify({ iss: 'seedtick-auth', sub, iat, exp, ver: 1 }));
  const sig = toBase64Url(createHmac('sha256', secret).update(`v1.${payload}`).digest());
  return `v1.${payload}.${sig}`;
}

function signC1Code(
  sub: string,
  redirectUri: string,
  secret = TEST_SECRET,
  exp = 1060,
  iat = 1000
): string {
  const payload = toBase64Url(
    JSON.stringify({ iss: 'seedtick-auth', typ: 'code', sub, redirectUri, iat, exp, ver: 1 })
  );
  const sig = toBase64Url(createHmac('sha256', secret).update(`c1.${payload}`).digest());
  return `c1.${payload}.${sig}`;
}

function createMockRes(): {
  res: LoginResponseLike;
  headers: Record<string, string>;
  status: () => number;
  body: () => Record<string, unknown>;
} {
  const headers: Record<string, string> = {};
  let statusCode = 0;
  let raw = '';
  const res: LoginResponseLike = {
    get statusCode() {
      return statusCode;
    },
    set statusCode(value: number) {
      statusCode = value;
    },
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = value;
    },
    end(chunk?: string) {
      raw = chunk ?? '';
    },
  };
  return {
    res,
    headers,
    status: () => statusCode,
    body: () => JSON.parse(raw || '{}') as Record<string, unknown>,
  };
}

function createSupabaseBridgeStub(options?: {
  createUserStatus?: number;
  linkResponse?: { ok: boolean; status: number; body: Record<string, unknown> };
  verifyResponse?: { ok: boolean; status: number; body: Record<string, unknown> };
  throwOnUrl?: string;
}): {
  fetchImpl: LoginFetch;
  calls: Array<{ url: string; init: Parameters<LoginFetch>[1] }>;
} {
  const calls: Array<{ url: string; init: Parameters<LoginFetch>[1] }> = [];
  const fetchImpl: LoginFetch = async (url, init) => {
    calls.push({ url, init });
    if (options?.throwOnUrl && url.includes(options.throwOnUrl)) {
      throw new Error('network down');
    }
    if (url.endsWith('/auth/v1/admin/users')) {
      const status = options?.createUserStatus ?? 200;
      return {
        ok: status >= 200 && status < 300,
        status,
        json: async () => ({ id: 'user-1' }),
      };
    }
    if (url.endsWith('/auth/v1/admin/generate_link')) {
      const res = options?.linkResponse ?? {
        ok: true,
        status: 200,
        body: { properties: { hashed_token: 'dummy-hashed-token' } },
      };
      return { ok: res.ok, status: res.status, json: async () => res.body };
    }
    if (url.endsWith('/auth/v1/verify')) {
      const res = options?.verifyResponse ?? {
        ok: true,
        status: 200,
        body: {
          access_token: 'dummy-access-token',
          refresh_token: 'dummy-refresh-token',
          token_type: 'bearer',
          expires_in: 3600,
        },
      };
      return { ok: res.ok, status: res.status, json: async () => res.body };
    }
    throw new Error(`Unexpected URL: ${url}`);
  };
  return { fetchImpl, calls };
}

describe('Seedtick Auth 토큰·코드 검증 및 내부 이메일 매핑', () => {
  test('유효한 v1 토큰을 검증하고 만료·위조 토큰은 거부한다', async () => {
    const token = signV1Token('admin', TEST_SECRET, 2000, 1000);
    expect(await verifySeedtickAuthToken(token, TEST_SECRET, 1500)).toEqual({
      valid: true,
      sub: 'admin',
      iat: 1000,
      exp: 2000,
    });
    expect((await verifySeedtickAuthToken(token, TEST_SECRET, 2000)).valid).toBe(false);
    expect((await verifySeedtickAuthToken(token, 'wrong-secret', 1500)).valid).toBe(false);
    expect((await verifySeedtickAuthToken('v1.bad.sig', TEST_SECRET, 1500)).valid).toBe(false);
  });

  test('OAuth 인가 코드(c1)는 redirectUri 일치와 만료·서명을 검증한다', async () => {
    const redirectUri = 'https://agent-board.vercel.app/';
    const code = signC1Code('owner', redirectUri, TEST_SECRET, 1060, 1000);
    expect(await verifySeedtickAuthCode(code, TEST_SECRET, redirectUri, 1030)).toEqual({
      valid: true,
      sub: 'owner',
      iat: 1000,
      exp: 1060,
    });
    expect(
      (await verifySeedtickAuthCode(code, TEST_SECRET, 'https://other.example/', 1030)).valid
    ).toBe(false);
    expect((await verifySeedtickAuthCode(code, TEST_SECRET, redirectUri, 1060)).valid).toBe(false);
  });

  test('동일한 sub는 대소문자와 무관하게 같은 내부 Supabase 이메일로 결정적 매핑된다', async () => {
    const email1 = await deriveInternalAuthEmail('Admin');
    const email2 = await deriveInternalAuthEmail(' admin ');
    expect(email1).toBe(email2);
    expect(email1).toMatch(/^seedtick-[0-9a-f]{16}@auth\.seedtick\.app$/u);
  });
});

describe('createLoginHandler (Seedtick Auth → Supabase 세션 브리지)', () => {
  test('유효한 v1 토큰으로 Supabase 내부 계정을 자동 준비하고 세션을 발급한다', async () => {
    const { fetchImpl, calls } = createSupabaseBridgeStub();
    const handler = createLoginHandler({
      fetchImpl,
      getEnv: () => DUMMY_ENV,
      nowSeconds: () => 1500,
    });
    const mock = createMockRes();
    const token = signV1Token('admin');

    await handler({ method: 'POST', body: { token } }, mock.res);

    expect(mock.status()).toBe(200);
    expect(mock.headers['cache-control']).toBe('no-store');
    expect(mock.body()).toEqual({
      access_token: 'dummy-access-token',
      refresh_token: 'dummy-refresh-token',
      token_type: 'bearer',
      expires_in: 3600,
      sub: 'admin',
    });
    expect(calls).toHaveLength(3);
    expect(calls[0]?.url).toBe('https://board-test.supabase.co/auth/v1/admin/users');
    expect(calls[0]?.init.headers.apikey).toBe('dummy-service-role-key');
    expect(calls[1]?.url).toBe('https://board-test.supabase.co/auth/v1/admin/generate_link');
    expect(calls[2]?.url).toBe('https://board-test.supabase.co/auth/v1/verify');
    expect(JSON.parse(calls[2]?.init.body ?? '{}')).toEqual({
      type: 'magiclink',
      token_hash: 'dummy-hashed-token',
    });
  });

  test('이미 생성된 내부 계정(admin/users 422)도 정상적으로 magiclink 세션을 발급한다', async () => {
    const { fetchImpl } = createSupabaseBridgeStub({ createUserStatus: 422 });
    const handler = createLoginHandler({
      fetchImpl,
      getEnv: () => DUMMY_ENV,
      nowSeconds: () => 1500,
    });
    const mock = createMockRes();

    await handler({ method: 'POST', body: { token: signV1Token('owner') } }, mock.res);

    expect(mock.status()).toBe(200);
    expect(mock.body().sub).toBe('owner');
  });

  test('OAuth 리다이렉트 인가 코드(c1) + redirectUri로도 세션을 발급한다', async () => {
    const { fetchImpl } = createSupabaseBridgeStub({ createUserStatus: 422 });
    const handler = createLoginHandler({
      fetchImpl,
      getEnv: () => DUMMY_ENV,
      nowSeconds: () => 1030,
    });
    const redirectUri = 'https://web-alpha-silk-vpgst9ht7z.vercel.app/';
    const code = signC1Code('owner', redirectUri);
    const mock = createMockRes();

    await handler({ method: 'POST', body: { code, redirectUri } }, mock.res);

    expect(mock.status()).toBe(200);
    expect(mock.body().access_token).toBe('dummy-access-token');
    expect(mock.body().sub).toBe('owner');
  });

  test('만료·위조된 토큰이나 redirectUri 불일치 코드는 Supabase를 호출하지 않고 401을 반환한다', async () => {
    const { fetchImpl, calls } = createSupabaseBridgeStub();
    const handler = createLoginHandler({
      fetchImpl,
      getEnv: () => DUMMY_ENV,
      nowSeconds: () => 2500,
    });

    const expiredRes = createMockRes();
    await handler(
      { method: 'POST', body: { token: signV1Token('admin', TEST_SECRET, 2000) } },
      expiredRes.res
    );
    expect(expiredRes.status()).toBe(401);

    const wrongSecretRes = createMockRes();
    await handler(
      { method: 'POST', body: { token: signV1Token('admin', 'other-secret', 9999) } },
      wrongSecretRes.res
    );
    expect(wrongSecretRes.status()).toBe(401);

    const mismatchCodeRes = createMockRes();
    await handler(
      {
        method: 'POST',
        body: {
          code: signC1Code('admin', 'https://agent-board.vercel.app/', TEST_SECRET, 9999, 1000),
          redirectUri: 'https://evil.example/',
        },
      },
      mismatchCodeRes.res
    );
    expect(mismatchCodeRes.status()).toBe(401);
    expect(calls).toHaveLength(0);
  });

  test('AUTH_TOKEN_SECRET 또는 Supabase 서버 환경변수가 없으면 503을 반환한다', async () => {
    const { fetchImpl, calls } = createSupabaseBridgeStub();

    const noAuthSecret = createLoginHandler({
      fetchImpl,
      getEnv: () => ({ ...DUMMY_ENV, authTokenSecret: '' }),
      nowSeconds: () => 1500,
    });
    const r1 = createMockRes();
    await noAuthSecret({ method: 'POST', body: { token: signV1Token('admin') } }, r1.res);
    expect(r1.status()).toBe(503);
    expect(String(r1.body().error)).toContain('AUTH_TOKEN_SECRET');

    const noServiceKey = createLoginHandler({
      fetchImpl,
      getEnv: () => ({ ...DUMMY_ENV, supabaseServiceRoleKey: '[SENSITIVE]' }),
      nowSeconds: () => 1500,
    });
    const r2 = createMockRes();
    await noServiceKey({ method: 'POST', body: { token: signV1Token('admin') } }, r2.res);
    expect(r2.status()).toBe(503);
    expect(String(r2.body().error)).toContain('SUPABASE_SERVICE_ROLE_KEY');
    expect(calls).toHaveLength(0);
  });

  test('POST 외 메서드는 405, 잘못된 입력은 400, 업스트림 실패는 502를 반환한다', async () => {
    const { fetchImpl } = createSupabaseBridgeStub({ throwOnUrl: '/auth/v1/verify' });
    const handler = createLoginHandler({
      fetchImpl,
      getEnv: () => DUMMY_ENV,
      nowSeconds: () => 1500,
    });

    const getRes = createMockRes();
    await handler({ method: 'GET' }, getRes.res);
    expect(getRes.status()).toBe(405);
    expect(getRes.headers.allow).toBe('POST');

    const badBody = createMockRes();
    await handler({ method: 'POST', body: { identifier: 'admin' } }, badBody.res);
    expect(badBody.status()).toBe(400);

    const upstreamErr = createMockRes();
    await handler({ method: 'POST', body: { token: signV1Token('admin') } }, upstreamErr.res);
    expect(upstreamErr.status()).toBe(502);
  });

  test('req.body가 비어 있어도 AsyncIterable 스트림 요청 본문을 읽어 처리한다', async () => {
    const { fetchImpl } = createSupabaseBridgeStub({ createUserStatus: 422 });
    const handler = createLoginHandler({
      fetchImpl,
      getEnv: () => DUMMY_ENV,
      nowSeconds: () => 1500,
    });
    const payloadStr = JSON.stringify({ token: signV1Token('admin') });
    const streamReq = {
      method: 'POST',
      async *[Symbol.asyncIterator]() {
        yield Buffer.from(payloadStr.slice(0, 15));
        yield Buffer.from(payloadStr.slice(15));
      },
    };
    const mock = createMockRes();
    await handler(streamReq, mock.res);
    expect(mock.status()).toBe(200);
    expect(mock.body().sub).toBe('admin');
  });

  test('Vercel Function(api/login.ts)은 독립 번들을 위해 ../src/ 를 직접 import하지 않는다', () => {
    const source = readFileSync(resolve(import.meta.dir, '../web/api/login.ts'), 'utf8');
    expect(source).not.toMatch(/from\s+['"]\.\.\/src\//);
  });
});
