// gateway-ui-route.test.ts - /gateway 페이지 및 키/로그/테스트 API 스모크 테스트
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { app } from '../src/app.ts';
import { env } from '../src/config/env.ts';
import { authHeader } from './test-auth.ts';

const originalFetch = globalThis.fetch;

function req(path: string, init?: RequestInit): Promise<Response> {
  return app.handle(new Request(`http://localhost${path}`, init));
}
const originalSupabase = { url: env.supabaseUrl, key: env.supabaseServiceKey };

describe('Gateway UI route', () => {
  beforeEach(() => {
    // 실제 Supabase를 때리지 않도록 끄고 env 폴백 경로를 검증한다.
    env.supabaseUrl = '';
    env.supabaseServiceKey = '';
    globalThis.fetch = originalFetch;
  });

  afterEach(() => {
    env.supabaseUrl = originalSupabase.url;
    env.supabaseServiceKey = originalSupabase.key;
    globalThis.fetch = originalFetch;
  });

  test('GET /gateway 는 인증 없이 관리 페이지를 반환한다', async () => {
    const res = await req('/gateway');
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('AI 게이트웨이 관리');
    expect(html).toContain('키·모델 테스트');
    expect(html).toContain('요청 로그');
    expect(html).toContain('OpenCode');
  });

  test('GET /gateway/keys 는 시크릿 없이 401을 반환한다', async () => {
    const res = await req('/gateway/keys');
    expect(res.status).toBe(401);
  });

  test('GET /gateway/keys 는 전체 키를 노출하지 않고 마스킹만 반환한다', async () => {
    const res = await req('/gateway/keys', { headers: authHeader() });
    expect(res.status).toBe(200);
    const json = (await res.json()) as { keys?: Array<Record<string, unknown>> };
    expect(Array.isArray(json.keys)).toBe(true);
    for (const key of json.keys ?? []) {
      expect(typeof key.masked).toBe('string');
      expect(key).not.toHaveProperty('apiKey');
      expect(key).not.toHaveProperty('api_key');
    }
    // 실제 env 키가 응답 어디에도 평문으로 실리지 않는다.
    const raw = JSON.stringify(json);
    for (const secret of [...env.openrouterKeys, ...env.opencodeKeys, ...env.kiloKeys]) {
      if (secret) expect(raw).not.toContain(secret);
    }
  });

  test('POST /gateway/keys 는 Supabase 미설정 시 503과 안내를 반환한다', async () => {
    const res = await req('/gateway/keys', {
      method: 'POST',
      headers: { ...authHeader(), 'content-type': 'application/json' },
      body: JSON.stringify({
        provider: 'openrouter',
        alias: '테스트',
        apiKey: 'or-test-key-123456',
      }),
    });
    expect(res.status).toBe(503);
    const json = (await res.json()) as { error?: { message?: string } };
    expect(json.error?.message).toContain('Supabase');
  });

  test('POST /gateway/test 는 잘못된 입력에 400을 반환한다', async () => {
    const res = await req('/gateway/test', {
      method: 'POST',
      headers: { ...authHeader(), 'content-type': 'application/json' },
      body: JSON.stringify({ provider: 'unknown-provider', model: '', messages: [] }),
    });
    expect(res.status).toBe(400);
  });

  test('GET /v1/models/live 는 새 관리 UI(/gateway)로 리다이렉트한다', async () => {
    const res = await req('/v1/models/live');
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/gateway');
  });

  test('GET /gateway/logs 는 Supabase 미설정 시 메모리 폴백을 반환한다', async () => {
    const res = await req('/gateway/logs?limit=5', { headers: authHeader() });
    expect(res.status).toBe(200);
    const json = (await res.json()) as { source?: string; logs?: unknown[] };
    expect(json.source).toBe('memory');
    expect(Array.isArray(json.logs)).toBe(true);
  });
});
