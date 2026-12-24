import { describe, expect, test } from 'bun:test';
import { buildJobInput } from '../testFormInput';
import type { JobCatalogEntry } from '../types';

const entry = {
  inputSchema: {
    type: 'object',
    properties: {
      symbol: { type: 'string', description: '티커' },
      limit: { type: 'integer', description: '개수' },
      ratio: { type: 'number' },
      stream: { type: 'boolean' },
      statement: { type: 'string', enum: ['income', 'balance', 'cashflow', 'all'] },
      seriesIds: { type: 'array', items: { type: 'string' } },
      extra: { type: 'object' },
    },
    required: ['symbol'],
  },
} satisfies Pick<JobCatalogEntry, 'inputSchema'>;

describe('buildJobInput', () => {
  test('문자열/숫자/불리언을 타입에 맞게 바꾸고 빈 선택값은 생략한다', () => {
    expect(
      buildJobInput(entry, {
        symbol: 'AAPL',
        limit: '5',
        ratio: '0.5',
        stream: 'true',
        statement: 'income',
        seriesIds: '',
        extra: '',
      })
    ).toEqual({ symbol: 'AAPL', limit: 5, ratio: 0.5, stream: true, statement: 'income' });
  });

  test('불리언 끄기는 false로 보내고 미지정은 생략한다', () => {
    expect(buildJobInput(entry, { symbol: 'AAPL', stream: 'false' })).toEqual({
      symbol: 'AAPL',
      stream: false,
    });
    expect(buildJobInput(entry, { symbol: 'AAPL', stream: '' })).toEqual({ symbol: 'AAPL' });
  });

  test('배열/객체는 JSON으로 파싱한다', () => {
    expect(
      buildJobInput(entry, {
        symbol: 'AAPL',
        seriesIds: '["LNS14000000"]',
        extra: '{"a":1}',
      })
    ).toEqual({ symbol: 'AAPL', seriesIds: ['LNS14000000'], extra: { a: 1 } });
  });

  test('필수 누락과 잘못된 JSON/숫자는 알려준다', () => {
    expect(() => buildJobInput(entry, {})).toThrow('필수 필드를 입력해 주세요: symbol');
    expect(() => buildJobInput(entry, { symbol: 'AAPL', limit: '1.5' })).toThrow('limit은(는) 정수여야 해요');
    expect(() => buildJobInput(entry, { symbol: 'AAPL', seriesIds: 'AAPL' })).toThrow(
      'seriesIds은(는) JSON 배열로 입력해 주세요'
    );
    expect(() => buildJobInput(entry, { symbol: 'AAPL', extra: '[1]' })).toThrow(
      'extra은(는) JSON 객체로 입력해 주세요'
    );
  });
});
