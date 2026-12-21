import { describe, expect, test } from 'bun:test';
import { readFileSync, readdirSync } from 'node:fs';

describe('Vercel API entrypoints', () => {
  test('each API route has a unique name regardless of file extension', () => {
    const apiDirectory = new URL('../api/', import.meta.url);
    const entrypointNames = readdirSync(apiDirectory)
      .filter((file) => /\.(js|ts)$/.test(file))
      .map((file) => file.replace(/\.(js|ts)$/, ''));

    expect(new Set(entrypointNames).size).toBe(entrypointNames.length);
  });

  test('the site root is explicitly rewritten to the API handler', () => {
    const config = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8')) as {
      rewrites: Array<{ source: string; destination: string }>;
    };

    expect(config.rewrites[0]).toEqual({ source: '/', destination: '/api/index' });
  });
});
