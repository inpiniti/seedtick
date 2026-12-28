// tests/env.test.ts - 제공사 키는 env에 없고 DB에서만 온다는 검증

import { afterEach, describe, expect, it } from 'bun:test';
import { loadEnv } from '../src/config/env.ts';

const ENV_KEYS = [
  'KILO_API_KEY',
  'KILO_API_KEYS',
  'OPENROUTER_API_KEY',
  'OPENROUTER_API_KEYS',
  'CLINE_API_KEY',
  'GEMINI_API_KEY',
  'OPENCODE_API_KEY',
  'OPENCODE_API_KEYS',
] as const;
const originals = new Map(ENV_KEYS.map((key) => [key, process.env[key]]));

afterEach(() => {
  for (const key of ENV_KEYS) {
    const original = originals.get(key);
    if (original === undefined) delete process.env[key];
    else process.env[key] = original;
  }
});

describe('loadEnv - 제공사 키 env 제거', () => {
  it('제공사 API 키 env를 설정해도 EnvConfig에 키 필드가 생기지 않는다', () => {
    process.env.KILO_API_KEY = 'kilo-a,kilo-b';
    process.env.OPENROUTER_API_KEY = 'or-a';
    process.env.OPENCODE_API_KEYS = 'oc-a';

    const config = loadEnv() as unknown as Record<string, unknown>;
    expect(config.kiloKeys).toBeUndefined();
    expect(config.openrouterKeys).toBeUndefined();
    expect(config.electronhubKeys).toBeUndefined();
    expect(config.geminiKeys).toBeUndefined();
    expect(config.opencodeKeys).toBeUndefined();
  });

  it('DB에서 로드된 키(시드)는 ProxyService 슬롯 풀에 포함된다', async () => {
    const { ProxyService } = await import('../src/domain/proxy/ProxyService.ts');

    const slots = new ProxyService(undefined, [
      { provider: 'openrouter', keys: ['or-a'] },
      { provider: 'kilo', keys: ['kilo-a'] },
    ]).getSlots();
    expect(slots).toContainEqual({ provider: 'kilo', key: 'kilo-a' });
  });
});
