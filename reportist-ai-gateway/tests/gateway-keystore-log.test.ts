// gateway-keystore-log.test.ts - SupabaseKeyStore / KeyRotator.setKeys / RequestLogService
import { describe, expect, test, vi } from 'bun:test';
import { KeyRotator } from '../src/domain/key-rotator/KeyRotator.ts';
import { SupabaseKeyStore } from '../src/domain/key-rotator/SupabaseKeyStore.ts';
import { RequestLogService } from '../src/domain/request-log/RequestLogService.ts';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('SupabaseKeyStore', () => {
  const initialKeys = [
    { provider: 'openrouter' as const, keys: ['or-seed-key1111'] },
    { provider: 'gemini' as const, keys: ['gm-seed-key2222'] },
  ];

  test('비활성화 시 시드 키만 반환하고 fetch를 호출하지 않는다', async () => {
    const fetchSpy = vi.fn(async () => jsonResponse([]));
    const store = new SupabaseKeyStore({
      enabled: false,
      initialKeys,
      fetchImpl: fetchSpy as unknown as typeof fetch,
    });
    expect(store.getKeys('openrouter')).toEqual(['or-seed-key1111']);
    expect(await store.refresh()).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test('기본값으로는 키가 비어 있다 (env 폴백 없음)', () => {
    const store = new SupabaseKeyStore({
      enabled: true,
      supabaseUrl: 'https://example.supabase.co',
      supabaseServiceKey: 'service-role-key',
      fetchImpl: (async () => jsonResponse([])) as unknown as typeof fetch,
    });
    expect(store.getKeys('openrouter')).toEqual([]);
    expect(store.getKeys('kilo')).toEqual([]);
    expect(store.getProviders()).toContain('openrouter');
  });

  test('Supabase 키를 제공사별로 로드하고 별칭을 해시로 조회한다', async () => {
    const fetchSpy = vi.fn(async () =>
      jsonResponse([
        { provider: 'openrouter', alias: '메인 키', api_key: 'or-supabase-key1' },
        { provider: 'openrouter', alias: null, api_key: 'or-supabase-key2' },
        { provider: 'kilo', alias: '킬로 예비', api_key: 'kilo-supabase-key' },
      ])
    );
    const store = new SupabaseKeyStore({
      enabled: true,
      supabaseUrl: 'https://example.supabase.co',
      supabaseServiceKey: 'service-role-key',
      initialKeys,
      fetchImpl: fetchSpy as unknown as typeof fetch,
    });

    expect(await store.refresh()).toBe(true);
    expect(store.getKeys('openrouter')).toEqual(['or-supabase-key1', 'or-supabase-key2']);
    expect(store.getKeys('kilo')).toEqual(['kilo-supabase-key']);
    // DB에 행이 없는 제공사는 시드가 있어도 빈 풀이 된다 (refresh가 DB 행으로 교체).
    expect(store.getKeys('gemini')).toEqual([]);
    expect(store.getAlias('openrouter', 'abase-key1'.slice(-8))).toBe('메인 키');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  test('같은 목록을 다시 읽으면 변경 없음(false)을 반환한다', async () => {
    const rows = [{ provider: 'openrouter', alias: '메인', api_key: 'or-same-key-1234' }];
    const store = new SupabaseKeyStore({
      enabled: true,
      supabaseUrl: 'https://example.supabase.co',
      supabaseServiceKey: 'service-role-key',
      initialKeys,
      fetchImpl: (async () => jsonResponse(rows)) as unknown as typeof fetch,
    });
    expect(await store.refresh()).toBe(true);
    expect(await store.refresh()).toBe(false);
  });

  test('Supabase 조회 실패 시에도 빈 풀을 유지하고 예외를 던지지 않는다', async () => {
    const store = new SupabaseKeyStore({
      enabled: true,
      supabaseUrl: 'https://example.supabase.co',
      supabaseServiceKey: 'service-role-key',
      initialKeys,
      fetchImpl: (async () => {
        throw new Error('네트워크 오류');
      }) as unknown as typeof fetch,
    });
    expect(await store.refresh()).toBe(false);
    expect(store.getKeys('openrouter')).toEqual([]);
  });
});

describe('KeyRotator.setKeys', () => {
  test('새 키 목록으로 큐를 교체하되 살아남은 키의 순서는 유지한다', () => {
    const rotator = new KeyRotator([{ provider: 'openrouter', keys: ['k1', 'k2', 'k3'] }]);
    rotator.acquireKey('openrouter', 'k1'); // k1을 맨 뒤로 보낸다
    rotator.releaseKey('openrouter', 'k1');
    rotator.setKeys('openrouter', ['k2', 'k3', 'k4']);
    expect(rotator.getKeysForProvider('openrouter')).toEqual(['k2', 'k3', 'k4']);
    expect(rotator.getKeyStates('openrouter').map((s) => s.apiKeyHash)).toEqual(['k2', 'k3', 'k4']);
    // 제거된 키의 활성 카운트는 지워진다.
    expect(rotator.getActiveCount('openrouter', 'k1')).toBe(0);
  });
});

describe('RequestLogService', () => {
  const entry = {
    ts: '2026-12-15T00:00:00.000Z',
    provider: 'openrouter',
    modelId: 'openrouter/hy4-flash-free',
    keyHash: 'key11111',
    keyAlias: '메인 키',
    status: 'failure' as const,
    httpStatus: 403,
    category: 'forbidden',
    latencyMs: 120,
    source: 'chat',
    detail: 'workspace access denied',
  };

  test('링 버퍼에 최신순으로 쌓이고 상한을 지킨다', () => {
    const service = new RequestLogService({ persistEnabled: false, maxBuffer: 3 });
    service.record(entry);
    service.record({ ...entry, status: 'success', httpStatus: 200, category: null });
    service.record(entry);
    service.record(entry);
    const recent = service.listRecent(10);
    expect(recent).toHaveLength(3);
    expect(recent[0]?.status).toBe('failure');
  });

  test('Supabase 적재 실패가 record 호출을 깨뜨리지 않는다', async () => {
    const service = new RequestLogService({
      persistEnabled: true,
      supabaseUrl: 'https://example.supabase.co',
      supabaseServiceKey: 'service-role-key',
      fetchImpl: (async () => jsonResponse({}, 500)) as unknown as typeof fetch,
    });
    expect(() => service.record(entry)).not.toThrow();
    // 비동기 적재 실패가 조용히 처리되는지 마이크로태스크를 흘려본다.
    await Promise.resolve();
    expect(service.listRecent(1)).toHaveLength(1);
  });

  test('반복 인증 실패(401)는 같은 경로·사유별로 Supabase 적재를 10분간 생략하고 메모리 버퍼에는 남긴다', async () => {
    const calls: Array<Record<string, unknown>> = [];
    const service = new RequestLogService({
      persistEnabled: true,
      supabaseUrl: 'https://example.supabase.co',
      supabaseServiceKey: 'service-role-key',
      fetchImpl: (async (_input: unknown, init?: RequestInit) => {
        calls.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
        return jsonResponse({}, 201);
      }) as unknown as typeof fetch,
    });
    const authEntry = {
      ...entry,
      provider: 'gateway-auth',
      modelId: '/v1/chat/completions',
      keyHash: null,
      keyAlias: null,
      httpStatus: 401,
      category: 'unauthorized',
      latencyMs: null,
      source: 'auth',
      detail: 'Authorization header missing or invalid',
    };
    service.record(authEntry);
    service.record(authEntry);
    service.record({ ...authEntry, detail: 'Invalid gateway secret' });
    service.record({ ...authEntry, modelId: '/debug/keys' });
    service.record(entry); // 인증 실패가 아닌 일반 로그는 항상 적재
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(calls).toHaveLength(4);
    expect(calls.map((c) => c.model_id)).toEqual([
      '/v1/chat/completions',
      '/v1/chat/completions',
      '/debug/keys',
      'openrouter/hy4-flash-free',
    ]);
    expect(service.listRecent(10)).toHaveLength(5);
  });

  test('Supabase 행은 snake_case로 POST된다', async () => {
    const calls: Array<{ url: string; method?: string; body?: string }> = [];
    const service = new RequestLogService({
      persistEnabled: true,
      supabaseUrl: 'https://example.supabase.co',
      supabaseServiceKey: 'service-role-key',
      fetchImpl: (async (input: unknown, init?: RequestInit) => {
        calls.push({ url: String(input), method: init?.method, body: String(init?.body ?? '') });
        return jsonResponse({}, 201);
      }) as unknown as typeof fetch,
    });
    service.record(entry);
    await Promise.resolve();
    await Promise.resolve();
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toContain('/rest/v1/gateway_request_logs');
    const body = JSON.parse(calls[0]?.body ?? '{}') as Record<string, unknown>;
    expect(body.model_id).toBe('openrouter/hy4-flash-free');
    expect(body.key_alias).toBe('메인 키');
    expect(body.http_status).toBe(403);
  });
});
