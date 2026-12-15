// tests/env.test.ts - 환경 변수 로딩 및 Kilo 키 풀 포함 검증

import { afterEach, describe, expect, it } from 'bun:test';
import { loadEnv } from '../src/config/env.ts';

const ENV_KEYS = [
  'KILO_API_KEY',
  'KILO_API_KEYS',
  'OPENROUTER_API_KEY',
  'OPENROUTER_API_KEYS',
] as const;
const originals = new Map(ENV_KEYS.map((key) => [key, process.env[key]]));

afterEach(() => {
  for (const key of ENV_KEYS) {
    const original = originals.get(key);
    if (original === undefined) delete process.env[key];
    else process.env[key] = original;
  }
});

describe('loadEnv - Kilo 키 로딩', () => {
  it('KILO_API_KEY/KEYS가 설정되면 kiloKeys에 로드된다', () => {
    process.env.KILO_API_KEY = 'kilo-a,kilo-b';
    process.env.KILO_API_KEYS = 'kilo-c';

    expect(loadEnv().kiloKeys).toEqual(['kilo-a', 'kilo-b', 'kilo-c']);
  });

  it('다른 제공사 키와 함께 평소대로 로드된다', () => {
    process.env.KILO_API_KEY = 'kilo-a';
    process.env.OPENROUTER_API_KEY = 'or-a, or-b';

    const config = loadEnv();
    expect(config.openrouterKeys).toEqual(['or-a', 'or-b']);
    expect(config.kiloKeys).toEqual(['kilo-a']);
  });

  it('로드된 Kilo 키가 ProxyService 슬롯 풀에 포함된다', async () => {
    process.env.KILO_API_KEY = 'kilo-a';
    process.env.OPENROUTER_API_KEY = 'or-a';
    const config = loadEnv();
    const { ProxyService } = await import('../src/domain/proxy/ProxyService.ts');

    const slots = new ProxyService(undefined, [
      { provider: 'openrouter', keys: config.openrouterKeys },
      { provider: 'kilo', keys: config.kiloKeys },
    ]).getSlots();
    expect(slots).toContainEqual({ provider: 'kilo', key: 'kilo-a' });
  });
});
