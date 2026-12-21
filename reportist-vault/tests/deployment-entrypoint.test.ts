import { describe, expect, test } from 'bun:test';
import { readdirSync } from 'node:fs';

describe('Vercel API entrypoints', () => {
  test('each API route has a unique name regardless of file extension', () => {
    const apiDirectory = new URL('../api/', import.meta.url);
    const entrypointNames = readdirSync(apiDirectory)
      .filter((file) => /\.(js|ts)$/.test(file))
      .map((file) => file.replace(/\.(js|ts)$/, ''));

    expect(new Set(entrypointNames).size).toBe(entrypointNames.length);
  });
});
