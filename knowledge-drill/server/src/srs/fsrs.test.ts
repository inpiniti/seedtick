import { describe, expect, test } from 'bun:test';
import { type RatingInput, deriveRating } from './fsrs.ts';

const base: RatingInput = {
  correct: true,
  questionType: 'mcq5',
  responseMs: 8_000,
  usedHint: false,
  didNotKnow: false,
  scorePercent: 100,
};

describe('deriveRating', () => {
  test('틀리면 Again(1)', () => {
    expect(deriveRating({ ...base, correct: false })).toBe(1);
    expect(deriveRating({ ...base, didNotKnow: true })).toBe(1);
    expect(deriveRating({ ...base, selfReportedGuess: true })).toBe(1);
  });

  test('주관식 점수가 60점 미만이면 Again(1)', () => {
    expect(deriveRating({ ...base, scorePercent: 55 })).toBe(1);
  });

  test('힌트를 쓰거나 25초를 넘기면 Hard(2)', () => {
    expect(deriveRating({ ...base, usedHint: true })).toBe(2);
    expect(deriveRating({ ...base, responseMs: 30_000 })).toBe(2);
  });

  test('점수 구간에 따라 Good/Easy를 고른다', () => {
    expect(deriveRating({ ...base, scorePercent: 100 })).toBe(4);
    expect(deriveRating({ ...base, scorePercent: 85 })).toBe(3);
    expect(deriveRating({ ...base, scorePercent: 70 })).toBe(2);
  });

  test('점수가 없으면 응답 속도로 평가한다', () => {
    expect(deriveRating({ ...base, scorePercent: null, responseMs: 4_000 })).toBe(4);
    expect(deriveRating({ ...base, scorePercent: null, responseMs: 12_000 })).toBe(3);
  });
});
