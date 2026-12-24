import { describe, expect, test } from 'bun:test';
import {
  buildExampleValues,
  buildJobInput,
  fieldOptionsFor,
  formatDateInputValue,
  isDateFieldName,
  parseDateInputValue,
  pickedDateFieldValue,
} from '../testFormInput';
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

describe('buildExampleValues', () => {
  test('티커/시리즈/상품 같은 핵심 필드에 바로 쓸 예시를 채운다', () => {
    expect(
      buildExampleValues({
        id: 'stock.quote',
        inputSchema: { properties: { symbol: { type: 'string' } }, required: ['symbol'] },
      })
    ).toEqual({ symbol: 'AAPL' });
    expect(
      buildExampleValues({
        id: 'macro.fredSeries',
        inputSchema: { properties: { seriesId: { type: 'string' } } },
      })
    ).toEqual({ seriesId: 'DGS10' });
    expect(
      buildExampleValues({
        id: 'macro.eiaSeries',
        inputSchema: { properties: { seriesId: { type: 'string' } } },
      })
    ).toEqual({ seriesId: 'PET.RWTC.D' });
  });

  test('enum은 첫 값을 고르고 range는 1y를 우선하며 boolean은 비워 둔다', () => {
    const values = buildExampleValues({
      id: 'stock.historical',
      inputSchema: {
        properties: {
          range: { type: 'string', enum: ['1d', '5d', '1y', '5y'] },
          stream: { type: 'boolean' },
        },
      },
    });
    expect(values.range).toBe('1y');
    expect(values.stream).toBeUndefined();
  });

  test('정수 예시는 스키마 최대값을 넘지 않는다', () => {
    const values = buildExampleValues({
      id: 'llm.imageGenerations',
      inputSchema: { properties: { n: { type: 'integer', minimum: 1, maximum: 6 } } },
    });
    expect(values.n).toBe('1');
    const limited = buildExampleValues({
      id: 'stock.news',
      inputSchema: { properties: { limit: { type: 'integer', maximum: 6 } } },
    });
    expect(limited.limit).toBe('6');
  });

  test('DateTime 필드는 날짜만이 아니라 UTC 시각까지 채우고, 날짜 필드는 날짜만 채운다', () => {
    const congress = buildExampleValues({
      id: 'macro.congressBills',
      inputSchema: {
        properties: {
          fromDateTime: { type: 'string' },
          toDateTime: { type: 'string' },
        },
      },
    });
    expect(congress.fromDateTime).toBe('2024-01-01T00:00:00Z');
    expect(congress.toDateTime).toBe('2024-12-31T23:59:59Z');

    const plainDates = buildExampleValues({
      id: 'macro.fredSeries',
      inputSchema: {
        properties: {
          startDate: { type: 'string' },
          endDate: { type: 'string' },
        },
      },
    });
    expect(plainDates.startDate).toBe('2024-01-01');
    expect(plainDates.endDate).toBe('2024-12-31');
  });

  test('frames 예시는 JSON 배열 한 프레임으로 파싱된다', () => {
    const values = buildExampleValues({
      id: 'video.analyzeHighlights',
      inputSchema: { properties: { frames: { type: 'array' } } },
    });
    const parsed = JSON.parse(values.frames ?? '[]') as Array<Record<string, unknown>>;
    expect(parsed).toHaveLength(1);
    expect(parsed[0]?.timestamp).toBe(0);
    expect(String(parsed[0]?.dataUrl)).toContain('data:image/png;base64,');
  });
});

describe('fieldOptionsFor', () => {
  test('잡/필드별로 고를 수 있는 선택지를 돌려준다', () => {
    expect(fieldOptionsFor('macro.fredSeries', 'seriesId', { type: 'string' })?.[0]?.value).toBe('DGS10');
    expect(fieldOptionsFor('macro.eiaSeries', 'seriesId', { type: 'string' })?.[0]?.value).toBe(
      'PET.RWTC.D'
    );
    expect(fieldOptionsFor('macro.blsSeries', 'seriesIds', { type: 'array' })?.[0]?.label).toContain(
      '실업률'
    );
    expect(fieldOptionsFor('stock.quote', 'symbol', { type: 'string' })?.some((o) => o.value === 'AAPL')).toBe(true);
    expect(fieldOptionsFor('stock.filings', 'form', { type: 'string' })?.[0]?.value).toBe('10-K');
  });

  test('선택지 목록은 한두 개가 아니라 여러 개를 담는다', () => {
    const fred = fieldOptionsFor('macro.fredSeries', 'seriesId', { type: 'string' }) ?? [];
    expect(fred.length).toBeGreaterThan(15);
    expect(fred.some((o) => o.value === 'DGS10')).toBe(true);

    const eia = fieldOptionsFor('macro.eiaSeries', 'seriesId', { type: 'string' }) ?? [];
    expect(eia.length).toBeGreaterThan(5);
    expect(eia.some((o) => o.value === 'NG.NGIMUSA2.W')).toBe(true);

    const forms = fieldOptionsFor('stock.filings', 'form', { type: 'string' }) ?? [];
    expect(forms.length).toBeGreaterThan(10);
    expect(forms.some((o) => o.value === '20-F')).toBe(true);

    const bls = fieldOptionsFor('macro.blsSeries', 'seriesIds', { type: 'array' }) ?? [];
    expect(bls.length).toBeGreaterThan(5);

    const commodities = fieldOptionsFor('macro.cftcCot', 'commodity', { type: 'string' }) ?? [];
    expect(commodities.length).toBeGreaterThan(15);
    expect(commodities.some((o) => o.value === 'GOLD')).toBe(true);
    expect(commodities.some((o) => o.value === 'CRUDE OIL')).toBe(true);
  });

  test('enum 필드와 무관한 필드는 선택지를 만들지 않는다', () => {
    expect(
      fieldOptionsFor('stock.historical', 'range', { type: 'string', enum: ['1d', '1y'] })
    ).toBeUndefined();
    expect(fieldOptionsFor('stock.quote', 'limit', { type: 'integer' })).toBeUndefined();
  });
});

describe('buildExampleValues (OpenBB 잡)', () => {
  test('Deribit/SDMX/SEC 필드에 바로 쓸 예시를 채운다', () => {
    const deribit = buildExampleValues({
      id: 'deribit.marketData',
      inputSchema: {
        properties: {
          method: { type: 'string', enum: ['ticker', 'order_book', 'trades', 'book_summary'] },
          instrumentName: { type: 'string' },
          currency: { type: 'string' },
        },
      },
    });
    expect(deribit.method).toBe('ticker');
    expect(deribit.instrumentName).toBe('BTC-PERPETUAL');
    expect(deribit.currency).toBe('BTC');

    const sdmx = buildExampleValues({
      id: 'macro.sdmxData',
      inputSchema: {
        properties: {
          source: { type: 'string', enum: ['ecb'] },
          flowRef: { type: 'string' },
          key: { type: 'string' },
        },
      },
    });
    expect(sdmx.source).toBe('ecb');
    expect(sdmx.flowRef).toBe('EXR');
    expect(sdmx.key).toBe('D.USD.EUR.SP00.A');

    const sec = buildExampleValues({
      id: 'sec.fullTextSearch',
      inputSchema: { properties: { query: { type: 'string' } } },
    });
    expect(sec.query).toBe('revenue');

    const usda = buildExampleValues({
      id: 'usda.quickStats',
      inputSchema: {
        properties: {
          commodityDesc: { type: 'string' },
          statisticCatDesc: { type: 'string' },
          stateName: { type: 'string' },
          sectorDesc: { type: 'string' },
          aggLevelDesc: { type: 'string' },
        },
      },
    });
    expect(usda.commodityDesc).toBe('CORN');
    expect(usda.statisticCatDesc).toBe('YIELD');
    expect(usda.stateName).toBe('IOWA');
    expect(usda.sectorDesc).toBe('CROPS');
    expect(usda.aggLevelDesc).toBe('STATE');

    const fdc = buildExampleValues({
      id: 'fdc.foods',
      inputSchema: {
        properties: {
          operation: { type: 'string', enum: ['search', 'list', 'get', 'multiple'] },
          query: { type: 'string' },
          fdcId: { type: 'integer' },
          fdcIds: { type: 'array' },
        },
      },
    });
    expect(fdc.operation).toBe('search');
    expect(fdc.query).toBe('apple');
    expect(fdc.fdcId).toBe('454004');
    expect(fdc.fdcIds).toBe('[454004, 2715733]');
  });
});

describe('날짜 필드 헬퍼', () => {
  test('날짜 이름/설명인 필드만 날짜 필드로 본다', () => {
    expect(isDateFieldName('from', '시작일 YYYY-MM-DD')).toBe(true);
    expect(isDateFieldName('to', '종료일 YYYY-MM-DD')).toBe(true);
    expect(isDateFieldName('startDate')).toBe(true);
    expect(isDateFieldName('fromDateTime')).toBe(true);
    expect(isDateFieldName('symbol')).toBe(false);
    expect(isDateFieldName('limit', '개수')).toBe(false);
  });

  test('YYYY-MM-DD와 DateTime 값에서 날짜를 파싱하고 잘못된 날짜는 버린다', () => {
    expect(formatDateInputValue(parseDateInputValue('2024-01-01') ?? new Date(0))).toBe('2024-01-01');
    expect(formatDateInputValue(parseDateInputValue('2024-12-31T23:59:59Z') ?? new Date(0))).toBe('2024-12-31');
    expect(parseDateInputValue('2024-02-31')).toBeUndefined();
    expect(parseDateInputValue('')).toBeUndefined();
    expect(parseDateInputValue('DGS10')).toBeUndefined();
  });

  test('캘린더에서 고른 날짜를 필드 값으로 만든다', () => {
    const picked = new Date(2026, 11, 24);
    expect(pickedDateFieldValue(picked, false, false)).toBe('2026-12-24');
    expect(pickedDateFieldValue(picked, true, false)).toBe('2026-12-24T00:00:00Z');
    expect(pickedDateFieldValue(picked, true, true)).toBe('2026-12-24T23:59:59Z');
  });
});
