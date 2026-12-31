// web-login-alias.test.ts - 아이디(이메일 별칭) 로그인 서버리스 함수·클라이언트 식별자 판별 테스트
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  type LoginEnv,
  type LoginFetch,
  type LoginResponseLike,
  createLoginHandler,
  parseLoginAliases,
  resolveLoginEmail,
  resolveLoginIdentifier,
} from '../web/api/login.ts';
import { isEmailIdentifier } from '../web/src/loginIdentifier.ts';

const DUMMY_ENV: LoginEnv = {
  supabaseUrl: 'https://board-test.supabase.co',
  supabaseAnonKey: 'dummy-anon-key',
  aliases: 'owner:owner@example.com, admin : admin@example.com',
};

function createMockRes(): {
  res: LoginResponseLike;
  headers: Record<string, string>;
  status: () => number;
  body: () => Record<string, unknown>;
  raw: () => string;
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
    raw: () => raw,
  };
}

function createFetchStub(
  responder: (url: string, init: Parameters<LoginFetch>[1]) => Promise<unknown> | unknown
): { fetchImpl: LoginFetch; calls: Array<{ url: string; init: Parameters<LoginFetch>[1] }> } {
  const calls: Array<{ url: string; init: Parameters<LoginFetch>[1] }> = [];
  const fetchImpl: LoginFetch = async (url, init) => {
    calls.push({ url, init });
    const result = await responder(url, init);
    if (result instanceof Error) throw result;
    return result as Awaited<ReturnType<LoginFetch>>;
  };
  return { fetchImpl, calls };
}

function okAuthResponse(overrides: Record<string, unknown> = {}) {
  return {
    ok: true,
    status: 200,
    json: async () => ({
      access_token: 'dummy-access-token',
      refresh_token: 'dummy-refresh-token',
      token_type: 'bearer',
      ...overrides,
    }),
  };
}

function errorResponse(status: number, body: Record<string, unknown> = {}) {
  return {
    ok: false,
    status,
    json: async () => body,
  };
}

describe('parseLoginAliases / resolveLoginEmail / isEmailIdentifier', () => {
  test('쉼표·줄바꿈으로 구분한 여러 항목을 파싱하고 공백을 정리한다', () => {
    const raw = 'owner:owner@example.com,\n  Admin : Admin@Example.com \n\n dev : dev@example.com';
    expect(parseLoginAliases(raw)).toEqual({
      owner: 'owner@example.com',
      admin: 'admin@example.com',
      dev: 'dev@example.com',
    });
  });

  test('형식이 잘못된 항목(빈 값·콜론 없음·이메일 아님·아이디에 @/공백)은 무시한다', () => {
    const raw = [
      'owner:owner@example.com',
      '',
      'no-colon',
      ':missing-id@example.com',
      'no-email:',
      'bad-email:not-an-email',
      'user@example.com:user@example.com',
      'has space:space@example.com',
      'id:has space@example.com',
      '   ',
    ].join('\n');
    expect(parseLoginAliases(raw)).toEqual({ owner: 'owner@example.com' });
  });

  test('이메일 식별자는 별칭과 관계없이 그대로 통과시킨다', () => {
    expect(resolveLoginEmail(' Owner@Example.com ', undefined)).toBe('Owner@Example.com');
    expect(resolveLoginEmail('owner@example.com', '')).toBe('owner@example.com');
    expect(resolveLoginIdentifier(' someone@example.com ', {})).toBe('someone@example.com');
  });

  test('아이디는 대소문자 구분 없이 별칭에서 이메일을 찾고, 미등록 아이디는 null이다', () => {
    const raw = 'owner:owner@example.com,\nadmin:admin@example.com';
    expect(resolveLoginEmail('OWNER', raw)).toBe('owner@example.com');
    expect(resolveLoginEmail(' admin ', raw)).toBe('admin@example.com');
    expect(resolveLoginEmail('unknown', raw)).toBeNull();
    expect(resolveLoginEmail('   ', raw)).toBeNull();
  });

  test('@ 포함 여부로 이메일과 아이디를 구분한다', () => {
    expect(isEmailIdentifier('owner@example.com')).toBe(true);
    expect(isEmailIdentifier(' owner@example.com ')).toBe(true);
    expect(isEmailIdentifier('owner')).toBe(false);
    expect(isEmailIdentifier('')).toBe(false);
  });
});

describe('createLoginHandler', () => {
  test('아이디를 이메일로 해석해 Supabase 토큰 엔드포인트에 비밀번호 그랜트를 요청하고 응답을 그대로 돌려준다', async () => {
    const { fetchImpl, calls } = createFetchStub(() => okAuthResponse());
    const handler = createLoginHandler({ fetchImpl, getEnv: () => DUMMY_ENV });
    const mock = createMockRes();

    await handler(
      { method: 'POST', body: { identifier: ' owner ', password: 'dummy-password' } },
      mock.res
    );

    expect(mock.status()).toBe(200);
    expect(mock.body()).toEqual({
      access_token: 'dummy-access-token',
      refresh_token: 'dummy-refresh-token',
      token_type: 'bearer',
    });
    expect(mock.headers['cache-control']).toBe('no-store');
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('https://board-test.supabase.co/auth/v1/token?grant_type=password');
    expect(calls[0]?.init.method).toBe('POST');
    expect(calls[0]?.init.headers.apikey).toBe('dummy-anon-key');
    expect(JSON.parse(calls[0]?.init.body ?? '{}')).toEqual({
      email: 'owner@example.com',
      password: 'dummy-password',
    });
  });

  test('이메일 식별자는 파싱 없이 그대로 Supabase에 전달한다', async () => {
    const { fetchImpl, calls } = createFetchStub(() => okAuthResponse());
    const handler = createLoginHandler({ fetchImpl, getEnv: () => DUMMY_ENV });
    const mock = createMockRes();

    await handler(
      {
        method: 'POST',
        body: JSON.stringify({ identifier: 'direct@example.com', password: 'pw' }),
      },
      mock.res
    );

    expect(mock.status()).toBe(200);
    expect(JSON.parse(calls[0]?.init.body ?? '{}')).toEqual({
      email: 'direct@example.com',
      password: 'pw',
    });
  });

  test('잘못된 자격증명(400/401)은 401과 일반화된 한국어 메시지로 응답한다', async () => {
    for (const upstreamStatus of [400, 401]) {
      const { fetchImpl } = createFetchStub(() =>
        errorResponse(upstreamStatus, { error_description: 'invalid login credentials' })
      );
      const handler = createLoginHandler({ fetchImpl, getEnv: () => DUMMY_ENV });
      const mock = createMockRes();

      await handler({ method: 'POST', body: { identifier: 'owner', password: 'wrong' } }, mock.res);

      expect(mock.status()).toBe(401);
      expect(mock.body().error).toBe('아이디와 비밀번호를 다시 확인해 주세요.');
      expect(mock.headers['cache-control']).toBe('no-store');
    }
  });

  test('매핑되지 않은 아이디는 Supabase를 호출하지 않고 401을 돌려준다', async () => {
    const { fetchImpl, calls } = createFetchStub(() => okAuthResponse());
    const handler = createLoginHandler({ fetchImpl, getEnv: () => DUMMY_ENV });
    const mock = createMockRes();

    await handler({ method: 'POST', body: { identifier: 'nobody', password: 'pw' } }, mock.res);

    expect(mock.status()).toBe(401);
    expect(mock.body().error).toBe('아이디와 비밀번호를 다시 확인해 주세요.');
    expect(calls).toHaveLength(0);
  });

  test('Supabase 환경변수가 없으면 503과 명확한 안내를 돌려준다', async () => {
    const { fetchImpl, calls } = createFetchStub(() => okAuthResponse());
    const handler = createLoginHandler({
      fetchImpl,
      getEnv: () => ({ supabaseUrl: '', supabaseAnonKey: '', aliases: 'owner:owner@example.com' }),
    });
    const mock = createMockRes();

    await handler({ method: 'POST', body: { identifier: 'owner', password: 'pw' } }, mock.res);

    expect(mock.status()).toBe(503);
    expect(String(mock.body().error)).toContain('환경변수');
    expect(calls).toHaveLength(0);
  });

  test('Vercel Sensitive placeholder는 미설정으로 취급한다', async () => {
    const { fetchImpl, calls } = createFetchStub(() => okAuthResponse());
    const handler = createLoginHandler({
      fetchImpl,
      getEnv: () => ({
        supabaseUrl: '[SENSITIVE]',
        supabaseAnonKey: 'dummy-anon-key',
        aliases: 'owner:owner@example.com',
      }),
    });
    const mock = createMockRes();

    await handler({ method: 'POST', body: { identifier: 'owner', password: 'pw' } }, mock.res);

    expect(mock.status()).toBe(503);
    expect(calls).toHaveLength(0);
  });

  test('POST 외 메서드는 405와 Allow 헤더를 돌려준다', async () => {
    const { fetchImpl, calls } = createFetchStub(() => okAuthResponse());
    const handler = createLoginHandler({ fetchImpl, getEnv: () => DUMMY_ENV });
    const mock = createMockRes();

    await handler({ method: 'GET' }, mock.res);

    expect(mock.status()).toBe(405);
    expect(mock.headers.allow).toBe('POST');
    expect(mock.headers['cache-control']).toBe('no-store');
    expect(calls).toHaveLength(0);
  });

  test('입력 검증: 누락·비문자열·과도한 길이·잘못된 JSON은 400을 돌려준다', async () => {
    const { fetchImpl, calls } = createFetchStub(() => okAuthResponse());
    const handler = createLoginHandler({ fetchImpl, getEnv: () => DUMMY_ENV });
    const cases: Array<unknown> = [
      undefined,
      '{not-json',
      { identifier: 'owner' },
      { identifier: 123, password: 'pw' },
      { identifier: '   ', password: 'pw' },
      { identifier: 'owner', password: '' },
      { identifier: 'a'.repeat(201), password: 'pw' },
      { identifier: 'owner', password: 'p'.repeat(201) },
    ];
    for (const body of cases) {
      const mock = createMockRes();
      await handler({ method: 'POST', body }, mock.res);
      expect(mock.status()).toBe(400);
    }
    expect(calls).toHaveLength(0);
  });

  test('업스트림 오류(429/500)나 응답 형식 오류는 502로 일반화하고 내부 오류를 노출하지 않는다', async () => {
    const rateLimited = createFetchStub(() =>
      errorResponse(429, { error_description: 'rate limit exceeded' })
    );
    const handler = createLoginHandler({
      fetchImpl: rateLimited.fetchImpl,
      getEnv: () => DUMMY_ENV,
    });
    const mock = createMockRes();
    await handler({ method: 'POST', body: { identifier: 'owner', password: 'pw' } }, mock.res);
    expect(mock.status()).toBe(502);
    expect(mock.raw()).not.toContain('rate limit');

    const badShape = createFetchStub(() => ({ ok: true, status: 200, json: async () => ({}) }));
    const handler2 = createLoginHandler({ fetchImpl: badShape.fetchImpl, getEnv: () => DUMMY_ENV });
    const mock2 = createMockRes();
    await handler2({ method: 'POST', body: { identifier: 'owner', password: 'pw' } }, mock2.res);
    expect(mock2.status()).toBe(502);
    expect(mock2.headers['cache-control']).toBe('no-store');

    const networkError = createFetchStub(() => new Error('network down'));
    const handler3 = createLoginHandler({
      fetchImpl: networkError.fetchImpl,
      getEnv: () => DUMMY_ENV,
    });
    const mock3 = createMockRes();
    await handler3({ method: 'POST', body: { identifier: 'owner', password: 'pw' } }, mock3.res);
    expect(mock3.status()).toBe(502);
    expect(mock3.raw()).not.toContain('network down');
  });

  test('성공 응답에서 토큰이 빠져 있으면 502를 돌려준다', async () => {
    const { fetchImpl } = createFetchStub(() => okAuthResponse({ refresh_token: undefined }));
    const handler = createLoginHandler({ fetchImpl, getEnv: () => DUMMY_ENV });
    const mock = createMockRes();

    await handler({ method: 'POST', body: { identifier: 'owner', password: 'pw' } }, mock.res);

    expect(mock.status()).toBe(502);
  });

  test('BOARD_LOGIN_ALIASES가 비어 있으면 아이디 요청은 503 안내를 돌려주고 이메일 요청은 통과한다', async () => {
    const { fetchImpl, calls } = createFetchStub(() => okAuthResponse());
    const handler = createLoginHandler({
      fetchImpl,
      getEnv: () => ({
        supabaseUrl: 'https://board-test.supabase.co',
        supabaseAnonKey: 'dummy-anon-key',
        aliases: '',
      }),
    });

    const idRes = createMockRes();
    await handler({ method: 'POST', body: { identifier: 'admin', password: 'pw' } }, idRes.res);
    expect(idRes.status()).toBe(503);
    expect(String(idRes.body().error)).toContain('BOARD_LOGIN_ALIASES');
    expect(calls).toHaveLength(0);

    const emailRes = createMockRes();
    await handler(
      { method: 'POST', body: { identifier: 'direct@example.com', password: 'pw' } },
      emailRes.res
    );
    expect(emailRes.status()).toBe(200);
    expect(calls).toHaveLength(1);
  });

  test('req.body가 비어 있어도 AsyncIterable 스트림 요청 본문을 읽어 로그인을 처리한다', async () => {
    const { fetchImpl, calls } = createFetchStub(() => okAuthResponse());
    const handler = createLoginHandler({ fetchImpl, getEnv: () => DUMMY_ENV });
    const mock = createMockRes();
    const chunks = [Buffer.from('{"identifier":"admin",'), Buffer.from('"password":"pw"}')];
    const streamReq = {
      method: 'POST',
      async *[Symbol.asyncIterator]() {
        for (const chunk of chunks) {
          yield chunk;
        }
      },
    };

    await handler(streamReq, mock.res);

    expect(mock.status()).toBe(200);
    expect(JSON.parse(calls[0]?.init.body ?? '{}')).toEqual({
      email: 'admin@example.com',
      password: 'pw',
    });
  });

  test('Vercel Function(api/login.ts)은 독립 번들을 위해 ../src/ 를 직접 import하지 않는다', () => {
    const source = readFileSync(resolve(import.meta.dir, '../web/api/login.ts'), 'utf8');
    expect(source).not.toMatch(/from\s+['"]\.\.\/src\//);
  });
});
