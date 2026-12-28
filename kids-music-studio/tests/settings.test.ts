import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApiHandler, createServices } from '../src/server/app.ts';
import { loadServerEnv } from '../src/server/config/env.ts';
import { SettingsStore, maskSecret } from '../src/server/domain/settings/SettingsStore.ts';

const tempDirs: string[] = [];

function makeEnv(overrides: Record<string, string | undefined> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'kids-music-settings-test-'));
  tempDirs.push(dir);
  return loadServerEnv({ KIDS_DATA_DIR: dir, REPORTIST_AI_GATEWAY_SECRET: '', ...overrides }, dir);
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function jsonInit(method: string, body: unknown): RequestInit {
  return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

async function call(handler: (request: Request) => Promise<Response>, path: string, init?: RequestInit) {
  const response = await handler(new Request(`http://local${path}`, init));
  return { status: response.status, body: (await response.json()) as any };
}

describe('SettingsStore', () => {
  test('masks secrets to the last 4 characters only', () => {
    expect(maskSecret('')).toBe('');
    expect(maskSecret('abcd')).toBe('••••');
    expect(maskSecret('super-secret-value-1234')).toBe('••••••••1234');
  });

  test('screen-saved settings take priority over env', () => {
    const env = makeEnv({ REPORTIST_AI_GATEWAY_SECRET: 'env-secret', REPORTIST_AI_GATEWAY_URL: 'https://env.example' });
    const store = new SettingsStore(env.dataDir);
    expect(store.resolve(env)).toMatchObject({ baseUrl: 'https://env.example', secret: 'env-secret', secretSource: 'env', urlSource: 'env' });

    store.update({ gatewayUrl: 'https://screen.example/', gatewaySecret: 'screen-secret' });
    const resolved = store.resolve(env);
    expect(resolved).toMatchObject({ baseUrl: 'https://screen.example', secret: 'screen-secret', secretSource: 'settings', urlSource: 'settings' });

    // null로 지우면 env로 폴백
    store.update({ gatewaySecret: null });
    expect(store.resolve(env).secret).toBe('env-secret');
    expect(store.resolve(env).secretSource).toBe('env');
  });

  test('persists settings to data/settings.json and survives reload', () => {
    const env = makeEnv();
    new SettingsStore(env.dataDir).update({ gatewayUrl: 'https://gw.example', gatewaySecret: 'abc123' });
    const raw = JSON.parse(readFileSync(join(env.dataDir, 'settings.json'), 'utf8'));
    expect(raw).toEqual({ gatewayUrl: 'https://gw.example', gatewaySecret: 'abc123' });
    const reloaded = new SettingsStore(env.dataDir).load();
    expect(reloaded.gatewaySecret).toBe('abc123');
  });
});

describe('settings API', () => {
  test('GET/PATCH /api/settings updates runtime gateway without exposing the secret', async () => {
    const env = makeEnv();
    const handler = createApiHandler({ env });

    const before = await call(handler, '/api/system');
    expect(before.body.gatewayConfigured).toBe(false);
    expect(before.body.settings.secretConfigured).toBe(false);

    const saved = await call(handler, '/api/settings', jsonInit('PATCH', { gatewayUrl: 'https://gw.example', gatewaySecret: 'my-secret-value-9999' }));
    expect(saved.status).toBe(200);
    expect(saved.body.gatewayConfigured).toBe(true);
    expect(saved.body.settings.secretConfigured).toBe(true);
    expect(saved.body.settings.secretSource).toBe('settings');
    expect(saved.body.settings.secretMasked).toBe('••••••••9999');
    // 응답 JSON 어디에도 원문 시크릿이 없어야 한다
    expect(JSON.stringify(saved.body)).not.toContain('my-secret-value-9999');

    const after = await call(handler, '/api/system');
    expect(after.body.gatewayConfigured).toBe(true);
    expect(after.body.gatewayUrl).toBe('https://gw.example');
    expect(JSON.stringify(after.body)).not.toContain('my-secret-value-9999');

    // 같은 서비스 인스턴스에서 게이트웨이 클라이언트가 즉시 새 설정을 쓴다
    const services = createServices({ env });
    expect(services.gateway.isConfigured()).toBe(true);
    expect(services.gateway.getConfig().secret).toBe('my-secret-value-9999');

    // 지우면 비설정 상태로 돌아간다
    const cleared = await call(handler, '/api/settings', jsonInit('PATCH', { gatewaySecret: null }));
    expect(cleared.body.gatewayConfigured).toBe(false);
    expect(cleared.body.settings.secretConfigured).toBe(false);
  });

  test('rejects invalid gateway URLs and reports unconfigured test calls', async () => {
    const env = makeEnv();
    const handler = createApiHandler({ env });
    const bad = await call(handler, '/api/settings', jsonInit('PATCH', { gatewayUrl: 'ftp://nope' }));
    expect(bad.status).toBe(400);
    const malformed = await call(handler, '/api/settings', jsonInit('PATCH', { gatewayUrl: 'not a url' }));
    expect(malformed.status).toBe(400);
    const test = await call(handler, '/api/settings/test', jsonInit('POST', {}));
    expect(test.status).toBe(400);
    expect(test.body.code).toBe('GATEWAY_NOT_CONFIGURED');
  });

  test('a saved secret makes planner/API treat gateway as configured', async () => {
    const env = makeEnv();
    const handler = createApiHandler({ env });
    await call(handler, '/api/settings', jsonInit('PATCH', { gatewaySecret: 'secret-xyz' }));
    const created = await call(handler, '/api/projects', jsonInit('POST', {}));
    const id = created.body.project.id;
    // 시크릿이 있으므로 LLM 호출을 시도하지만 가짜 주소/네트워크라 폴백 기획으로 돌아온다
    const planned = await call(handler, `/api/projects/${id}/plan`, jsonInit('POST', { themeKo: '바다', trackCount: 5, sceneCount: 5 }));
    expect(planned.status).toBe(200);
    expect(planned.body.plan.music.tracks).toHaveLength(5);
  });
});
