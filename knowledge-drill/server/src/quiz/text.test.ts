import { describe, expect, test } from 'bun:test';
import {
  answersMatch,
  keywords,
  levenshtein,
  normalizeAnswer,
  stripMarkdown,
  truncate,
} from './text.ts';

describe('normalizeAnswer', () => {
  test('대소문자·공백·문장부호를 제거한다', () => {
    expect(normalizeAnswer('Event Loop!')).toBe('eventloop');
    expect(normalizeAnswer('  이벤트 루프?  ')).toBe('이벤트루프');
  });
});

describe('answersMatch', () => {
  test('정확히 일치하면 통과한다', () => {
    expect(answersMatch('Event Loop', 'event loop')).toBe(true);
  });

  test('별칭(alias)도 정답으로 인정한다', () => {
    expect(answersMatch('이벤트 루프', 'event loop', ['이벤트 루프'])).toBe(true);
  });

  test('사소한 오타는 허용한다', () => {
    expect(answersMatch('event lop', 'event loop')).toBe(true);
  });

  test('무관한 답은 거부한다', () => {
    expect(answersMatch('garbage collector', 'event loop')).toBe(false);
    expect(answersMatch('', 'event loop')).toBe(false);
  });

  test('정답이 답안에 포함되면 통과한다', () => {
    expect(answersMatch('자바스크립트 event loop 이다', 'event loop')).toBe(true);
  });
});

describe('levenshtein', () => {
  test('편집 거리를 계산한다', () => {
    expect(levenshtein('kitten', 'sitting')).toBe(3);
    expect(levenshtein('same', 'same')).toBe(0);
    expect(levenshtein('', 'abc')).toBe(3);
  });
});

describe('keywords', () => {
  test('불용어와 중복을 제거한다', () => {
    const result = keywords('The event loop is the core of the event loop and async', 10);
    expect(result).toContain('event');
    expect(result).toContain('loop');
    expect(result).not.toContain('the');
    expect(new Set(result).size).toBe(result.length);
  });

  test('한국어 불용어도 제거한다', () => {
    const result = keywords('이벤트 루프는 사용 하는 경우 비동기 처리의 핵심이다');
    expect(result).not.toContain('사용');
    expect(result).not.toContain('하는');
  });
});

describe('stripMarkdown / truncate', () => {
  test('마크다운 장식을 제거한다', () => {
    const text = stripMarkdown('## 제목\n\n**굵게** [링크](https://x.y) `코드`');
    expect(text).toContain('제목');
    expect(text).toContain('굵게');
    expect(text).toContain('링크');
    expect(text).not.toContain('**');
    expect(text).not.toContain('https://x.y');
  });

  test('긴 문자열을 자르고 말줄임표를 붙인다', () => {
    expect(truncate('abcdefghij', 5)).toBe('abcd…');
    expect(truncate('abc', 5)).toBe('abc');
  });
});
