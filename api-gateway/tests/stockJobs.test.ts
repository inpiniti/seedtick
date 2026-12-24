import { describe, expect, test } from 'bun:test';
import { createApp } from '../src/app.ts';
import type { ApiGatewayEnv } from '../src/config/env.ts';

const testEnv: ApiGatewayEnv = {
  port: 7860,
  nodeEnv: 'test',
  isProduction: false,
  apiGatewaySecret: 'test-secret',
  upstreamGatewayUrl: 'http://gateway.test',
  upstreamGatewaySecret: 'upstream-secret',
  supabaseUrl: 'http://supabase.test',
  supabaseKey: 'env-service-key',
  fredApiKey: 'fred-test-key',
  eiaApiKey: 'eia-test-key',
  congressApiKey: 'congress-test-key',
};

interface RecordedCall {
  url: string;
  init: RequestInit;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

type FakeMode = 'ok' | 'yahooFail';

const CONCEPTS: Record<string, unknown> = {
  Revenues: {
    cik: 320193,
    taxonomy: 'us-gaap',
    tag: 'Revenues',
    entityName: 'Apple Inc.',
    units: {
      USD: [
        { end: '2023-12-30', val: 119575000000, fy: 2024, fp: 'Q4', form: '10-K', filed: '2024-02-02' },
        { end: '2024-09-28', val: 391035000000, fy: 2024, fp: 'FY', form: '10-K', filed: '2024-11-01' },
        { end: '2023-09-30', val: 383285000000, fy: 2023, fp: 'FY', form: '10-K', filed: '2023-10-27' },
      ],
    },
  },
  RevenueFromContractWithCustomerExcludingAssessedTax: {
    units: {
      USD: [
        { end: '2025-09-27', val: 416161000000, fy: 2025, fp: 'FY', form: '10-K', filed: '2025-10-31' },
      ],
    },
  },
  NetIncomeLoss: {
    units: {
      USD: [
        { end: '2024-09-28', val: 93736000000, fy: 2024, fp: 'FY', form: '10-K', filed: '2024-11-01' },
        { end: '2023-09-30', val: 96995000000, fy: 2023, fp: 'FY', form: '10-K', filed: '2023-10-27' },
      ],
    },
  },
  Assets: {
    units: {
      USD: [{ end: '2024-09-28', val: 364980000000, fy: 2024, fp: 'FY', form: '10-K', filed: '2024-11-01' }],
    },
  },
  NetCashProvidedByUsedInOperatingActivities: {
    units: {
      USD: [
        { end: '2024-09-28', val: 118254000000, fy: 2024, fp: 'FY', form: '10-K', filed: '2024-11-01' },
      ],
    },
  },
};

function createFakeFetch(calls: RecordedCall[], mode: FakeMode): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const finalInit = init ?? {};
    calls.push({ url, init: finalInit });
    const parsed = new URL(url);

    if (parsed.hostname === 'query1.finance.yahoo.com') {
      if (mode === 'yahooFail') return jsonResponse({ chart: { error: { code: 'boom' } } }, 500);
      const range = parsed.searchParams.get('range');
      const day = (d: number) => Math.floor(Date.UTC(2024, 0, d) / 1000);
      if (range === '1d') {
        return jsonResponse({
          chart: {
            result: [
              {
                meta: {
                  currency: 'USD',
                  symbol: 'AAPL',
                  exchangeName: 'NMS',
                  fullExchangeName: 'NasdaqGS',
                  regularMarketPrice: 342.43,
                  regularMarketChangePercent: 0.401,
                  chartPreviousClose: 341.06,
                  regularMarketDayHigh: 343.108,
                  regularMarketDayLow: 340.38,
                  regularMarketVolume: 24339573,
                  longName: 'Apple Inc.',
                  fiftyTwoWeekHigh: 360.83,
                  fiftyTwoWeekLow: 243.42,
                  regularMarketTime: day(5) + 16 * 3600,
                },
                timestamp: [day(5)],
                indicators: {
                  quote: [{ open: [342.46], high: [343.11], low: [340.38], close: [342.43], volume: [24339573] }],
                },
              },
            ],
            error: null,
          },
        });
      }
      return jsonResponse({
        chart: {
          result: [
            {
              meta: { currency: 'USD', symbol: 'AAPL' },
              timestamp: [day(2), day(3), day(4)],
              indicators: {
                quote: [
                  {
                    open: [326.05, 331.72, 336.2],
                    high: [329.9, 338.8, 342.59],
                    low: [324.96, 326.33, 336.0],
                    close: [328.73, null, 342.01],
                    volume: [62630900, 146206200, 39083800],
                  },
                ],
                adjclose: [{ adjclose: [328.73, 337.76, 342.01] }],
              },
            },
          ],
          error: null,
        },
      });
    }

    if (parsed.hostname === 'api.nasdaq.com') {
      if (parsed.pathname.endsWith('/info')) {
        return jsonResponse({
          data: {
            symbol: 'AAPL',
            companyName: 'Apple Inc.',
            primaryData: {
              lastSalePrice: '$342.43',
              netChange: '+1.37',
              percentageChange: '+0.40%',
              previousClose: '$341.06',
              open: '$340.00',
              high: '$343.10',
              low: '$340.38',
              volume: '24,339,573',
            },
          },
        });
      }
      return jsonResponse({
        data: {
          tradesTable: {
            rows: [
              { date: '01/03/2024', close: '$102.00', volume: '2,000', open: '$100.00', high: '$103.00', low: '$99.00' },
              { date: '01/02/2024', close: '$100.00', volume: '1,000', open: '$99.00', high: '$101.00', low: '$98.00' },
            ],
          },
        },
      });
    }

    if (parsed.hostname === 'feeds.finance.yahoo.com') {
      const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
<item><title><![CDATA[Apple unveils new chip &amp; services]]></title><link>https://example.com/aapl-1</link><pubDate>Wed, 03 Jan 2024 12:00:00 GMT</pubDate><description>요약 1</description></item>
<item><title>Analysts raise AAPL target</title><link>https://example.com/aapl-2</link><pubDate>Tue, 02 Jan 2024 09:30:00 GMT</pubDate></item>
</channel></rss>`;
      return new Response(xml, { headers: { 'content-type': 'application/rss+xml' } });
    }

    if (parsed.hostname === 'www.sec.gov' && parsed.pathname.endsWith('company_tickers.json')) {
      return jsonResponse({
        '0': { cik_str: 320193, ticker: 'AAPL', title: 'Apple Inc.' },
        '1': { cik_str: 789019, ticker: 'MSFT', title: 'MICROSOFT CORP' },
      });
    }

    if (parsed.hostname === 'data.sec.gov' && parsed.pathname.includes('/submissions/')) {
      return jsonResponse({
        name: 'Apple Inc.',
        filings: {
          recent: {
            form: ['10-K', '8-K', '10-Q'],
            filingDate: ['2024-11-01', '2024-10-15', '2024-08-02'],
            accessionNumber: ['0000320193-24-000123', '0000320193-24-000124', '0000320193-24-000125'],
            primaryDocument: ['aapl-10k.htm', 'aapl-8k.htm', 'aapl-10q.htm'],
          },
        },
      });
    }

    if (parsed.hostname === 'data.sec.gov' && parsed.pathname.includes('/companyconcept/')) {
      const concept = decodeURIComponent(parsed.pathname.split('/').pop() ?? '').replace(/\.json$/, '');
      const body = CONCEPTS[concept];
      if (!body) return jsonResponse({}, 404);
      return jsonResponse(body);
    }

    if (parsed.hostname === 'api.stlouisfed.org') {
      return jsonResponse({
        units: 'Percent',
        frequency: 'Daily',
        observations: [
          { date: '2024-01-01', value: '4.10' },
          { date: '2024-01-02', value: '.' },
          { date: '2024-01-03', value: '4.12' },
        ],
      });
    }

    if (parsed.hostname === 'api.eia.gov') {
      return jsonResponse({
        response: {
          frequency: 'daily',
          unit: 'Dollars per Barrel',
          data: [
            { period: '2024-01-03', value: '78.5' },
            { period: '2024-01-02', value: '77.1' },
          ],
        },
      });
    }

    if (parsed.hostname === 'api.bls.gov') {
      return jsonResponse({
        status: 'REQUEST_SUCCEEDED',
        Results: {
          series: [
            {
              seriesID: 'LNS14000000',
              data: [
                { year: '2024', period: 'M12', periodName: 'December', value: '4.1' },
                { year: '2024', period: 'M11', periodName: 'November', value: '4.2' },
              ],
            },
          ],
        },
      });
    }

    if (parsed.hostname === 'publicreporting.cftc.gov') {
      if (parsed.searchParams.has('$select')) {
        return jsonResponse([{ report_date_as_yyyy_mm_dd: '2026-12-21T00:00:00.000' }]);
      }
      if (parsed.pathname.includes('6dca-aqww')) {
        return jsonResponse([
          {
            contract_market_name: 'GOLD - COMMODITY EXCHANGE INC.',
            commodity_name: 'GOLD',
            cftc_commodity_code: '088 ',
            report_date_as_yyyy_mm_dd: '2026-12-21T00:00:00.000',
            open_interest_all: '1000',
            noncomm_positions_long_all: '400',
            noncomm_positions_short_all: '100',
            comm_positions_long_all: '50',
            comm_positions_short_all: '200',
            tot_rept_positions_long_all: '450',
            tot_rept_positions_short: '300',
            nonrept_positions_long_all: '550',
            nonrept_positions_short_all: '700',
          },
        ]);
      }
      return jsonResponse([
        {
          contract_market_name: 'GOLD - COMMODITY EXCHANGE INC.',
          commodity_name: 'GOLD',
          cftc_commodity_code: '088 ',
          report_date_as_yyyy_mm_dd: '2026-12-21T00:00:00.000',
          open_interest_all: '1000',
          prod_merc_positions_long: '100',
          prod_merc_positions_short: '50',
          swap_positions_long_all: '200',
          swap__positions_short_all: '10',
          m_money_positions_long_all: '300',
          m_money_positions_short_all: '20',
          m_money_positions_spread: '5',
          other_rept_positions_long: '40',
          other_rept_positions_short: '30',
          tot_rept_positions_long_all: '640',
          tot_rept_positions_short: '90',
          nonrept_positions_long_all: '360',
          nonrept_positions_short_all: '910',
        },
      ]);
    }

    if (parsed.hostname === 'api.congress.gov') {
      return jsonResponse({
        bills: [
          {
            number: '1234',
            congress: 119,
            title: '예시 법안 제목',
            latestAction: { text: '소개됨', actionDate: '2026-12-20' },
            originChamber: 'House',
            introducedDate: '2026-12-19',
            updateDate: '2026-12-23T00:00:00Z',
            url: 'https://api.congress.gov/v3/bill/119/hr/1234',
          },
        ],
        pagination: { count: 1, total: 999 },
      });
    }

    return jsonResponse({ error: `unhandled ${url}` }, 404);
  }) as typeof fetch;
}

function makeApp(mode: FakeMode = 'ok', envOverrides: Partial<ApiGatewayEnv> = {}) {
  const calls: RecordedCall[] = [];
  const app = createApp({
    env: { ...testEnv, ...envOverrides },
    fetchImpl: createFakeFetch(calls, mode),
    webDistDir: 'C:\\nonexistent-api-gateway-dist',
  });
  return { app, calls };
}

async function execute(
  app: ReturnType<typeof createApp>,
  jobId: string,
  input: Record<string, unknown>
): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await app.handle(
    new Request(`http://localhost/jobs/${jobId}/execute`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer test-secret',
      },
      body: JSON.stringify({ input }),
    })
  );
  const body = (await response.json()) as Record<string, unknown>;
  return { status: response.status, body };
}

function outputOf(body: Record<string, unknown>): Record<string, unknown> {
  expect(body.ok).toBe(true);
  return body.output as Record<string, unknown>;
}

describe('stock.quote / stock.historical', () => {
  test('Yahoo 차트로 시세를 반환한다', async () => {
    const { app } = makeApp();
    const { status, body } = await execute(app, 'stock.quote', { symbol: 'aapl' });
    expect(status).toBe(200);
    const output = outputOf(body);
    expect(output.symbol).toBe('AAPL');
    expect(output.source).toBe('yahoo');
    expect(output.price).toBe(342.43);
    expect(output.previousClose).toBe(341.06);
    expect(output.changePercent).toBeCloseTo(0.401, 2);
    expect(output.name).toBe('Apple Inc.');
    expect(output.fiftyTwoWeekHigh).toBe(360.83);
    expect(output.volume).toBe(24339573);
  });

  test('Yahoo 실패 시 Nasdaq 시세로 폴백한다', async () => {
    const { app } = makeApp('yahooFail');
    const { status, body } = await execute(app, 'stock.quote', { symbol: 'AAPL' });
    expect(status).toBe(200);
    const output = outputOf(body);
    expect(output.source).toBe('nasdaq');
    expect(output.price).toBe(342.43);
    expect(output.change).toBe(1.37);
    expect(output.volume).toBe(24339573);
  });

  test('히스토리는 null 종가를 건너뛰고 날짜 오름차순으로 반환한다', async () => {
    const { app } = makeApp();
    const { status, body } = await execute(app, 'stock.historical', { symbol: 'AAPL', range: '1mo' });
    expect(status).toBe(200);
    const output = outputOf(body);
    const rows = output.rows as Array<Record<string, unknown>>;
    expect(rows.map((r) => r.date)).toEqual(['2024-01-02', '2024-01-04']);
    expect(rows[1]?.close).toBe(342.01);
    expect(rows[1]?.adjClose).toBe(342.01);
  });

  test('히스토리는 from 지정 시 처음부터 limit을 자르고, 없으면 마지막부터 자른다', async () => {
    const { app } = makeApp();
    const withFrom = await execute(app, 'stock.historical', {
      symbol: 'AAPL',
      from: '2024-01-01',
      limit: 1,
    });
    expect(withFrom.status).toBe(200);
    const withFromRows = outputOf(withFrom.body).rows as Array<Record<string, unknown>>;
    expect(withFromRows.map((r) => r.date)).toEqual(['2024-01-02']);

    const recent = await execute(app, 'stock.historical', { symbol: 'AAPL', range: '1mo', limit: 1 });
    expect(recent.status).toBe(200);
    const recentRows = outputOf(recent.body).rows as Array<Record<string, unknown>>;
    expect(recentRows.map((r) => r.date)).toEqual(['2024-01-04']);
  });

  test('히스토리는 Nasdaq로 폴백해 날짜를 ISO로 바꾼다', async () => {
    const { app } = makeApp('yahooFail');
    const { status, body } = await execute(app, 'stock.historical', { symbol: 'AAPL' });
    expect(status).toBe(200);
    const output = outputOf(body);
    expect(output.source).toBe('nasdaq');
    const rows = output.rows as Array<Record<string, unknown>>;
    expect(rows.map((r) => r.date)).toEqual(['2024-01-02', '2024-01-03']);
    expect(rows[1]?.volume).toBe(2000);
  });
});

describe('stock.financials / stock.filings / stock.news', () => {
  test('연례(10-K FY) 손익만 골라 최신순으로 반환한다', async () => {
    const { app } = makeApp();
    const { status, body } = await execute(app, 'stock.financials', {
      symbol: 'AAPL',
      statement: 'income',
      limit: 5,
    });
    expect(status).toBe(200);
    const output = outputOf(body);
    expect(output.cik).toBe(320193);
    const statements = output.statements as Record<string, Array<Record<string, unknown>>>;
    expect(Object.keys(statements)).toEqual(['income']);
    const rows = statements.income ?? [];
    // 최신 연도 매출은 폴백 개념에만 있어 병합 결과에 포함된다.
    expect(rows.map((r) => r.end)).toEqual(['2025-09-27', '2024-09-28', '2023-09-30']);
    const values = rows[1]?.values as Record<string, number>;
    expect(values.revenue).toBe(391035000000);
    expect(values.netIncome).toBe(93736000000);
    const latestValues = rows[0]?.values as Record<string, number>;
    expect(latestValues.revenue).toBe(416161000000);
  });

  test('전체 재무제표는 요청한 회계연도 수로 자른다', async () => {
    const { app } = makeApp();
    const { status, body } = await execute(app, 'stock.financials', {
      symbol: 'AAPL',
      statement: 'all',
      limit: 1,
    });
    expect(status).toBe(200);
    const output = outputOf(body);
    const statements = output.statements as Record<string, Array<Record<string, unknown>>>;
    expect(statements.balance?.[0]?.values).toMatchObject({ assets: 364980000000 });
    expect(statements.cashflow?.[0]?.values).toMatchObject({ operatingCashFlow: 118254000000 });
  });

  test('최근 공시를 원문 링크와 함께 반환하고 양식으로 거른다', async () => {
    const { app } = makeApp();
    const { status, body } = await execute(app, 'stock.filings', { symbol: 'AAPL', limit: 2 });
    expect(status).toBe(200);
    const output = outputOf(body);
    const filings = output.filings as Array<Record<string, unknown>>;
    expect(filings).toHaveLength(2);
    expect(filings[0]?.form).toBe('10-K');
    expect(filings[0]?.url).toBe(
      'https://www.sec.gov/Archives/edgar/data/320193/000032019324000123/aapl-10k.htm'
    );

    const filtered = await execute(app, 'stock.filings', { symbol: 'AAPL', form: '8-K' });
    const filteredOutput = outputOf(filtered.body);
    const filteredRows = filteredOutput.filings as Array<Record<string, unknown>>;
    expect(filteredRows).toHaveLength(1);
    expect(filteredRows[0]?.form).toBe('8-K');
  });

  test('뉴스 RSS를 제목/링크/발행 시각으로 정리한다', async () => {
    const { app } = makeApp();
    const { status, body } = await execute(app, 'stock.news', { symbol: 'AAPL' });
    expect(status).toBe(200);
    const output = outputOf(body);
    const items = output.items as Array<Record<string, unknown>>;
    expect(items).toHaveLength(2);
    expect(items[0]?.title).toBe('Apple unveils new chip & services');
    expect(items[0]?.publishedAt).toBe('2024-01-03T12:00:00.000Z');
  });
});

describe('macro 지표', () => {
  test('FRED 관측치를 숫자로 바꾸고 결측은 null로 둔다', async () => {
    const { app, calls } = makeApp();
    const { status, body } = await execute(app, 'macro.fredSeries', {
      seriesId: 'DGS10',
      limit: 3,
    });
    expect(status).toBe(200);
    const output = outputOf(body);
    expect(output.seriesId).toBe('DGS10');
    expect(output.observations).toEqual([
      { date: '2024-01-01', value: 4.1 },
      { date: '2024-01-02', value: null },
      { date: '2024-01-03', value: 4.12 },
    ]);
    const fredCall = calls.find((c) => c.url.includes('api.stlouisfed.org'));
    expect(fredCall?.url).toContain('api_key=fred-test-key');
    expect(fredCall?.url).toContain('series_id=DGS10');
  });

  test('FRED 키가 없으면 503으로 실패한다', async () => {
    const { app } = makeApp('ok', { fredApiKey: undefined });
    const { status, body } = await execute(app, 'macro.fredSeries', { seriesId: 'DGS10' });
    expect(status).toBe(503);
    expect((body.error as Record<string, unknown>).code).toBe('CONFIG_MISSING');
  });

  test('EIA 데이터를 기간 오름차순으로 반환한다', async () => {
    const { app, calls } = makeApp();
    const { status, body } = await execute(app, 'macro.eiaSeries', {
      seriesId: 'PET.RWTC.D',
      limit: 2,
    });
    expect(status).toBe(200);
    const output = outputOf(body);
    expect(output.rows).toEqual([
      { period: '2024-01-02', value: 77.1 },
      { period: '2024-01-03', value: 78.5 },
    ]);
    const eiaCall = calls.find((c) => c.url.includes('api.eia.gov'));
    expect(eiaCall?.url).toContain('api_key=eia-test-key');
  });

  test('BLS 데이터를 연도/기간 오름차순으로 반환한다', async () => {
    const { app, calls } = makeApp();
    const { status, body } = await execute(app, 'macro.blsSeries', {
      seriesIds: ['LNS14000000'],
      startYear: 2023,
      endYear: 2024,
    });
    expect(status).toBe(200);
    const output = outputOf(body);
    const series = output.series as Array<Record<string, unknown>>;
    const data = series[0]?.data as Array<Record<string, unknown>>;
    expect(data.map((d) => d.period)).toEqual(['M11', 'M12']);
    expect(data[0]?.value).toBe(4.2);
    const blsCall = calls.find((c) => c.url.includes('api.bls.gov'));
    const sentBody = JSON.parse(String(blsCall?.init.body ?? '{}')) as Record<string, unknown>;
    expect(sentBody.seriesid).toEqual(['LNS14000000']);
    expect(sentBody.registrationkey).toBeUndefined();
  });

  test('BLS seriesIds와 seriesId를 함께 넣으면 합쳐서 조회하고 중복은 제거한다', async () => {
    const { app, calls } = makeApp();
    const merged = await execute(app, 'macro.blsSeries', {
      seriesIds: ['LNS11300000'],
      seriesId: 'LNS14000000',
    });
    expect(merged.status).toBe(200);
    const mergedCall = calls.find((c) => c.url.includes('api.bls.gov'));
    const mergedBody = JSON.parse(String(mergedCall?.init.body ?? '{}')) as Record<string, unknown>;
    expect(mergedBody.seriesid).toEqual(['LNS11300000', 'LNS14000000']);

    const deduped = await execute(app, 'macro.blsSeries', {
      seriesIds: ['lns11300000'],
      seriesId: 'LNS11300000',
    });
    expect(deduped.status).toBe(200);
    const blsCalls = calls.filter((c) => c.url.includes('api.bls.gov'));
    const dedupedBody = JSON.parse(String(blsCalls[1]?.init.body ?? '{}')) as Record<string, unknown>;
    expect(dedupedBody.seriesid).toEqual(['LNS11300000']);
  });
});

describe('macro.cftcCot / macro.congressBills', () => {
  test('CFTC 최신 보고일자 행을 정규화하고 상품으로 거른다', async () => {
    const { app, calls } = makeApp();
    const { status, body } = await execute(app, 'macro.cftcCot', {
      reportType: 'disaggregated',
      commodity: 'GOLD',
      limit: 10,
    });
    expect(status).toBe(200);
    const output = outputOf(body);
    expect(output.reportDate).toBe('2026-12-21');
    const rows = output.rows as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(1);
    expect(rows[0]?.commodity).toBe('GOLD');
    expect(rows[0]?.openInterest).toBe(1000);
    expect(rows[0]?.managedMoneyLong).toBe(300);
    expect(rows[0]?.producerShort).toBe(50);
    const cftcCalls = calls.filter((c) => c.url.includes('publicreporting.cftc.gov'));
    expect(cftcCalls).toHaveLength(2);
    expect(decodeURIComponent(cftcCalls[1]?.url ?? '')).toContain('GOLD');
    const headers = (cftcCalls[1]?.init.headers ?? {}) as Record<string, string>;
    expect(headers.Authorization).toBeUndefined();
  });

  test('CFTC ID+Secret가 있으면 Basic 인증을 붙인다', async () => {
    const { app, calls } = makeApp('ok', {
      cftcApiKeyId: 'key-id',
      cftcApiKeySecret: 'key-secret',
    });
    const { status } = await execute(app, 'macro.cftcCot', {});
    expect(status).toBe(200);
    const cftcCall = calls.find((c) => c.url.includes('publicreporting.cftc.gov'));
    const headers = (cftcCall?.init.headers ?? {}) as Record<string, string>;
    expect(headers.Authorization).toBe(`Basic ${btoa('key-id:key-secret')}`);
  });

  test('CFTC financial 보고서는 비상업 포지션을 돌려준다', async () => {
    const { app } = makeApp();
    const { status, body } = await execute(app, 'macro.cftcCot', { reportType: 'financial' });
    expect(status).toBe(200);
    const output = outputOf(body);
    const rows = output.rows as Array<Record<string, unknown>>;
    expect(rows[0]?.nonCommercialLong).toBe(400);
    expect(rows[0]?.commercialShort).toBe(200);
  });

  test('Congress 최신 법안을 제목·최근 조치로 정리한다', async () => {
    const { app, calls } = makeApp();
    const { status, body } = await execute(app, 'macro.congressBills', { limit: 5 });
    expect(status).toBe(200);
    const output = outputOf(body);
    expect(output.total).toBe(999);
    const bills = output.bills as Array<Record<string, unknown>>;
    expect(bills[0]?.title).toBe('예시 법안 제목');
    expect(bills[0]?.latestAction).toBe('소개됨');
    expect(bills[0]?.latestActionDate).toBe('2026-12-20');
    const congressCall = calls.find((c) => c.url.includes('api.congress.gov'));
    expect(congressCall?.url).toContain('api_key=congress-test-key');
  });

  test('Congress 날짜만 받은 from/toDateTime을 UTC 시각 형식으로 정규화한다', async () => {
    const { app, calls } = makeApp();
    const { status } = await execute(app, 'macro.congressBills', {
      fromDateTime: '2024-01-01',
      toDateTime: '2024-12-31',
    });
    expect(status).toBe(200);
    const congressCall = calls.find((c) => c.url.includes('api.congress.gov'));
    const url = decodeURIComponent(congressCall?.url ?? '');
    expect(url).toContain('fromDateTime=2024-01-01T00:00:00Z');
    expect(url).toContain('toDateTime=2024-12-31T23:59:59Z');
  });

  test('Congress 오프셋 시각은 UTC Z 표기로 바꾸고, 잘못된 날짜는 400으로 막는다', async () => {
    const { app, calls } = makeApp();
    const kst = await execute(app, 'macro.congressBills', {
      fromDateTime: '2024-01-01T09:00:00+09:00',
    });
    expect(kst.status).toBe(200);
    const congressCall = calls.find((c) => c.url.includes('api.congress.gov'));
    expect(decodeURIComponent(congressCall?.url ?? '')).toContain('fromDateTime=2024-01-01T00:00:00Z');

    const bad = await execute(app, 'macro.congressBills', { toDateTime: '2024-13-40' });
    expect(bad.status).toBe(400);
    expect((bad.body.error as Record<string, unknown>).code).toBe('VALIDATION_ERROR');
    expect(calls.filter((c) => c.url.includes('api.congress.gov'))).toHaveLength(1);
  });

  test('Congress 키가 없으면 503으로 실패한다', async () => {
    const { app } = makeApp('ok', { congressApiKey: undefined });
    const { status, body } = await execute(app, 'macro.congressBills', {});
    expect(status).toBe(503);
    expect((body.error as Record<string, unknown>).code).toBe('CONFIG_MISSING');
  });
});
