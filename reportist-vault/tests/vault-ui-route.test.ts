// vault-ui-route.test.ts - /vault 페이지 및 계정/비밀값/프로젝트 API 스모크 테스트
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { app } from '../src/app.ts';
import { DEFAULT_AUTH_SERVICE_URL, env } from '../src/config/env.ts';
import { signAuthToken } from '../src/domain/auth/AuthToken.ts';
import { authHeader } from './test-auth.ts';

const originalFetch = globalThis.fetch;

function req(path: string, init?: RequestInit): Promise<Response> {
  return app.handle(new Request(`http://localhost${path}`, init));
}

const AUTH_TOKEN_SECRET = 'test-auth-token-secret';

const originalSupabase = {
  url: env.supabaseUrl,
  key: env.supabaseServiceKey,
  vaultEncryptionKey: env.vaultEncryptionKey,
  vaultAccessSecret: env.vaultAccessSecret,
  authTokenSecret: env.authTokenSecret,
  authServiceUrl: env.authServiceUrl,
};

function signedAuthToken(ttlSeconds = 3600, secret = AUTH_TOKEN_SECRET): string {
  return signAuthToken({ sub: 'owner', ttlSeconds, secret }).token;
}

function mockVaultFetch() {
  const posts: Array<{ url: string; body: Record<string, unknown> }> = [];
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    if (url.includes('/rest/v1/vault_accounts') && method === 'POST') {
      posts.push({ url, body });
      return new Response(
        JSON.stringify([
          {
            id: 'acc-1',
            service: body.service,
            alias: body.alias,
            login_id: null,
            login_url: null,
            note: null,
          },
        ]),
        { status: 201, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('/rest/v1/vault_accounts')) {
      return new Response(
        JSON.stringify([
          {
            id: 'acc-1',
            service: 'supabase',
            alias: '메인 supabase',
            login_id: 'me@example.com',
            login_url: null,
            note: null,
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('/rest/v1/vault_secrets') && url.includes('/reveal')) {
      return new Response(
        JSON.stringify([{ kind: 'password', label: '로그인', value: 'pw-1234' }]),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }
      );
    }
    if (url.includes('/rest/v1/vault_secrets') && method === 'POST') {
      posts.push({ url, body });
      return new Response(
        JSON.stringify([
          {
            id: 'sec-1',
            account_id: body.account_id,
            kind: body.kind,
            label: body.label,
            value: body.value,
          },
        ]),
        { status: 201, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('/rest/v1/vault_secrets')) {
      return new Response(
        JSON.stringify([
          {
            id: 'sec-1',
            account_id: 'acc-1',
            kind: 'password',
            label: '로그인 비밀번호',
            value: 'super-secret-password',
          },
          {
            id: 'sec-2',
            account_id: 'acc-1',
            kind: 'service_role',
            label: 'service_role 키',
            value: 'sbp-test-key-87654321',
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('/rest/v1/vault_projects') && method === 'POST') {
      posts.push({ url, body });
      return new Response(
        JSON.stringify([
          {
            id: 'proj-1',
            account_id: body.account_id,
            name: body.name,
            url: body.url ?? null,
            note: body.note ?? null,
          },
        ]),
        { status: 201, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('/rest/v1/vault_projects')) {
      return new Response(
        JSON.stringify([
          {
            id: 'proj-1',
            account_id: 'acc-1',
            name: 'seedtick-web',
            url: 'https://example.supabase.co',
            note: '메인 DB',
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('/rest/v1/vault_accounts') || url.includes('/rest/v1/vault_projects')) {
      return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return originalFetch(input as never, init);
  }) as unknown as typeof fetch;
  return posts;
}

describe('Vault UI route', () => {
  beforeEach(() => {
    env.vaultAccessSecret = '';
    env.authTokenSecret = '';
    env.authServiceUrl = DEFAULT_AUTH_SERVICE_URL;
    env.supabaseUrl = '';
    env.supabaseServiceKey = '';
    env.vaultEncryptionKey = Buffer.alloc(32, 7).toString('base64');
    globalThis.fetch = originalFetch;
  });

  afterEach(() => {
    env.vaultAccessSecret = originalSupabase.vaultAccessSecret;
    env.authTokenSecret = originalSupabase.authTokenSecret;
    env.authServiceUrl = originalSupabase.authServiceUrl;
    env.supabaseUrl = originalSupabase.url;
    env.supabaseServiceKey = originalSupabase.key;
    env.vaultEncryptionKey = originalSupabase.vaultEncryptionKey;
    globalThis.fetch = originalFetch;
  });

  test('GET /vault 는 인증 없이 계정 볼트 페이지를 반환한다', async () => {
    const res = await req('/vault');
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('계정 볼트');
    expect(html).toContain('Supabase');
    expect(html).toContain('Vercel');
    expect(html).toContain('Railway');
    expect(html).toContain('계정 별칭');
    expect(html).toContain('비밀값 추가하기');
    expect(html).toContain('id="btnGenerateSecret"');
    expect(html).toContain('window.crypto.getRandomValues(bytes)');
    expect(html).toContain('function generateSecret()');
    expect(html).toContain('프로젝트 추가하기');
    expect(html).toContain('function addAccount(serviceId)');
    expect(html).toContain('function copySecret(secret, btn)');
    expect(html).toContain('/vault/secrets/');
    expect(html).toContain('/reveal');
    expect(html).toContain('Vault 접속 시크릿');
    expect(html).not.toContain('href="/gateway"');
  });

  test('GET /vault 인라인 스크립트는 문법 오류 없이 파싱된다', async () => {
    const res = await req('/vault');
    const html = await res.text();
    const start = html.indexOf('<script>') + '<script>'.length;
    const script = html.slice(start, html.lastIndexOf('</script>'));
    expect(() => new Function(script)).not.toThrow();
  });

  test('GET /vault/state 는 시크릿 없이 401을 반환한다', async () => {
    const res = await req('/vault/state');
    expect(res.status).toBe(401);
  });

  test('게이트웨이 시크릿은 Vault 데이터 API 인증에 사용할 수 없다', async () => {
    const res = await req('/vault/state', {
      headers: { authorization: 'Bearer test-gateway-secret' },
    });
    expect(res.status).toBe(401);
  });

  test('GET /vault/state 는 AUTH_TOKEN_SECRET이 설정되면 유효한 Auth 토큰을 허용한다', async () => {
    env.supabaseUrl = 'https://example.supabase.co';
    env.supabaseServiceKey = 'service-role-key';
    env.authTokenSecret = AUTH_TOKEN_SECRET;
    mockVaultFetch();

    const res = await req('/vault/state', {
      headers: { authorization: `Bearer ${signedAuthToken()}` },
    });
    expect(res.status).toBe(200);
    const json = (await res.json()) as { accounts: unknown[] };
    expect(json.accounts).toHaveLength(1);
  });

  test('무효·만료·위조 Auth 토큰은 401이고 AUTH_TOKEN_SECRET 미설정 시에도 거부한다', async () => {
    env.supabaseUrl = 'https://example.supabase.co';
    env.supabaseServiceKey = 'service-role-key';
    env.authTokenSecret = AUTH_TOKEN_SECRET;

    const malformed = await req('/vault/state', {
      headers: { authorization: 'Bearer v1.invalid.token' },
    });
    expect(malformed.status).toBe(401);

    const expired = await req('/vault/state', {
      headers: { authorization: `Bearer ${signedAuthToken(-10)}` },
    });
    expect(expired.status).toBe(401);

    const wrongSecret = await req('/vault/state', {
      headers: { authorization: `Bearer ${signedAuthToken(3600, 'wrong-secret')}` },
    });
    expect(wrongSecret.status).toBe(401);

    env.authTokenSecret = '';
    const validButUnconfigured = await req('/vault/state', {
      headers: { authorization: `Bearer ${signedAuthToken()}` },
    });
    expect(validButUnconfigured.status).toBe(401);
  });

  test('AUTH_TOKEN_SECRET이 설정돼도 VAULT_ACCESS_SECRET 인증은 계속 유효하다', async () => {
    env.supabaseUrl = 'https://example.supabase.co';
    env.supabaseServiceKey = 'service-role-key';
    env.authTokenSecret = AUTH_TOKEN_SECRET;
    mockVaultFetch();

    const res = await req('/vault/state', { headers: authHeader() });
    expect(res.status).toBe(200);
  });

  test('GET /vault 는 Auth로 로그인 버튼과 주입된 Auth 서비스 URL을 포함한다', async () => {
    env.authServiceUrl = 'https://auth.example.com/';
    const res = await req('/vault');
    const html = await res.text();
    expect(html).toContain('id="authLoginBtn"');
    expect(html).toContain('Auth로 로그인');
    expect(html).toContain('id="authStatus"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('id="authLogoutBtn"');
    expect(html).toContain('seedtick-auth');
    expect(html).toContain("AUTH_TOKEN_STORAGE_KEY = 'vault_auth_token'");
    expect(html).toContain('var AUTH_SERVICE_URL = "https://auth.example.com/";');
    expect(html).toContain('Auth로 로그인하거나 Vault 접속 시크릿을 확인해 주세요');
    expect(html).toContain('Auth 로그인됨');
    expect(html).toContain('시크릿 입력됨');

    // 주입 문자열에 HTML/스크립트를 깨뜨릴 문자가 있어도 이스케이프돼야 한다.
    env.authServiceUrl = 'https://auth.example.com/"><script>alert(1)</script>';
    const escapedHtml = await (await req('/vault')).text();
    expect(escapedHtml).not.toContain('"><script>alert(1)</script>');
    expect(escapedHtml).toContain('\\u003cscript\\u003e');
  });

  test('GET /vault/state 는 목록에서 비밀값을 마스킹만 반환하고 전체 값을 싣지 않는다', async () => {
    env.supabaseUrl = 'https://example.supabase.co';
    env.supabaseServiceKey = 'service-role-key';
    mockVaultFetch();

    const res = await req('/vault/state', { headers: authHeader() });
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      accounts: Array<Record<string, unknown>>;
      secrets: Array<Record<string, unknown>>;
      projects: Array<Record<string, unknown>>;
    };
    expect(json.accounts).toHaveLength(1);
    expect(json.accounts[0]?.alias).toBe('메인 supabase');
    expect(json.secrets).toHaveLength(2);
    expect(json.secrets[0]?.masked).toBe('••••••••');
    expect(json.secrets[1]?.masked).toBe('sbp-…4321');
    const raw = JSON.stringify(json);
    expect(raw).not.toContain('super-secret-password');
    expect(raw).not.toContain('sbp-test-key-87654321');
    expect(json.projects[0]?.name).toBe('seedtick-web');
  });

  test('GET /vault/secrets/:id/reveal 는 복사 전용으로 전체 값을 반환한다', async () => {
    env.supabaseUrl = 'https://example.supabase.co';
    env.supabaseServiceKey = 'service-role-key';
    globalThis.fetch = (async (input: unknown) => {
      const url = String(input);
      if (url.includes('/rest/v1/vault_secrets')) {
        return new Response(
          JSON.stringify([{ kind: 'password', label: '로그인', value: 'pw-1234-abcd' }]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return originalFetch(input as never);
    }) as unknown as typeof fetch;

    const res = await req('/vault/secrets/sec-1/reveal', { headers: authHeader() });
    expect(res.status).toBe(200);
    const json = (await res.json()) as { value?: string };
    expect(json.value).toBe('pw-1234-abcd');
  });

  test('비밀값은 DB에 암호화해 저장하고 인증된 reveal에서만 복호화한다', async () => {
    env.supabaseUrl = 'https://example.supabase.co';
    env.supabaseServiceKey = 'service-role-key';
    let storedValue = '';
    globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/rest/v1/vault_secrets') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as { value: string };
        storedValue = body.value;
        return new Response(
          JSON.stringify([
            {
              id: 'sec-encrypted',
              account_id: 'acc-1',
              kind: 'api_key',
              label: '토큰',
              value: storedValue,
            },
          ]),
          { status: 201, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/rest/v1/vault_secrets')) {
        return new Response(
          JSON.stringify([
            {
              id: 'sec-encrypted',
              kind: 'api_key',
              label: '토큰',
              value: storedValue,
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/rest/v1/vault_accounts') || url.includes('/rest/v1/vault_projects')) {
        return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return originalFetch(input as never, init);
    }) as unknown as typeof fetch;

    const saved = await req('/vault/secrets', {
      method: 'POST',
      headers: { ...authHeader(), 'content-type': 'application/json' },
      body: JSON.stringify({
        accountId: 'acc-1',
        kind: 'api_key',
        label: '토큰',
        value: 'very-sensitive-api-key',
      }),
    });

    expect(saved.status).toBe(200);
    expect(storedValue).not.toBe('very-sensitive-api-key');
    expect(storedValue.startsWith('v1:')).toBe(true);

    const state = await req('/vault/state', { headers: authHeader() });
    expect(state.status).toBe(200);
    const stateJson = await state.json();
    expect(JSON.stringify(stateJson)).not.toContain('very-sensitive-api-key');
    expect(stateJson).toMatchObject({ secrets: [{ masked: 'very…-key' }] });

    env.vaultEncryptionKey = Buffer.alloc(32, 8).toString('base64');
    const unavailable = await req('/vault/secrets/sec-encrypted/reveal', { headers: authHeader() });
    expect(unavailable.status).toBe(503);

    env.vaultEncryptionKey = Buffer.alloc(32, 7).toString('base64');
    const revealed = await req('/vault/secrets/sec-encrypted/reveal', { headers: authHeader() });
    expect(revealed.status).toBe(200);
    expect(await revealed.json()).toMatchObject({ value: 'very-sensitive-api-key' });
  });

  test('로그인 ID는 DB에 암호화해 저장하고 계정 응답에서만 복호화한다', async () => {
    env.supabaseUrl = 'https://example.supabase.co';
    env.supabaseServiceKey = 'service-role-key';
    let storedLoginId = '';
    globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/rest/v1/vault_accounts') && init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body)) as { login_id: string };
        storedLoginId = body.login_id;
        return new Response(
          JSON.stringify([
            {
              id: 'acc-1',
              service: 'supabase',
              alias: '개인 계정',
              login_id: storedLoginId,
              login_url: null,
              note: null,
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/rest/v1/vault_accounts')) {
        return new Response(
          JSON.stringify([
            {
              id: 'acc-1',
              service: 'supabase',
              alias: '개인 계정',
              login_id: storedLoginId,
              login_url: null,
              note: null,
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/rest/v1/vault_secrets') || url.includes('/rest/v1/vault_projects')) {
        return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return originalFetch(input as never, init);
    }) as unknown as typeof fetch;

    const updated = await req('/vault/accounts/acc-1', {
      method: 'PATCH',
      headers: { ...authHeader(), 'content-type': 'application/json' },
      body: JSON.stringify({ loginId: 'owner@example.com' }),
    });
    expect(updated.status).toBe(200);
    expect(storedLoginId).not.toBe('owner@example.com');
    expect(storedLoginId.startsWith('v1:')).toBe(true);
    expect(await updated.json()).toMatchObject({ loginId: 'owner@example.com' });

    const state = await req('/vault/state', { headers: authHeader() });
    expect(state.status).toBe(200);
    expect(await state.json()).toMatchObject({
      accounts: [{ loginId: 'owner@example.com' }],
    });
  });

  test('암호화 키가 없으면 비밀값 저장을 거부해요', async () => {
    env.supabaseUrl = 'https://example.supabase.co';
    env.supabaseServiceKey = 'service-role-key';
    env.vaultEncryptionKey = '';

    const res = await req('/vault/secrets', {
      method: 'POST',
      headers: { ...authHeader(), 'content-type': 'application/json' },
      body: JSON.stringify({
        accountId: 'acc-1',
        kind: 'api_key',
        label: '토큰',
        value: 'must-not-be-saved',
      }),
    });

    expect(res.status).toBe(503);
  });

  test('POST /vault/accounts 는 별칭만으로 계정을 만들고 잘못된 입력은 400이다', async () => {
    env.supabaseUrl = 'https://example.supabase.co';
    env.supabaseServiceKey = 'service-role-key';
    const posts = mockVaultFetch();

    const ok = await req('/vault/accounts', {
      method: 'POST',
      headers: { ...authHeader(), 'content-type': 'application/json' },
      body: JSON.stringify({ service: 'vercel', alias: '회사 vercel' }),
    });
    expect(ok.status).toBe(200);
    const json = (await ok.json()) as { alias?: string; service?: string };
    expect(json.alias).toBe('회사 vercel');
    expect(json.service).toBe('vercel');
    expect(posts).toHaveLength(1);

    const noAlias = await req('/vault/accounts', {
      method: 'POST',
      headers: { ...authHeader(), 'content-type': 'application/json' },
      body: JSON.stringify({ service: 'vercel', alias: '  ' }),
    });
    expect(noAlias.status).toBe(400);

    const badService = await req('/vault/accounts', {
      method: 'POST',
      headers: { ...authHeader(), 'content-type': 'application/json' },
      body: JSON.stringify({ service: 'unknown', alias: 'x' }),
    });
    expect(badService.status).toBe(400);
  });

  test('새 Supabase secret key는 apikey 헤더로 보내고 legacy service_role만 bearer로 보낸다', async () => {
    env.supabaseUrl = 'https://example.supabase.co';
    const requestHeaders: Headers[] = [];
    globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
      if (String(input).includes('/rest/v1/vault_accounts')) {
        requestHeaders.push(new Headers(init?.headers));
        const body = JSON.parse(String(init?.body)) as { service: string; alias: string };
        return new Response(
          JSON.stringify([
            {
              id: `acc-${requestHeaders.length}`,
              service: body.service,
              alias: body.alias,
              login_id: null,
              login_url: null,
              note: null,
            },
          ]),
          { status: 201, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return originalFetch(input as never, init);
    }) as unknown as typeof fetch;

    const saveAccount = () =>
      req('/vault/accounts', {
        method: 'POST',
        headers: { ...authHeader(), 'content-type': 'application/json' },
        body: JSON.stringify({ service: 'supabase', alias: '메인' }),
      });

    env.supabaseServiceKey = 'sb_secret_test-key';
    expect((await saveAccount()).status).toBe(200);
    env.supabaseServiceKey = 'eyJlegacy-service-role';
    expect((await saveAccount()).status).toBe(200);

    expect(requestHeaders[0]?.get('apikey')).toBe('sb_secret_test-key');
    expect(requestHeaders[0]?.has('authorization')).toBe(false);
    expect(requestHeaders[1]?.get('apikey')).toBe('eyJlegacy-service-role');
    expect(requestHeaders[1]?.get('authorization')).toBe('Bearer eyJlegacy-service-role');
  });

  test('POST /vault/accounts 는 Supabase 미설정 시 503과 안내를 반환한다', async () => {
    const res = await req('/vault/accounts', {
      method: 'POST',
      headers: { ...authHeader(), 'content-type': 'application/json' },
      body: JSON.stringify({ service: 'supabase', alias: '메인' }),
    });
    expect(res.status).toBe(503);
    const json = (await res.json()) as { error?: { message?: string } };
    expect(json.error?.message).toContain('migration_vault_accounts.sql');
  });

  test('POST /vault/secrets 와 /vault/projects 는 계정 아래에 저장하고 마스킹/검증을 한다', async () => {
    env.supabaseUrl = 'https://example.supabase.co';
    env.supabaseServiceKey = 'service-role-key';
    mockVaultFetch();

    const secretRes = await req('/vault/secrets', {
      method: 'POST',
      headers: { ...authHeader(), 'content-type': 'application/json' },
      body: JSON.stringify({
        accountId: 'acc-1',
        kind: 'api_key',
        label: 'anon 키',
        value: 'eyJ-test-key-12345678',
      }),
    });
    expect(secretRes.status).toBe(200);
    const secretJson = (await secretRes.json()) as { masked?: string; value?: string };
    expect(secretJson.masked).toBe('eyJ-…5678');
    expect(secretJson.value).toBeUndefined();

    const badSecret = await req('/vault/secrets', {
      method: 'POST',
      headers: { ...authHeader(), 'content-type': 'application/json' },
      body: JSON.stringify({ accountId: 'acc-1', kind: 'api_key', label: '', value: '' }),
    });
    expect(badSecret.status).toBe(400);

    const projectRes = await req('/vault/projects', {
      method: 'POST',
      headers: { ...authHeader(), 'content-type': 'application/json' },
      body: JSON.stringify({
        accountId: 'acc-1',
        name: 'seedtick-web',
        url: 'https://vercel.com/team/seedtick-web',
        note: '메인 호스팅',
      }),
    });
    expect(projectRes.status).toBe(200);
    const projectJson = (await projectRes.json()) as { name?: string };
    expect(projectJson.name).toBe('seedtick-web');

    const badProject = await req('/vault/projects', {
      method: 'POST',
      headers: { ...authHeader(), 'content-type': 'application/json' },
      body: JSON.stringify({ accountId: 'acc-1', name: '' }),
    });
    expect(badProject.status).toBe(400);
  });
});
