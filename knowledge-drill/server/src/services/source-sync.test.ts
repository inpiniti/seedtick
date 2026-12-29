import { describe, expect, test } from 'bun:test';
import { classifySourceHead, parseSourceState } from './source-sync.ts';

describe('classifySourceHead', () => {
  test('기준선이 없으면 baseline', () => {
    expect(classifySourceHead(null, 'abc123')).toBe('baseline');
    expect(classifySourceHead('', 'abc123')).toBe('baseline');
  });

  test('head가 같으면 up-to-date', () => {
    expect(classifySourceHead('abc123', 'abc123')).toBe('up-to-date');
  });

  test('head가 다르면 changed', () => {
    expect(classifySourceHead('abc123', 'def456')).toBe('changed');
  });

  test('head를 확인하지 못하면 unknown으로 남긴다', () => {
    expect(classifySourceHead('abc123', null)).toBe('unknown');
    expect(classifySourceHead(null, null)).toBe('unknown');
  });
});

describe('parseSourceState', () => {
  test('스냅샷의 소스별 commit 기준선을 읽는다', () => {
    const parsed = parseSourceState(
      JSON.stringify({
        generatedAt: '2026-12-08T00:00:00.000Z',
        sources: {
          'leonardomso/33-js-concepts': { commitSha: 'abc', syncedAt: '2026-12-08T00:00:00.000Z' },
        },
      })
    );
    expect(parsed.sources?.['leonardomso/33-js-concepts']?.commitSha).toBe('abc');
  });

  test('깨진 JSON은 빈 스냅샷으로 폴백한다', () => {
    expect(parseSourceState('{not json').sources).toEqual({});
    expect(parseSourceState('null').sources).toEqual({});
  });
});
