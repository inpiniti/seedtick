import { describe, expect, test } from 'bun:test';
import { stageForMode } from './service.ts';

describe('stageForMode', () => {
  test('auto-ladder는 숙달 단계를 1~4로 제한한다', () => {
    expect(stageForMode(0, 'auto-ladder')).toBe(1);
    expect(stageForMode(2, 'auto-ladder')).toBe(2);
    expect(stageForMode(4, 'auto-ladder')).toBe(4);
    expect(stageForMode(9, 'auto-ladder')).toBe(4);
  });

  test('mcq-first는 초반에 5지선다만, 이후에는 주관식으로 간다', () => {
    expect(stageForMode(1, 'mcq-first')).toBe(1);
    expect(stageForMode(2, 'mcq-first')).toBe(1);
    expect(stageForMode(3, 'mcq-first')).toBe(3);
    expect(stageForMode(4, 'mcq-first')).toBe(3);
  });

  test('interview는 4단계 전까지 설계 시나리오를 강제하지 않는다', () => {
    expect(stageForMode(1, 'interview')).toBe(3);
    expect(stageForMode(3, 'interview')).toBe(3);
    expect(stageForMode(4, 'interview')).toBe(4);
  });
});
