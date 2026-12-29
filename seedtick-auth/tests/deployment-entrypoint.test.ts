import { describe, expect, test } from 'bun:test';
import { readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

describe('Vercel API entrypoints', () => {
  test('each API route has a unique name regardless of file extension', () => {
    const apiDirectory = new URL('../api/', import.meta.url);
    const entrypointNames = readdirSync(apiDirectory)
      .filter((file) => /\.(js|ts)$/.test(file))
      .map((file) => file.replace(/\.(js|ts)$/, ''));

    expect(new Set(entrypointNames).size).toBe(entrypointNames.length);
  });

  test('api/index.js 번들이 존재하고 /health 요청을 처리한다', async () => {
    const bundlePath = fileURLToPath(new URL('../api/index.js', import.meta.url));
    expect(statSync(bundlePath).size).toBeGreaterThan(0);

    const entry = (await import(new URL('../api/index.js', import.meta.url).href)) as {
      default: { fetch: (request: Request) => Promise<Response> };
    };
    expect(typeof entry.default.fetch).toBe('function');

    const health = await entry.default.fetch(new Request('http://localhost/health'));
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({ status: 'ok' });

    const root = await entry.default.fetch(new Request('http://localhost/'));
    expect(root.status).toBe(200);
    expect(await root.text()).toContain('Seedtick Auth');
  });
});
