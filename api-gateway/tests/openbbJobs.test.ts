import { describe, expect, test } from 'bun:test';
import { strToU8, zipSync } from 'fflate';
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
  usdaApiKey: 'usda-test-key',
  fdcApiKey: 'fdc-test-key',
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

const FF_CSV = [
  'This file was created by the Center for Research in Securities Prices (CRSP), University of Chicago.',
  '',
  'Mkt-RF,SMB,HML,RMW,CMA,RF',
  '20260102,0.10,0.02,-0.03,0.04,0.01,0.03',
  '20260105,-0.20,0.01,0.00,-0.02,0.01,0.03',
  '',
  'Copyright 2026 Kenneth R. French',
].join('\n');

interface FakeFetchOptions {
  secFailures?: number;
  usdaStatus?: number;
  fdcStatus?: number;
}

function createFakeFetch(calls: RecordedCall[], options: FakeFetchOptions = {}): typeof fetch {
  let secAttempts = 0;
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    calls.push({ url, init: init ?? {} });

    if (url.includes('cdn.cboe.com') && url.includes('/charts/historical/')) {
      return jsonResponse({
        timestamp: '2026-01-06 00:00:00',
        data: [
          { date: '2026-01-02', open: '10', high: '11', low: '9', close: '10.5', volume: '1000' },
          { date: '2026-01-05', open: '10.5', high: '12', low: '10', close: '11.5', volume: '2000' },
          { date: '2026-01-06', open: '11.5', high: '13', low: '11', close: '12.5', volume: '3000' },
        ],
      });
    }
    if (url.includes('cdn.cboe.com') && url.includes('/options/')) {
      return jsonResponse({
        timestamp: '2026-01-06 00:00:00',
        data: {
          options: [
            {
              option: 'AAPL260115C00200000',
              bid: 1.2,
              ask: 1.4,
              bid_size: 10,
              ask_size: 12,
              iv: 0.25,
              open_interest: 100,
              volume: 5,
              delta: 0.5,
              gamma: 0.01,
              vega: 0.02,
              theta: -0.01,
              rho: 0.03,
              theo: 1.3,
              last_trade_price: 1.3,
              last_trade_time: '2026-01-02T10:00:00',
            },
          ],
        },
      });
    }
    if (url.includes('deribit.com')) {
      if (url.includes('get_instruments')) {
        return jsonResponse({
          result: [
            {
              instrument_name: 'BTC-PERPETUAL',
              kind: 'future',
              settlement_period: 'perpetual',
              tick_size: 0.5,
              contract_size: 10,
              is_active: true,
            },
          ],
        });
      }
      if (url.includes('/ticker')) {
        return jsonResponse({
          result: {
            instrument_name: 'BTC-PERPETUAL',
            last_price: 100,
            mark_price: 101,
            best_bid_price: 99.5,
            best_ask_price: 100.5,
            best_bid_amount: 10,
            best_ask_amount: 11,
            open_interest: 1000,
            volume: 5,
            high: 110,
            low: 90,
            index_price: 100.5,
            underlying_price: 'BTC',
            timestamp: 1700000000000,
          },
        });
      }
      if (url.includes('get_last_trades_by_instrument')) {
        return jsonResponse({
          result: {
            trades: [
              { timestamp: 1700000000000, price: 100, amount: 2, direction: 'buy', tick_direction: 'plus_tick' },
            ],
            has_more: true,
          },
        });
      }
      if (url.includes('get_volatility_index_data')) {
        return jsonResponse({ result: { data: [[1700000000000, 60, 61, 59, 60.5]] } });
      }
      return jsonResponse({ result: [] });
    }
    if (url.includes('data-api.ecb.europa.eu')) {
      return jsonResponse({
        dataSets: [
          {
            series: {
              '0:0': { observations: { '0': [1.08], '1': [1.09] } },
            },
          },
        ],
        structure: {
          dimensions: {
            series: [
              { id: 'FREQ', values: [{ id: 'D' }] },
              { id: 'CURRENCY', values: [{ id: 'USD' }] },
            ],
            observation: [{ id: 'TIME_PERIOD', values: [{ id: '2026-12-20' }, { id: '2026-12-21' }] }],
          },
        },
      });
    }
    if (url.includes('mba.tuck.dartmouth.edu')) {
      const zipped = zipSync({ 'F-F_Research_Data_Factors_daily_CSV.txt': strToU8(FF_CSV) });
      return new Response(new Blob([zipped]), {
        status: 200,
        headers: { 'content-type': 'application/zip' },
      });
    }
    if (url.includes('api.stlouisfed.org')) {
      return jsonResponse({
        count: 1,
        seriess: [
          {
            id: 'UNRATE',
            title: 'Unemployment Rate',
            units: 'Percent',
            frequency: 'Monthly',
            observation_start: '1948-01-01',
            last_updated: '2026-01-01 10:00:00',
            popularity: 100,
          },
        ],
      });
    }
    if (url.includes('api.eia.gov')) {
      return jsonResponse({ routes: [{ id: 0, name: 'root' }] });
    }
    if (url.includes('publicreporting.cftc.gov')) {
      return jsonResponse([
        {
          report_date_as_yyyy_mm_dd: '2026-12-21T00:00:00.000',
          contract_market_name: 'GOLD',
          commodity_name: 'GOLD',
          cftc_commodity_code: '088 ',
          open_interest_all: '1000',
          noncomm_positions_long_all: '10',
          noncomm_positions_short_all: '3',
          comm_positions_long_all: '4',
          comm_positions_short_all: '5',
          tot_rept_positions_long_all: '14',
          tot_rept_positions_short_all: '8',
          nonrept_positions_long_all: '1',
          nonrept_positions_short_all: '2',
        },
      ]);
    }
    if (url.includes('efts.sec.gov')) {
      secAttempts++;
      if (secAttempts <= (options.secFailures ?? 0)) {
        return jsonResponse({ message: 'Internal server error' }, 500);
      }
      return jsonResponse({
        hits: {
          total: { value: 1 },
          hits: [
            {
              _source: {
                form: '10-K',
                file_date: '2026-02-01',
                adsh: '0000320193-26-000001',
                display_names: ['Apple Inc. (CIK 0000320193)'],
                period_ending: '2025-12-31',
                ciks: ['0000320193'],
              },
            },
          ],
        },
      });
    }
    if (url.includes('api.congress.gov') && url.includes('/member')) {
      return jsonResponse({
        members: [
          {
            bioguideId: 'A000001',
            name: 'Test, Another',
            partyName: 'D',
            state: 'California',
            district: 1,
            url: 'https://api.congress.gov/v3/member/A000001?format=json',
            depiction: { imageUrl: 'https://example.com/a.jpg' },
          },
        ],
        pagination: { total: 1 },
      });
    }
    if (url.includes('api.congress.gov') && url.includes('/committee')) {
      return jsonResponse({
        committees: [
          {
            systemCode: 'hsba00',
            name: 'Financial Services',
            chamber: 'House',
            committeeTypeCode: 'House',
            url: 'https://api.congress.gov/v3/committee/house/hsba00?format=json',
          },
        ],
        pagination: { total: 1 },
      });
    }
    if (url.includes('api.fiscaldata.treasury.gov')) {
      return jsonResponse({ data: [{ record_date: '2026-11-30', tot_pub_debt_out_amt: '100' }] });
    }
    if (url.includes('quickstats.nass.usda.gov')) {
      if (options.usdaStatus) {
        return jsonResponse({ error: ['unauthorized'] }, options.usdaStatus);
      }
      return jsonResponse({
        data: [
          {
            year: '2024',
            commodity_desc: 'CORN',
            statisticcat_desc: 'YIELD',
            unit_desc: 'BU / ACRE',
            state_name: 'IOWA',
            agg_level_desc: 'STATE',
            sector_desc: 'CROPS',
            group_desc: 'FIELD CROPS',
            value: '200',
          },
        ],
      });
    }
    if (url.includes('api.nal.usda.gov/fdc')) {
      if (options.fdcStatus) {
        return jsonResponse(
          { error: { code: 'API_KEY_INVALID', message: 'An invalid api_key was supplied.' } },
          options.fdcStatus
        );
      }
      if (url.includes('/foods/search')) {
        return jsonResponse({
          totalHits: 2,
          currentPage: 1,
          totalPages: 1,
          foods: [
            { fdcId: 454004, description: 'APPLE', dataType: 'Branded' },
            { fdcId: 2715733, description: 'Honey study' },
          ],
        });
      }
      if (url.includes('/foods/list')) {
        return jsonResponse([{ fdcId: 454004, description: 'APPLE', foodNutrients: [] }]);
      }
      if (/\/food\/\d+/.test(url)) {
        return jsonResponse({
          fdcId: 454004,
          description: 'APPLE',
          foodNutrients: [{ nutrientId: 1008, amount: 52 }],
        });
      }
      if (url.includes('/foods')) {
        return jsonResponse([
          { fdcId: 454004, description: 'APPLE' },
          { fdcId: 2715733, description: 'Honey study' },
        ]);
      }
    }
    return jsonResponse({ error: `unhandled ${url}` }, 404);
  }) as typeof fetch;
}

function makeApp(envOverrides: Partial<ApiGatewayEnv> = {}, fetchOptions: FakeFetchOptions = {}) {
  const calls: RecordedCall[] = [];
  const app = createApp({
    env: { ...testEnv, ...envOverrides },
    fetchImpl: createFakeFetch(calls, fetchOptions),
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

describe('cboe.historical / cboe.optionsChains', () => {
  test('히스토리를 날짜 필터와 limit으로 다듬는다', async () => {
    const { app } = makeApp();
    const { status, body } = await execute(app, 'cboe.historical', {
      symbol: '_SPX',
      from: '2026-01-05',
      limit: 1,
    });
    expect(status).toBe(200);
    const output = outputOf(body);
    const bars = output.bars as Array<Record<string, unknown>>;
    expect(bars).toHaveLength(1);
    expect(bars[0]?.date).toBe('2026-01-06');
    expect(bars[0]?.close).toBe(12.5);
  });

  test('옵션체인을 정규화한다', async () => {
    const { app } = makeApp();
    const { status, body } = await execute(app, 'cboe.optionsChains', { symbol: 'AAPL' });
    expect(status).toBe(200);
    const options = outputOf(body).options as Array<Record<string, unknown>>;
    expect(options[0]?.option).toBe('AAPL260115C00200000');
    expect(options[0]?.iv).toBe(0.25);
    expect(options[0]?.openInterest).toBe(100);
  });
});

describe('deribit.*', () => {
  test('instruments를 정규화한다', async () => {
    const { app } = makeApp();
    const { status, body } = await execute(app, 'deribit.instruments', { currency: 'BTC', kind: 'future' });
    expect(status).toBe(200);
    const instruments = outputOf(body).instruments as Array<Record<string, unknown>>;
    expect(instruments[0]?.instrumentName).toBe('BTC-PERPETUAL');
    expect(instruments[0]?.tickSize).toBe(0.5);
  });

  test('ticker와 trades를 메소드별로 반환한다', async () => {
    const { app } = makeApp();
    const ticker = await execute(app, 'deribit.marketData', {
      method: 'ticker',
      instrumentName: 'BTC-PERPETUAL',
    });
    expect(ticker.status).toBe(200);
    const tickerResult = (outputOf(ticker.body).result ?? {}) as Record<string, unknown>;
    expect(tickerResult.lastPrice).toBe(100);
    expect(tickerResult.bidPrice).toBe(99.5);

    const trades = await execute(app, 'deribit.marketData', {
      method: 'trades',
      instrumentName: 'BTC-PERPETUAL',
      count: 5,
    });
    expect(trades.status).toBe(200);
    const tradesResult = (outputOf(trades.body).result ?? {}) as Record<string, unknown>;
    const tradeRows = tradesResult.trades as Array<Record<string, unknown>>;
    expect(tradeRows[0]?.direction).toBe('buy');
    expect(typeof tradeRows[0]?.timestamp).toBe('string');
  });

  test('변동성 지수 배열을 행으로 펼친다', async () => {
    const { app } = makeApp();
    const { status, body } = await execute(app, 'deribit.volatilityIndex', { currency: 'BTC' });
    expect(status).toBe(200);
    const rows = outputOf(body).rows as Array<Record<string, unknown>>;
    expect(rows[0]?.open).toBe(60);
    expect(rows[0]?.close).toBe(60.5);
  });

  test('변동성 지수 resolution은 숫자 입력도 받고 잘못된 값은 400이다', async () => {
    const { app } = makeApp();
    const numeric = await execute(app, 'deribit.volatilityIndex', { currency: 'BTC', resolution: 3600 });
    expect(numeric.status).toBe(200);
    expect(outputOf(numeric.body).resolution).toBe(3600);

    const invalid = await execute(app, 'deribit.volatilityIndex', { currency: 'BTC', resolution: 1 });
    expect(invalid.status).toBe(400);
    expect((invalid.body.error as Record<string, unknown>).code).toBe('VALIDATION_ERROR');
  });
});

describe('macro.sdmxData / famafrench.factors', () => {
  test('SDMX 관측치를 기간·차원·값으로 펼친다', async () => {
    const { app } = makeApp();
    const { status, body } = await execute(app, 'macro.sdmxData', {
      source: 'ecb',
      flowRef: 'EXR',
      key: 'D.USD.EUR.SP00.A',
    });
    expect(status).toBe(200);
    const series = outputOf(body).series as Array<Record<string, unknown>>;
    expect(series).toHaveLength(2);
    expect(series[0]?.period).toBe('2026-12-20');
    expect(series[0]?.value).toBe(1.08);
    expect((series[0]?.dimensions as Record<string, unknown>).CURRENCY).toBe('USD');
  });

  test('Fama-French zip CSV를 파싱한다', async () => {
    const { app } = makeApp();
    const { status, body } = await execute(app, 'famafrench.factors', { frequency: 'daily' });
    expect(status).toBe(200);
    const rows = outputOf(body).rows as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(2);
    expect(rows[0]?.date).toBe('2026-01-02');
    expect(rows[0]?.marketRiskPremium).toBe(0.1);
    expect(rows[0]?.riskFreeRate).toBe(0.03);
  });

  test('Fama-French URL은 ken.french 경로를 쓰고 시작일 지정 시 처음부터 자른다', async () => {
    const { app, calls } = makeApp();
    const daily = await execute(app, 'famafrench.factors', {
      frequency: 'daily',
      startDate: '2026-01-01',
      limit: 1,
    });
    expect(daily.status).toBe(200);
    const dailyRows = outputOf(daily.body).rows as Array<Record<string, unknown>>;
    expect(dailyRows.map((r) => r.date)).toEqual(['2026-01-02']);

    const monthly = await execute(app, 'famafrench.factors', { frequency: 'monthly' });
    expect(monthly.status).toBe(200);
    const monthlyRows = outputOf(monthly.body).rows as Array<Record<string, unknown>>;
    // 기간을 지정하지 않았으면 마지막 행부터 limit을 자른다(기본 500이라 전부 반환).
    expect(monthlyRows.map((r) => r.date)).toEqual(['2026-01-02', '2026-01-05']);

    const urls = calls.filter((c) => c.url.includes('mba.tuck.dartmouth.edu')).map((c) => c.url);
    expect(urls[0]).toContain('/pages/faculty/ken.french/ftp/F-F_Research_Data_Factors_daily_CSV.zip');
    expect(urls[1]).toContain('/pages/faculty/ken.french/ftp/F-F_Research_Data_Factors_CSV.zip');
    expect(urls[1]).not.toContain('monthly_CSV');
  });
});

describe('macro.fredSearch / macro.eiaRoutes / macro.cftcCotHistory', () => {
  test('FRED 검색 결과를 정규화하고 키가 없으면 503이다', async () => {
    const { app } = makeApp();
    const { status, body } = await execute(app, 'macro.fredSearch', { query: 'unemployment' });
    expect(status).toBe(200);
    const series = outputOf(body).series as Array<Record<string, unknown>>;
    expect(series[0]?.seriesId).toBe('UNRATE');
    expect(series[0]?.popularity).toBe(100);

    const noKey = makeApp({ fredApiKey: undefined });
    const missing = await execute(noKey.app, 'macro.fredSearch', { query: 'x' });
    expect(missing.status).toBe(503);
  });

  test('EIA 루트 경로를 그대로 돌려준다', async () => {
    const { app } = makeApp();
    const { status, body } = await execute(app, 'macro.eiaRoutes', {});
    expect(status).toBe(200);
    expect(outputOf(body).routes).toHaveLength(1);
  });

  test('COT 히스토리는 날짜 범위를 where에 넣는다', async () => {
    const { app, calls } = makeApp();
    const { status, body } = await execute(app, 'macro.cftcCotHistory', {
      reportType: 'financial',
      startDate: '2026-12-01',
      endDate: '2026-12-31',
      commodity: 'GOLD',
    });
    expect(status).toBe(200);
    const rows = outputOf(body).rows as Array<Record<string, unknown>>;
    expect(rows[0]?.reportDate).toBe('2026-12-21');
    expect(rows[0]?.nonCommercialLong).toBe(10);
    const call = calls.find((c) => c.url.includes('publicreporting.cftc.gov'));
    const decoded = decodeURIComponent((call?.url ?? '').replace(/\+/g, ' '));
    expect(decoded).toContain("report_date_as_yyyy_mm_dd >= '2026-12-01T00:00:00.000'");
    expect(decoded).toContain("upper(commodity_name) like '%GOLD%'");
  });
});

describe('sec.fullTextSearch / congress.*', () => {
  test('SEC FTS 히트를 정규화하고 양식 필터를 붙인다', async () => {
    const { app, calls } = makeApp();
    const { status, body } = await execute(app, 'sec.fullTextSearch', {
      query: 'revenue',
      forms: ['10-K'],
    });
    expect(status).toBe(200);
    const output = outputOf(body);
    expect(output.total).toBe(1);
    const hits = output.hits as Array<Record<string, unknown>>;
    expect(hits[0]?.form).toBe('10-K');
    expect(String(hits[0]?.url)).toContain('320193');
    const call = calls.find((c) => c.url.includes('efts.sec.gov'));
    expect(decodeURIComponent(call?.url ?? '')).toContain('forms=10-K');
  });

  test('SEC FTS가 간헐적 500을 내면 재시도하고 계속 실패하면 502이다', async () => {
    const flaky = makeApp({}, { secFailures: 2 });
    const recovered = await execute(flaky.app, 'sec.fullTextSearch', { query: 'revenue' });
    expect(recovered.status).toBe(200);
    expect(outputOf(recovered.body).total).toBe(1);
    expect(flaky.calls.filter((c) => c.url.includes('efts.sec.gov'))).toHaveLength(3);

    const down = makeApp({}, { secFailures: 99 });
    const failed = await execute(down.app, 'sec.fullTextSearch', { query: 'revenue' });
    expect(failed.status).toBe(502);
    expect(down.calls.filter((c) => c.url.includes('efts.sec.gov'))).toHaveLength(3);
  });

  test('Congress 의원·위원회를 정규화하고 키가 없으면 503이다', async () => {
    const { app } = makeApp();
    const members = await execute(app, 'congress.members', { limit: 1 });
    expect(members.status).toBe(200);
    const memberRows = outputOf(members.body).members as Array<Record<string, unknown>>;
    expect(memberRows[0]?.bioguideId).toBe('A000001');
    expect(memberRows[0]?.party).toBe('D');
    expect(memberRows[0]?.imageUrl).toBe('https://example.com/a.jpg');

    const committees = await execute(app, 'congress.committees', {});
    expect(committees.status).toBe(200);
    const committeeRows = outputOf(committees.body).committees as Array<Record<string, unknown>>;
    expect(committeeRows[0]?.systemCode).toBe('hsba00');

    const noKey = makeApp({ congressApiKey: undefined });
    const missing = await execute(noKey.app, 'congress.members', {});
    expect(missing.status).toBe(503);
  });
});

describe('treasury.fiscalData / usda.quickStats', () => {
  test('FiscalData에 기간 필터를 붙인다', async () => {
    const { app, calls } = makeApp();
    const { status, body } = await execute(app, 'treasury.fiscalData', {
      endpoint: 'debt_to_penny',
      startDate: '2026-01-01',
    });
    expect(status).toBe(200);
    expect(outputOf(body).rows).toHaveLength(1);
    const call = calls.find((c) => c.url.includes('api.fiscaldata.treasury.gov'));
    expect(decodeURIComponent(call?.url ?? '')).toContain('record_date:gte:2026-01-01');
  });

  test('USDA는 키가 없으면 503, 있으면 행을 고른다', async () => {
    const noKey = makeApp({ usdaApiKey: undefined });
    const missing = await execute(noKey.app, 'usda.quickStats', {});
    expect(missing.status).toBe(503);

    const { app, calls } = makeApp();
    const { status, body } = await execute(app, 'usda.quickStats', {
      commodityDesc: 'CORN',
      stateName: 'IOWA',
      startYear: 2020,
    });
    expect(status).toBe(200);
    const rows = outputOf(body).rows as Array<Record<string, unknown>>;
    expect(rows[0]?.commodity_desc).toBe('CORN');
    expect(rows[0]?.value).toBe('200');
    const call = calls.find((c) => c.url.includes('quickstats.nass.usda.gov'));
    const decoded = decodeURIComponent(call?.url ?? '');
    expect(decoded).toContain('year__GE=2020');
    expect(decoded).toContain('key=usda-test-key');
  });

  test('USDA 단일 연도는 기간 필터보다 우선하고 401은 설정 오류로 드러낸다', async () => {
    const { app, calls } = makeApp();
    const single = await execute(app, 'usda.quickStats', {
      year: 2025,
      startYear: 2020,
      endYear: 2026,
    });
    expect(single.status).toBe(200);
    const call = calls.find((c) => c.url.includes('quickstats.nass.usda.gov'));
    const decoded = decodeURIComponent(call?.url ?? '');
    expect(decoded).toContain('year=2025');
    expect(decoded).not.toContain('year__GE');
    expect(decoded).not.toContain('year__LE');

    const rejected = makeApp({}, { usdaStatus: 401 });
    const res = await execute(rejected.app, 'usda.quickStats', { commodityDesc: 'CORN' });
    expect(res.status).toBe(503);
    expect((res.body.error as Record<string, unknown>).code).toBe('CONFIG_MISSING');
  });
});

describe('fdc.foods', () => {
  test('검색은 FDC 키로 foods/search를 호출하고 목록을 반환한다', async () => {
    const { app, calls } = makeApp();
    const { status, body } = await execute(app, 'fdc.foods', { query: 'apple', pageSize: 2 });
    expect(status).toBe(200);
    const output = outputOf(body);
    expect(output.operation).toBe('search');
    expect(output.totalHits).toBe(2);
    const foods = output.foods as Array<Record<string, unknown>>;
    expect(foods[0]?.fdcId).toBe(454004);
    const call = calls.find((c) => c.url.includes('api.nal.usda.gov/fdc'));
    const decoded = decodeURIComponent(call?.url ?? '');
    expect(decoded).toContain('/fdc/v1/foods/search');
    expect(decoded).toContain('api_key=fdc-test-key');
    expect(decoded).toContain('query=apple');
    expect(decoded).toContain('pageSize=2');
  });

  test('단건/목록/다중 조회와 필수 입력 검증을 한다', async () => {
    const { app, calls } = makeApp();
    const got = await execute(app, 'fdc.foods', { operation: 'get', fdcId: 454004 });
    expect(got.status).toBe(200);
    expect((outputOf(got.body).food as Record<string, unknown>).description).toBe('APPLE');
    const getCall = calls.find((c) => c.url.includes('/food/454004'));
    expect(decodeURIComponent(getCall?.url ?? '')).toContain('format=abridged');

    const missing = await execute(app, 'fdc.foods', { operation: 'get' });
    expect(missing.status).toBe(400);

    const listed = await execute(app, 'fdc.foods', { operation: 'list' });
    expect(listed.status).toBe(200);
    expect(outputOf(listed.body).foods).toHaveLength(1);

    const multiple = await execute(app, 'fdc.foods', {
      operation: 'multiple',
      fdcIds: [454004, 2715733],
    });
    expect(multiple.status).toBe(200);
    expect(outputOf(multiple.body).foods).toHaveLength(2);
    const multiCall = calls.find((c) => c.url.includes('/fdc/v1/foods?'));
    expect(decodeURIComponent(multiCall?.url ?? '')).toContain('fdcIds=454004,2715733');

    const emptyIds = await execute(app, 'fdc.foods', { operation: 'multiple', fdcIds: [] });
    expect(emptyIds.status).toBe(400);
  });

  test('FDC 키가 없으면 USDA 키로 폴백하고 둘 다 없거나 무효면 503이다', async () => {
    const fallback = makeApp({ fdcApiKey: undefined });
    const res = await execute(fallback.app, 'fdc.foods', { query: 'apple' });
    expect(res.status).toBe(200);
    const call = fallback.calls.find((c) => c.url.includes('api.nal.usda.gov/fdc'));
    expect(decodeURIComponent(call?.url ?? '')).toContain('api_key=usda-test-key');

    const noKey = makeApp({ fdcApiKey: undefined, usdaApiKey: undefined });
    const missing = await execute(noKey.app, 'fdc.foods', { query: 'apple' });
    expect(missing.status).toBe(503);

    const rejected = makeApp({}, { fdcStatus: 403 });
    const invalid = await execute(rejected.app, 'fdc.foods', { query: 'apple' });
    expect(invalid.status).toBe(503);
    expect((invalid.body.error as Record<string, unknown>).code).toBe('CONFIG_MISSING');
  });
});
