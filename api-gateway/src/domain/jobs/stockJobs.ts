import { Buffer } from 'node:buffer';
import type { ApiGatewayEnv } from '../../config/env.ts';
import { JobError } from '../errors.ts';
import type { JobDefinition, JobFlowStep } from '../types.ts';
import {
  asRecord,
  optArray,
  optEnum,
  optInteger,
  optString,
  reqString,
  setIfDefined,
} from '../validation.ts';

// 투자 리서치 데이터 잡 (OpenBB 제공자군의 공개 데이터 소스 기반).
// 주식 시세/히스토리/뉴스는 Yahoo·Nasdaq를 순서대로 시도하고, 재무제표/공시는 SEC EDGAR,
// 거시 지표는 FRED/EIA/BLS 공식 API를 쓴다. API 키는 서버 env에서만 읽는다.

const SEC_USER_AGENT = 'Seedtick Research Hub research@seedtick.local';
const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const HISTORICAL_RANGES = [
  '1d',
  '5d',
  '1mo',
  '3mo',
  '6mo',
  'ytd',
  '1y',
  '2y',
  '5y',
  '10y',
  'max',
] as const;
const FINANCIAL_STATEMENTS = ['income', 'balance', 'cashflow', 'all'] as const;

function objSchema(
  properties: Record<string, unknown>,
  required: string[] = []
): Record<string, unknown> {
  return {
    type: 'object',
    properties,
    ...(required.length > 0 ? { required } : {}),
    additionalProperties: false,
  };
}

const strProp = (description: string): Record<string, unknown> => ({ type: 'string', description });
const numProp = (description: string): Record<string, unknown> => ({ type: 'number', description });

function flowSteps(sourceLabel: string, sourceSublabel: string, sourceDescription: string): JobFlowStep[] {
  return [
    {
      id: 'input',
      label: '요청 입력',
      sublabel: 'POST /jobs/{id}/execute',
      kind: 'client',
      description: '티커/시리즈 ID와 조회 범위를 넘깁니다.',
    },
    {
      id: 'prepare',
      label: '요청 준비',
      sublabel: '심볼 정규화·범위 계산',
      kind: 'process',
      description: '티커를 대문자로 정규화하고 날짜 범위를 계산합니다.',
    },
    {
      id: 'source',
      label: sourceLabel,
      sublabel: sourceSublabel,
      kind: 'external',
      description: sourceDescription,
    },
    {
      id: 'normalize',
      label: '응답 정규화',
      sublabel: '공통 스키마로 변환',
      kind: 'process',
      description: '출처별 응답을 공통 필드와 날짜 오름차순 행으로 정리합니다.',
    },
    {
      id: 'output',
      label: '결과 반환',
      kind: 'output',
      description: 'outputSchema 형태의 결과를 반환합니다.',
    },
  ];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toNum(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value !== 'string') return undefined;
  const cleaned = value.replace(/[$,%\s]/g, '').replace(/^\+/, '');
  if (!cleaned || cleaned === '-' || cleaned === '--') return undefined;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function reqSymbol(input: Record<string, unknown>): string {
  const raw = reqString(input, 'symbol');
  const symbol = raw.trim().toUpperCase();
  if (!/^[A-Z0-9.^=-]{1,15}$/.test(symbol)) {
    throw JobError.invalid('symbol must be a ticker like AAPL');
  }
  return symbol;
}

function compact<T>(entries: Array<[string, T | undefined]>): Record<string, T> {
  const out: Record<string, T> = {};
  for (const [key, value] of entries) {
    if (value !== undefined) out[key] = value;
  }
  return out;
}

/**
 * Congress.gov fromDateTime/toDateTime은 `%Y-%m-%dT%H:%M:%SZ` 형식을 강제한다.
 * 날짜만(`YYYY-MM-DD`) 들어오면 시작/종료 시각으로 채우고, 오프셋 표기는 UTC Z 표기로 바꾼다.
 */
function normalizeCongressDateTime(value: string, field: string, endOfDay: boolean): string {
  const trimmed = value.trim();
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (dateOnly) {
    const [, y, m, d] = dateOnly;
    const parsed = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
    if (
      parsed.getUTCFullYear() !== Number(y) ||
      parsed.getUTCMonth() !== Number(m) - 1 ||
      parsed.getUTCDate() !== Number(d)
    ) {
      throw JobError.invalid(`${field} must be a valid date (YYYY-MM-DD or YYYY-MM-DDTHH:MM:SSZ)`);
    }
    return `${trimmed}T${endOfDay ? '23:59:59' : '00:00:00'}Z`;
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    throw JobError.invalid(`${field} must be YYYY-MM-DD or YYYY-MM-DDTHH:MM:SSZ`);
  }
  return `${parsed.toISOString().slice(0, 19)}Z`;
}

interface FetchJsonResult {
  status: number;
  json: unknown;
}

async function fetchJson(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit
): Promise<unknown> {
  const result = await fetchJsonStatus(fetchImpl, url, init);
  if (result.status < 200 || result.status >= 300) {
    throw JobError.upstream(`GET ${new URL(url).hostname} failed (${result.status})`, result.status, {
      body: typeof result.json === 'object' ? result.json : undefined,
    });
  }
  return result.json;
}

async function fetchJsonStatus(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit
): Promise<FetchJsonResult> {
  let response: Response;
  try {
    response = await fetchImpl(url, init);
  } catch (err) {
    throw JobError.upstream(
      `Failed to reach ${new URL(url).hostname}: ${err instanceof Error ? err.message : String(err)}`
    );
  }
  const text = await response.text();
  let json: unknown = null;
  if (text) {
    try {
      json = JSON.parse(text) as unknown;
    } catch {
      json = text.slice(0, 500);
    }
  }
  return { status: response.status, json };
}

async function fetchText(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit
): Promise<string> {
  let response: Response;
  try {
    response = await fetchImpl(url, init);
  } catch (err) {
    throw JobError.upstream(
      `Failed to reach ${new URL(url).hostname}: ${err instanceof Error ? err.message : String(err)}`
    );
  }
  const text = await response.text();
  if (!response.ok) {
    throw JobError.upstream(
      `GET ${new URL(url).hostname} failed (${response.status})`,
      response.status,
      { body: text.slice(0, 500) }
    );
  }
  return text;
}

function browserHeaders(extra?: Record<string, string>): Record<string, string> {
  return {
    'User-Agent': BROWSER_USER_AGENT,
    Accept: 'application/json,text/plain,*/*',
    'Accept-Language': 'en-US,en;q=0.9',
    ...extra,
  };
}

// ---------------------------------------------------------------------------
// Yahoo 차트 (시세/히스토리 1차 소스)
// ---------------------------------------------------------------------------

type YahooChartResult = Record<string, unknown>;

function withTimeoutSignal(signal: AbortSignal | undefined, ms: number): AbortSignal {
  const timeout = AbortSignal.timeout(ms);
  if (!signal) return timeout;
  return AbortSignal.any([signal, timeout]);
}

async function fetchYahooChart(
  fetchImpl: typeof fetch,
  symbol: string,
  params: URLSearchParams,
  signal?: AbortSignal
): Promise<YahooChartResult> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?${params.toString()}`;
  const raw = await fetchJson(fetchImpl, url, {
    headers: browserHeaders(),
    signal: withTimeoutSignal(signal, 12000),
  });
  const chart = isRecord(raw) && isRecord(raw.chart) ? raw.chart : undefined;
  const results = chart && Array.isArray(chart.result) ? chart.result : [];
  const first = results[0];
  if (!isRecord(first)) {
    const chartError = chart?.error;
    throw JobError.upstream(
      `Yahoo chart for ${symbol} failed`,
      undefined,
      chartError ? { error: chartError } : undefined
    );
  }
  return first;
}

function yahooQuoteArrays(result: YahooChartResult): Record<string, Array<number | null>> {
  const indicators = isRecord(result.indicators) ? result.indicators : {};
  const quoteList = Array.isArray(indicators.quote) ? indicators.quote : [];
  const quote = isRecord(quoteList[0]) ? quoteList[0] : {};
  const out: Record<string, Array<number | null>> = {};
  for (const key of ['open', 'high', 'low', 'close', 'volume']) {
    const arr = quote[key];
    out[key] = Array.isArray(arr)
      ? arr.map((v) => (typeof v === 'number' && Number.isFinite(v) ? v : null))
      : [];
  }
  const adjList = Array.isArray(indicators.adjclose) ? indicators.adjclose : [];
  const adj = isRecord(adjList[0]) ? adjList[0] : {};
  out.adjclose = Array.isArray(adj.adjclose)
    ? adj.adjclose.map((v) => (typeof v === 'number' && Number.isFinite(v) ? v : null))
    : [];
  return out;
}

function lastNonNull(values: Array<number | null>): number | undefined {
  for (let i = values.length - 1; i >= 0; i--) {
    const v = values[i];
    if (v !== null && v !== undefined) return v;
  }
  return undefined;
}

async function fetchNasdaqJson(
  fetchImpl: typeof fetch,
  url: string,
  signal?: AbortSignal
): Promise<{ status: number; json: unknown }> {
  return fetchJsonStatus(fetchImpl, url, { headers: browserHeaders(), signal: withTimeoutSignal(signal, 12000) });
}

// ---------------------------------------------------------------------------
// SEC EDGAR
// ---------------------------------------------------------------------------

interface TickerEntry {
  cik: number;
  title: string;
}

const FINANCIAL_CONCEPTS: Record<
  Exclude<(typeof FINANCIAL_STATEMENTS)[number], 'all'>,
  Array<{ key: string; concepts: string[] }>
> = {
  income: [
    { key: 'revenue', concepts: ['Revenues', 'RevenueFromContractWithCustomerExcludingAssessedTax'] },
    { key: 'costOfRevenue', concepts: ['CostOfRevenue'] },
    { key: 'grossProfit', concepts: ['GrossProfit'] },
    { key: 'operatingIncome', concepts: ['OperatingIncomeLoss'] },
    { key: 'netIncome', concepts: ['NetIncomeLoss', 'ProfitLoss'] },
    { key: 'epsDiluted', concepts: ['EarningsPerShareDiluted'] },
    { key: 'sharesDiluted', concepts: ['WeightedAverageNumberOfSharesOutstandingDiluted'] },
  ],
  balance: [
    { key: 'cash', concepts: ['CashAndCashEquivalentsAtCarryingValue'] },
    { key: 'assets', concepts: ['Assets'] },
    { key: 'currentAssets', concepts: ['AssetsCurrent'] },
    { key: 'liabilities', concepts: ['Liabilities'] },
    { key: 'currentLiabilities', concepts: ['LiabilitiesCurrent'] },
    { key: 'longTermDebt', concepts: ['LongTermDebtNoncurrent'] },
    { key: 'equity', concepts: ['StockholdersEquity'] },
  ],
  cashflow: [
    { key: 'operatingCashFlow', concepts: ['NetCashProvidedByUsedInOperatingActivities'] },
    { key: 'investingCashFlow', concepts: ['NetCashProvidedByUsedInInvestingActivities'] },
    { key: 'financingCashFlow', concepts: ['NetCashProvidedByUsedInFinancingActivities'] },
    { key: 'capex', concepts: ['PaymentsToAcquirePropertyPlantAndEquipment'] },
  ],
};

interface SecFactEntry {
  end: string;
  filed?: string;
  fy?: number;
  form?: string;
  val: number;
}

function decodeXmlText(value: string): string {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCharCode(Number(code)))
    .trim();
}

export function createStockJobs(
  env: ApiGatewayEnv,
  fetchImpl: typeof fetch = fetch
): JobDefinition[] {
  let tickerCache: { at: number; map: Map<string, TickerEntry> } | null = null;

  async function secJson(url: string, signal?: AbortSignal): Promise<unknown> {
    return fetchJson(fetchImpl, url, {
      headers: { 'User-Agent': SEC_USER_AGENT, Accept: 'application/json' },
      signal,
    });
  }

  async function resolveTicker(
    symbol: string,
    signal?: AbortSignal
  ): Promise<{ cik: number; name: string }> {
    if (!tickerCache || Date.now() - tickerCache.at > 24 * 60 * 60 * 1000) {
      const raw = await secJson('https://www.sec.gov/files/company_tickers.json', signal);
      const map = new Map<string, TickerEntry>();
      if (raw && typeof raw === 'object') {
        for (const entry of Object.values(raw as Record<string, unknown>)) {
          if (!isRecord(entry)) continue;
          const ticker = entry.ticker;
          const cik = entry.cik_str;
          if (typeof ticker === 'string' && typeof cik === 'number') {
            map.set(ticker.toUpperCase(), {
              cik,
              title: typeof entry.title === 'string' ? entry.title : ticker,
            });
          }
        }
      }
      tickerCache = { at: Date.now(), map };
    }
    const found = tickerCache.map.get(symbol);
    if (!found) throw JobError.invalid(`Unknown US ticker: ${symbol}`);
    return { cik: found.cik, name: found.title };
  }

  const secFlow = (label: string, sublabel: string, desc: string): JobFlowStep[] =>
    flowSteps(label, sublabel, desc);

  const quote: JobDefinition = {
    id: 'stock.quote',
    name: '주식 시세',
    description:
      '미국 주식/지수 티커의 현재가를 반환합니다. Yahoo 차트를 먼저 시도하고 실패하면 Nasdaq 시세로 폴백합니다.',
    version: 1,
    inputSchema: objSchema({ symbol: strProp('티커 (예: AAPL, ^GSPC)') }, ['symbol']),
    outputSchema: objSchema({
      symbol: strProp('티커'),
      name: strProp('종목명'),
      price: numProp('현재가/마지막 종가'),
      change: numProp('전일 대비 변동'),
      changePercent: numProp('전일 대비 변동률(%)'),
      previousClose: numProp('전일 종가'),
      open: numProp('시가'),
      dayHigh: numProp('고가'),
      dayLow: { type: 'number' },
      volume: { type: 'integer' },
      fiftyTwoWeekHigh: numProp('52주 고가'),
      fiftyTwoWeekLow: numProp('52주 저가'),
      currency: strProp('통화'),
      exchange: strProp('거래소'),
      source: strProp('데이터 출처 (yahoo | nasdaq)'),
      timestamp: strProp('시세 시각 ISO'),
    }),
    flow: secFlow('시세 조회', 'query1.finance.yahoo.com -> api.nasdaq.com', 'Yahoo 차트 메타에서 현재가를 읽고, 실패하면 Nasdaq info로 폴백합니다.'),
    async run(input, ctx) {
      const symbol = reqSymbol(input);
      let yahooError: unknown = null;
      try {
        const params = new URLSearchParams({ interval: '1d', range: '1d' });
        const result = await fetchYahooChart(fetchImpl, symbol, params, ctx.signal);
        const meta = isRecord(result.meta) ? result.meta : {};
        const arrays = yahooQuoteArrays(result);
        const price = toNum(meta.regularMarketPrice) ?? lastNonNull(arrays.close ?? []);
        if (price === undefined) throw JobError.upstream(`Yahoo quote for ${symbol} has no price`);
        const previousClose =
          toNum(meta.chartPreviousClose) ??
          (() => {
            const closes = (arrays.close ?? []).filter((v): v is number => v !== null);
            return closes.length > 1 ? closes[closes.length - 2] : undefined;
          })();
        const change =
          toNum(meta.regularMarketChange) ??
          (previousClose !== undefined ? price - previousClose : undefined);
        const changePercent =
          toNum(meta.regularMarketChangePercent) ??
          (change !== undefined && previousClose ? (change / previousClose) * 100 : undefined);
        const marketTime = toNum(meta.regularMarketTime);
        return {
          symbol,
          ...compact<string>([
            ['name', typeof meta.longName === 'string' ? meta.longName : typeof meta.shortName === 'string' ? meta.shortName : undefined],
            ['currency', typeof meta.currency === 'string' ? meta.currency : undefined],
            ['exchange', typeof meta.fullExchangeName === 'string' ? meta.fullExchangeName : typeof meta.exchangeName === 'string' ? meta.exchangeName : undefined],
            ['timestamp', marketTime !== undefined ? new Date(marketTime * 1000).toISOString() : undefined],
          ]),
          price,
          ...compact<number>([
            ['change', change],
            ['changePercent', changePercent],
            ['previousClose', previousClose],
            ['open', lastNonNull(arrays.open ?? [])],
            ['dayHigh', toNum(meta.regularMarketDayHigh) ?? lastNonNull(arrays.high ?? [])],
            ['dayLow', toNum(meta.regularMarketDayLow) ?? lastNonNull(arrays.low ?? [])],
            ['volume', toNum(meta.regularMarketVolume) ?? lastNonNull(arrays.volume ?? [])],
            ['fiftyTwoWeekHigh', toNum(meta.fiftyTwoWeekHigh)],
            ['fiftyTwoWeekLow', toNum(meta.fiftyTwoWeekLow)],
          ]),
          source: 'yahoo',
        };
      } catch (err) {
        if (ctx.signal?.aborted) throw err;
        yahooError = err;
      }

      try {
        const url = `https://api.nasdaq.com/api/quote/${encodeURIComponent(symbol)}/info?assetclass=stocks`;
        const { status, json } = await fetchNasdaqJson(fetchImpl, url, ctx.signal);
        if (status < 200 || status >= 300 || !isRecord(json)) {
          throw JobError.upstream(`Nasdaq quote failed (${status})`, status);
        }
        const data = isRecord(json.data) ? json.data : {};
        const primary = isRecord(data.primaryData) ? data.primaryData : {};
        const price = toNum(primary.lastSalePrice);
        if (price === undefined) throw JobError.upstream(`Nasdaq quote for ${symbol} has no price`);
        return {
          symbol,
          ...compact<string>([
            ['name', typeof data.companyName === 'string' ? data.companyName : typeof primary.companyName === 'string' ? primary.companyName : undefined],
            ['exchange', typeof data.exchange === 'string' ? data.exchange : undefined],
            ['timestamp', typeof primary.lastTradeTimestamp === 'string' ? primary.lastTradeTimestamp : undefined],
          ]),
          price,
          ...compact<number>([
            ['change', toNum(primary.netChange)],
            ['changePercent', toNum(primary.percentageChange)],
            ['previousClose', toNum(primary.previousClose)],
            ['open', toNum(primary.open)],
            ['dayHigh', toNum(primary.high)],
            ['dayLow', toNum(primary.low)],
            ['volume', toNum(primary.volume)],
          ]),
          currency: 'USD',
          source: 'nasdaq',
        };
      } catch (err) {
        if (ctx.signal?.aborted) throw err;
        throw JobError.upstream(
          `시세를 가져오지 못했어요: ${symbol}`,
          undefined,
          {
            yahoo: yahooError instanceof Error ? yahooError.message : String(yahooError ?? ''),
            nasdaq: err instanceof Error ? err.message : String(err),
          }
        );
      }
    },
  };

  const historical: JobDefinition = {
    id: 'stock.historical',
    name: '주식 히스토리',
    description:
      '일별 OHLCV 히스토리를 반환합니다. range(또는 from/to 날짜 범위)로 조회하고 날짜 오름차순으로 돌려줍니다.',
    version: 1,
    inputSchema: objSchema(
      {
        symbol: strProp('티커 (예: AAPL)'),
        range: {
          type: 'string',
          enum: [...HISTORICAL_RANGES],
          description: '조회 구간 (기본 1y). from/to를 주면 그 범위를 써요',
        },
        interval: strProp('간격 (기본 1d)'),
        from: strProp('시작일 YYYY-MM-DD'),
        to: strProp('종료일 YYYY-MM-DD'),
        limit: { type: 'integer', description: '행 개수 제한 (from/to 지정 시 처음 N개, 아니면 마지막 N개)' },
      },
      ['symbol']
    ),
    outputSchema: objSchema({
      symbol: strProp('티커'),
      currency: strProp('통화'),
      source: strProp('데이터 출처 (yahoo | nasdaq)'),
      rows: {
        type: 'array',
        description: '날짜 오름차순 [{date, open, high, low, close, adjClose?, volume?}]',
      },
    }),
    flow: secFlow('차트 조회', 'query1.finance.yahoo.com -> api.nasdaq.com', '구간 차트를 받아 OHLCV 행으로 정규화하고, 실패하면 Nasdaq 히스토리로 폴백합니다.'),
    async run(input, ctx) {
      const symbol = reqSymbol(input);
      const range = optEnum(input, 'range', HISTORICAL_RANGES) ?? '1y';
      const interval = optString(input, 'interval') ?? '1d';
      const from = optString(input, 'from');
      const to = optString(input, 'to');
      const limit = optInteger(input, 'limit');
      if (limit !== undefined && limit < 1) throw JobError.invalid('limit must be >= 1');

      const applyWindow = <T extends { date: string }>(rows: T[]): T[] => {
        let out = rows;
        if (from) out = out.filter((r) => r.date >= from);
        if (to) out = out.filter((r) => r.date <= to);
        // from/to로 기간을 직접 지정했으면 시작부터 N개, range만 썼으면 최신 N개를 돌려준다.
        if (limit !== undefined) out = from || to ? out.slice(0, limit) : out.slice(-limit);
        return out;
      };

      let yahooError: unknown = null;
      try {
        const params = new URLSearchParams({ interval });
        if (from || to) {
          // Yahoo는 period1만 주면 400을 내므로 반대쪽 끝을 채운다.
          const startMs = from ? Date.parse(`${from}T00:00:00Z`) : 0;
          const endMs = to ? Date.parse(`${to}T23:59:59Z`) : Date.now();
          params.set('period1', String(Math.floor(startMs / 1000)));
          params.set('period2', String(Math.floor(endMs / 1000)));
        } else {
          params.set('range', range);
        }
        const result = await fetchYahooChart(fetchImpl, symbol, params, ctx.signal);
        const meta = isRecord(result.meta) ? result.meta : {};
        const timestamps = Array.isArray(result.timestamp) ? result.timestamp : [];
        const arrays = yahooQuoteArrays(result);
        const rows: Array<Record<string, unknown>> = [];
        timestamps.forEach((ts, i) => {
          const close = arrays.close?.[i];
          if (typeof ts !== 'number' || close === null || close === undefined) return;
          const row: Record<string, unknown> = {
            date: new Date(ts * 1000).toISOString().slice(0, 10),
            close,
          };
          const open = arrays.open?.[i];
          const high = arrays.high?.[i];
          const low = arrays.low?.[i];
          const volume = arrays.volume?.[i];
          const adjClose = arrays.adjclose?.[i];
          if (open != null) row.open = open;
          if (high != null) row.high = high;
          if (low != null) row.low = low;
          if (volume != null) row.volume = volume;
          if (adjClose != null) row.adjClose = adjClose;
          rows.push(row);
        });
        rows.sort((a, b) => String(a.date).localeCompare(String(b.date)));
        return {
          symbol,
          currency: typeof meta.currency === 'string' ? meta.currency : 'USD',
          source: 'yahoo',
          rows: applyWindow(rows as Array<{ date: string } & Record<string, unknown>>),
        };
      } catch (err) {
        if (ctx.signal?.aborted) throw err;
        yahooError = err;
      }

      try {
        const fromParam = from ?? '2020-01-01';
        const url = `https://api.nasdaq.com/api/quote/${encodeURIComponent(symbol)}/historical?assetclass=stocks&fromdate=${encodeURIComponent(fromParam)}&limit=9999`;
        const { status, json } = await fetchNasdaqJson(fetchImpl, url, ctx.signal);
        if (status < 200 || status >= 300 || !isRecord(json)) {
          throw JobError.upstream(`Nasdaq historical failed (${status})`, status);
        }
        const data = isRecord(json.data) ? json.data : {};
        const table = isRecord(data.tradesTable) ? data.tradesTable : {};
        const rawRows = Array.isArray(table.rows) ? table.rows : [];
        const rows: Array<Record<string, unknown>> = [];
        for (const rawRow of rawRows) {
          if (!isRecord(rawRow)) continue;
          const dateStr = typeof rawRow.date === 'string' ? rawRow.date : '';
          const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(dateStr);
          if (!match) continue;
          const close = toNum(rawRow.close);
          if (close === undefined) continue;
          const row: Record<string, unknown> = {
            date: `${match[3]}-${match[1]}-${match[2]}`,
            close,
          };
          const open = toNum(rawRow.open);
          const high = toNum(rawRow.high);
          const low = toNum(rawRow.low);
          const volume = toNum(rawRow.volume);
          if (open !== undefined) row.open = open;
          if (high !== undefined) row.high = high;
          if (low !== undefined) row.low = low;
          if (volume !== undefined) row.volume = volume;
          rows.push(row);
        }
        rows.sort((a, b) => String(a.date).localeCompare(String(b.date)));
        return {
          symbol,
          currency: 'USD',
          source: 'nasdaq',
          rows: applyWindow(rows as Array<{ date: string } & Record<string, unknown>>),
        };
      } catch (err) {
        if (ctx.signal?.aborted) throw err;
        throw JobError.upstream(
          `히스토리를 가져오지 못했어요: ${symbol}`,
          undefined,
          {
            yahoo: yahooError instanceof Error ? yahooError.message : String(yahooError ?? ''),
            nasdaq: err instanceof Error ? err.message : String(err),
          }
        );
      }
    },
  };

  const financials: JobDefinition = {
    id: 'stock.financials',
    name: '재무제표',
    description:
      'SEC EDGAR XBRL company facts에서 연례(10-K) 손익계산서·대차대조표·현금흐름표를 꺼냅니다. statement로 종류를 고르고 limit으로 회계연도 수를 제한합니다.',
    version: 1,
    inputSchema: objSchema(
      {
        symbol: strProp('티커 (예: AAPL)'),
        statement: {
          type: 'string',
          enum: [...FINANCIAL_STATEMENTS],
          description: 'income | balance | cashflow | all (기본 all)',
        },
        limit: { type: 'integer', description: '가져올 회계연도 수 (기본 5, 최대 20)' },
      },
      ['symbol']
    ),
    outputSchema: objSchema({
      symbol: strProp('티커'),
      cik: { type: 'integer', description: 'SEC CIK 번호' },
      name: strProp('회사명'),
      statements: {
        type: 'object',
        description: '{income:[{end, fy, values}], balance:[...], cashflow:[...]} (회계연도 종료일 최신순)',
      },
    }),
    flow: secFlow('SEC EDGAR 조회', 'data.sec.gov/api/xbrl/companyconcept', '티커를 CIK로 바꾸고 us-gaap 핵심 개념들의 연례 사실을 병렬로 가져옵니다.'),
    async run(input, ctx) {
      const symbol = reqSymbol(input);
      const statement = optEnum(input, 'statement', FINANCIAL_STATEMENTS) ?? 'all';
      const limitRaw = optInteger(input, 'limit') ?? 5;
      const limit = Math.min(20, Math.max(1, limitRaw));
      const { cik, name } = await resolveTicker(symbol, ctx.signal);
      const cikPadded = String(cik).padStart(10, '0');

      const statementsToFetch =
        statement === 'all' ? (['income', 'balance', 'cashflow'] as const) : [statement];

      const fetchConceptEntries = async (concept: string): Promise<SecFactEntry[]> => {
        const url = `https://data.sec.gov/api/xbrl/companyconcept/CIK${cikPadded}/us-gaap/${encodeURIComponent(concept)}.json`;
        const { status, json } = await fetchJsonStatus(fetchImpl, url, {
          headers: { 'User-Agent': SEC_USER_AGENT, Accept: 'application/json' },
          signal: ctx.signal,
        });
        if (status === 404) return [];
        if (status < 200 || status >= 300 || !isRecord(json)) {
          throw JobError.upstream(`SEC concept ${concept} failed (${status})`, status);
        }
        const units = isRecord(json.units) ? json.units : {};
        const unitKey = 'USD' in units ? 'USD' : Object.keys(units)[0];
        const entries = unitKey ? units[unitKey] : undefined;
        if (!Array.isArray(entries)) return [];
        const out: SecFactEntry[] = [];
        for (const entry of entries) {
          if (!isRecord(entry)) continue;
          const form = typeof entry.form === 'string' ? entry.form : undefined;
          const fp = typeof entry.fp === 'string' ? entry.fp : undefined;
          if (typeof entry.end !== 'string') continue;
          if (fp !== undefined && fp !== 'FY') continue;
          if (form !== undefined && !form.startsWith('10-K')) continue;
          if (typeof entry.val !== 'number') continue;
          out.push({
            end: entry.end,
            filed: typeof entry.filed === 'string' ? entry.filed : undefined,
            fy: typeof entry.fy === 'number' ? entry.fy : undefined,
            form,
            val: entry.val,
          });
        }
        return out;
      };

      const statements: Record<string, Array<Record<string, unknown>>> = {};
      for (const stmt of statementsToFetch) {
        const defs = FINANCIAL_CONCEPTS[stmt];
        const byEnd = new Map<string, { fy?: number; values: Record<string, number> }>();
        for (const def of defs) {
          for (const concept of def.concepts) {
            const entries = await fetchConceptEntries(concept);
            // 같은 종료일을 최신 filed로 교체한다 (재제출 정정 반영).
            const bestByEnd = new Map<string, SecFactEntry>();
            for (const entry of entries) {
              if (def.key in (byEnd.get(entry.end)?.values ?? {})) continue;
              const prev = bestByEnd.get(entry.end);
              if (!prev || String(entry.filed ?? '') > String(prev.filed ?? '')) {
                bestByEnd.set(entry.end, entry);
              }
            }
            for (const [end, entry] of bestByEnd) {
              const row = byEnd.get(end) ?? { values: {} };
              if (!(def.key in row.values)) row.values[def.key] = entry.val;
              if (row.fy === undefined && entry.fy !== undefined) row.fy = entry.fy;
              byEnd.set(end, row);
            }
            // 모든 후보 개념을 병합한다: 기업이 회계연도 중 태그를 바꿔 (예: Apple Revenues ->
            // RevenueFromContractWithCustomerExcludingAssessedTax) 최신 연도가 한 개념에만 있을 수 있다.
            // 이미 채운 종료일은 앞 개념을 우선한다.
          }
        }
        statements[stmt] = [...byEnd.entries()]
          .sort((a, b) => b[0].localeCompare(a[0]))
          .slice(0, limit)
          .map(([end, row]) => ({
            end,
            ...(row.fy !== undefined ? { fy: row.fy } : {}),
            values: row.values,
          }));
      }

      return { symbol, cik, name, statements };
    },
  };

  const filings: JobDefinition = {
    id: 'stock.filings',
    name: 'SEC 공시 목록',
    description: 'SEC EDGAR 제출 기록에서 최근 공시를 꺼냅니다. form으로 종류를 좁힐 수 있습니다.',
    version: 1,
    inputSchema: objSchema(
      {
        symbol: strProp('티커 (예: AAPL)'),
        form: strProp('공시 양식 필터 (예: 10-K, 8-K). 접두사 일치로 거릅니다'),
        limit: { type: 'integer', description: '가져올 개수 (기본 20, 최대 100)' },
      },
      ['symbol']
    ),
    outputSchema: objSchema({
      symbol: strProp('티커'),
      cik: { type: 'integer' },
      name: strProp('회사명'),
      filings: {
        type: 'array',
        description: '[{form, date, accessionNumber, primaryDocument, url}] 제출 최신순',
      },
    }),
    flow: secFlow('SEC EDGAR 제출 조회', 'data.sec.gov/submissions', 'CIK submissions의 recent 배열을 행으로 펼치고 양식으로 거릅니다.'),
    async run(input, ctx) {
      const symbol = reqSymbol(input);
      const formFilter = optString(input, 'form')?.toUpperCase();
      const limit = Math.min(100, Math.max(1, optInteger(input, 'limit') ?? 20));
      const { cik, name } = await resolveTicker(symbol, ctx.signal);
      const cikPadded = String(cik).padStart(10, '0');
      const raw = await secJson(`https://data.sec.gov/submissions/CIK${cikPadded}.json`, ctx.signal);
      const record = isRecord(raw) ? raw : {};
      const recent = isRecord(record.filings) && isRecord(record.filings.recent) ? record.filings.recent : {};
      const forms = Array.isArray(recent.form) ? recent.form : [];
      const dates = Array.isArray(recent.filingDate) ? recent.filingDate : [];
      const accessions = Array.isArray(recent.accessionNumber) ? recent.accessionNumber : [];
      const docs = Array.isArray(recent.primaryDocument) ? recent.primaryDocument : [];

      const out: Array<Record<string, unknown>> = [];
      for (let i = 0; i < forms.length && out.length < limit; i++) {
        const form = typeof forms[i] === 'string' ? forms[i] : '';
        if (formFilter && !form.toUpperCase().startsWith(formFilter)) continue;
        const accessionNumber = typeof accessions[i] === 'string' ? accessions[i] : '';
        const primaryDocument = typeof docs[i] === 'string' ? docs[i] : '';
        const noDash = accessionNumber.replace(/-/g, '');
        out.push({
          form,
          date: typeof dates[i] === 'string' ? dates[i] : undefined,
          accessionNumber,
          primaryDocument,
          url:
            accessionNumber && primaryDocument
              ? `https://www.sec.gov/Archives/edgar/data/${cik}/${noDash}/${primaryDocument}`
              : undefined,
        });
      }
      return { symbol, cik, name, filings: out };
    },
  };

  const news: JobDefinition = {
    id: 'stock.news',
    name: '종목 뉴스',
    description: '티커 관련 최신 뉴스를 Yahoo RSS 헤드라인으로 가져옵니다.',
    version: 1,
    inputSchema: objSchema(
      {
        symbol: strProp('티커 (예: AAPL)'),
        limit: { type: 'integer', description: '가져올 개수 (기본 20, 최대 100)' },
      },
      ['symbol']
    ),
    outputSchema: objSchema({
      symbol: strProp('티커'),
      source: strProp('데이터 출처'),
      items: {
        type: 'array',
        description: '[{title, link, publishedAt, summary?}] 최신순',
      },
    }),
    flow: flowSteps('뉴스 RSS 조회', 'feeds.finance.yahoo.com/rss/2.0/headline', '종목 헤드라인 RSS를 받아 제목/링크/발행 시각으로 정리합니다.'),
    async run(input, ctx) {
      const symbol = reqSymbol(input);
      const limit = Math.min(100, Math.max(1, optInteger(input, 'limit') ?? 20));
      const url = `https://feeds.finance.yahoo.com/rss/2.0/headline?s=${encodeURIComponent(symbol)}&region=US&lang=en-US`;
      const xml = await fetchText(fetchImpl, url, {
        headers: { 'User-Agent': BROWSER_USER_AGENT, Accept: 'application/rss+xml,text/xml,*/*' },
        signal: ctx.signal,
      });
      const extractTag = (block: string, tag: string): string => {
        const match = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(block);
        return match?.[1] ? decodeXmlText(match[1]) : '';
      };
      const items: Array<Record<string, unknown>> = [];
      const itemPattern = /<item>([\s\S]*?)<\/item>/g;
      let match: RegExpExecArray | null;
      while ((match = itemPattern.exec(xml)) !== null && items.length < limit) {
        const block = match[1] ?? '';
        const title = extractTag(block, 'title');
        const link = extractTag(block, 'link');
        if (!title) continue;
        const pubDate = extractTag(block, 'pubDate');
        const parsedDate = pubDate ? Date.parse(pubDate) : Number.NaN;
        const description = extractTag(block, 'description');
        items.push({
          title,
          link: link || undefined,
          publishedAt: Number.isFinite(parsedDate) ? new Date(parsedDate).toISOString() : pubDate || undefined,
          ...(description ? { summary: description } : {}),
        });
      }
      return { symbol, source: 'yahoo-rss', items };
    },
  };

  const fredSeries: JobDefinition = {
    id: 'macro.fredSeries',
    name: 'FRED 거시 지표',
    description:
      'FRED 시리즈 일별/월별 관측치를 가져옵니다 (예: DGS10=미국채 10년, UNRATE=실업률, CPIAUCSL=소비자물가). 서버 env FRED_API_KEY가 필요합니다.',
    version: 1,
    inputSchema: objSchema(
      {
        seriesId: strProp('FRED 시리즈 ID (예: DGS10)'),
        startDate: strProp('조회 시작 YYYY-MM-DD'),
        endDate: strProp('조회 종료 YYYY-MM-DD'),
        limit: { type: 'integer', description: '관측치 개수 상한' },
      },
      ['seriesId']
    ),
    outputSchema: objSchema({
      seriesId: strProp('FRED 시리즈 ID'),
      units: strProp('단위'),
      frequency: strProp('빈도'),
      observations: { type: 'array', description: '[{date, value}] 날짜 오름차순 (value는 숫자 또는 null)' },
    }),
    flow: flowSteps('FRED API 조회', 'api.stlouisfed.org/fred/series/observations', '서버 env의 FRED 키로 시리즈 관측치를 받아 날짜 순으로 정리합니다.'),
    async run(input, ctx) {
      if (!env.fredApiKey) {
        throw JobError.configMissing('FRED_API_KEY is required for macro.fredSeries (HF Space Secrets에 FRED_API_KEY를 설정하세요)');
      }
      const seriesId = reqString(input, 'seriesId').toUpperCase();
      const params = new URLSearchParams({
        series_id: seriesId,
        api_key: env.fredApiKey,
        file_type: 'json',
        sort_order: 'asc',
      });
      const startDate = optString(input, 'startDate');
      const endDate = optString(input, 'endDate');
      const limit = optInteger(input, 'limit');
      if (startDate) params.set('observation_start', startDate);
      if (endDate) params.set('observation_end', endDate);
      if (limit !== undefined) params.set('limit', String(limit));
      const raw = await fetchJson(
        fetchImpl,
        `https://api.stlouisfed.org/fred/series/observations?${params.toString()}`,
        { headers: { Accept: 'application/json' }, signal: ctx.signal }
      );
      const record = isRecord(raw) ? raw : {};
      const observations = Array.isArray(record.observations) ? record.observations : [];
      return {
        seriesId,
        ...(typeof record.units === 'string' ? { units: record.units } : {}),
        ...(typeof record.frequency === 'string' ? { frequency: record.frequency } : {}),
        observations: observations
          .filter((o): o is Record<string, unknown> => isRecord(o))
          .map((o) => ({
            date: typeof o.date === 'string' ? o.date : '',
            value: o.value === '.' || o.value === undefined ? null : toNum(o.value) ?? null,
          })),
      };
    },
  };

  const eiaSeries: JobDefinition = {
    id: 'macro.eiaSeries',
    name: 'EIA 에너지 지표',
    description:
      'EIA v2 시리즈 데이터를 가져옵니다 (예: PET.RWTC.D=두바이 유가 일별). 서버 env EIA_API_KEY가 필요합니다.',
    version: 1,
    inputSchema: objSchema(
      {
        seriesId: strProp('EIA 시리즈 ID (예: PET.RWTC.D)'),
        frequency: strProp('빈도 (daily | weekly | monthly | annual)'),
        limit: { type: 'integer', description: '가져올 행 수 (기본 100, 최신순으로 요청해 뒤집어요)' },
      },
      ['seriesId']
    ),
    outputSchema: objSchema({
      seriesId: strProp('EIA 시리즈 ID'),
      frequency: strProp('빈도'),
      unit: strProp('단위'),
      rows: { type: 'array', description: '[{period, value}] 기간 오름차순' },
    }),
    flow: flowSteps('EIA API 조회', 'api.eia.gov/v2/seriesid', '서버 env의 EIA 키로 시리즈 데이터를 받아 기간 순으로 정리합니다.'),
    async run(input, ctx) {
      if (!env.eiaApiKey) {
        throw JobError.configMissing('EIA_API_KEY is required for macro.eiaSeries (HF Space Secrets에 EIA_API_KEY를 설정하세요)');
      }
      const seriesId = reqString(input, 'seriesId');
      const frequency = optString(input, 'frequency');
      const limit = Math.min(5000, Math.max(1, optInteger(input, 'limit') ?? 100));
      const params = new URLSearchParams();
      params.set('api_key', env.eiaApiKey);
      if (frequency) params.set('frequency', frequency);
      params.append('data[0]', 'value');
      params.set('sort[0][column]', 'period');
      params.set('sort[0][direction]', 'desc');
      params.set('offset', '0');
      params.set('length', String(limit));
      const raw = await fetchJson(
        fetchImpl,
        `https://api.eia.gov/v2/seriesid/${encodeURIComponent(seriesId)}/?${params.toString()}`,
        { headers: { Accept: 'application/json' }, signal: ctx.signal }
      );
      const response = isRecord(raw) && isRecord(raw.response) ? raw.response : {};
      const data = Array.isArray(response.data) ? response.data : [];
      const rows = data
        .filter((row): row is Record<string, unknown> => isRecord(row))
        .map((row) => ({
          period: typeof row.period === 'string' ? row.period : '',
          value: toNum(row.value) ?? null,
        }))
        .reverse();
      return {
        seriesId,
        ...(typeof response.frequency === 'string' ? { frequency: response.frequency } : {}),
        ...(typeof response.unit === 'string' ? { unit: response.unit } : {}),
        rows,
      };
    },
  };

  const blsSeries: JobDefinition = {
    id: 'macro.blsSeries',
    name: 'BLS 노동·물가 지표',
    description:
      '미국 노동통계청(BLS) 시계열을 가져옵니다 (예: LNS14000000=실업률, CUUR0000SA0=소비자물가지수). 등록 키(BLS_API_KEY)가 있으면 서버 env가 자동으로 붙습니다.',
    version: 1,
    inputSchema: objSchema(
      {
        seriesIds: {
          type: 'array',
          items: { type: 'string' },
          description: 'BLS 시리즈 ID 목록 (seriesId 단건과 함께 넣으면 합쳐서 조회)',
        },
        seriesId: strProp('BLS 시리즈 ID 단건 (seriesIds와 함께 넣으면 합쳐짐)'),
        startYear: { type: 'integer', description: '시작 연도 (기본 종료연도-9)' },
        endYear: { type: 'integer', description: '종료 연도 (기본 올해)' },
      },
      []
    ),
    outputSchema: objSchema({
      series: {
        type: 'array',
        description: '[{seriesId, data:[{year, period, periodName, value}]}] 연도/기간 오름차순',
      },
    }),
    flow: flowSteps('BLS API 조회', 'api.bls.gov/publicAPI/v2', '시리즈 목록으로 BLS v2를 POST 조회하고 연도 순으로 정리합니다.'),
    async run(input, ctx) {
      const fromArray = optArray(input, 'seriesIds');
      const single = optString(input, 'seriesId');
      // 다건(seriesIds)과 단건(seriesId)을 함께 넣으면 합친다. 이전에는 seriesIds가 있으면 단건을 버렸다.
      const seriesIds = [
        ...new Set(
          [...(fromArray ?? []), ...(single ? [single] : [])]
            .filter((v): v is string => typeof v === 'string' && v.trim() !== '')
            .map((s) => s.trim().toUpperCase())
        ),
      ];
      if (!seriesIds || seriesIds.length === 0) {
        throw JobError.invalid('seriesIds is required');
      }
      if (seriesIds.length > 50) throw JobError.invalid('seriesIds must have at most 50 items');
      const endYear = optInteger(input, 'endYear') ?? new Date().getUTCFullYear();
      const startYear = optInteger(input, 'startYear') ?? endYear - 9;
      const body: Record<string, unknown> = {
        seriesid: seriesIds.map((s) => s.trim().toUpperCase()),
        startyear: String(startYear),
        endyear: String(endYear),
      };
      if (env.blsApiKey) body.registrationkey = env.blsApiKey;
      const raw = await fetchJson(fetchImpl, 'https://api.bls.gov/publicAPI/v2/timeseries/data/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body),
        signal: ctx.signal,
      });
      const record = isRecord(raw) ? raw : {};
      const results = isRecord(record.Results) ? record.Results : {};
      const seriesList = Array.isArray(results.series) ? results.series : [];
      if (seriesList.length === 0) {
        const message = Array.isArray(record.message) ? record.message.join(' ') : '';
        throw JobError.upstream(`BLS query failed${message ? `: ${message}` : ''}`);
      }
      return {
        series: seriesList
          .filter((s): s is Record<string, unknown> => isRecord(s))
          .map((s) => {
            const data = Array.isArray(s.data) ? s.data : [];
            const points = data
              .filter((d): d is Record<string, unknown> => isRecord(d))
              .map((d) => ({
                year: toNum(d.year) ?? 0,
                period: typeof d.period === 'string' ? d.period : '',
                periodName: typeof d.periodName === 'string' ? d.periodName : '',
                value: toNum(d.value) ?? null,
              }))
              .sort((a, b) => `${a.year}-${a.period}`.localeCompare(`${b.year}-${b.period}`));
            return {
              seriesId: typeof s.seriesID === 'string' ? s.seriesID : '',
              data: points,
            };
          }),
      };
    },
  };


  const CFTC_DATASETS = {
    disaggregated: '72hh-3qpy',
    financial: '6dca-aqww',
  } as const;

  const cftcCot: JobDefinition = {
    id: 'macro.cftcCot',
    name: 'CFTC COT 포지션',
    description:
      'CFTC 커밋먼트오브트레이더스 최신 보고서를 가져옵니다. disaggregated(생산자·스왑·머니매니저 등)와 financial(상업·비상업) 보고서를 고를 수 있고, commodity 부분 문자열로 거릅니다. 키(CFTC_API_KEY_ID/SECRET Basic 인증 또는 CFTC_API_KEY 앱 토큰)가 있으면 서버 env가 자동으로 붙습니다.',
    version: 1,
    inputSchema: objSchema({
      reportType: {
        type: 'string',
        enum: ['disaggregated', 'financial'],
        description: 'disaggregated(기본) | financial',
      },
      commodity: strProp('상품명 부분 문자열 (예: GOLD, CRUDE OIL). 대소문자를 가리지 않아요'),
      limit: { type: 'integer', description: '가져올 행 수 (기본 50, 최대 500)' },
    }),
    outputSchema: objSchema({
      reportType: strProp('보고서 종류'),
      reportDate: strProp('보고일자 YYYY-MM-DD'),
      rows: {
        type: 'array',
        description: '[{market, commodity, openInterest, ...포지션}] 상품명순',
      },
    }),
    flow: flowSteps(
      'CFTC 공개보고 조회',
      'publicreporting.cftc.gov/resource/{dataset}',
      '최신 보고일자를 먼저 찾고 그 날짜 행을 SoQL로 가져옵니다. ID+Secret 키가 있으면 Basic 인증으로 붙입니다.'
    ),
    async run(input, ctx) {
      const reportType = optEnum(input, 'reportType', ['disaggregated', 'financial'] as const) ?? 'disaggregated';
      const commodity = optString(input, 'commodity')?.trim();
      const limit = Math.min(500, Math.max(1, optInteger(input, 'limit') ?? 50));
      const dataset = CFTC_DATASETS[reportType];

      const headers: Record<string, string> = {
        'User-Agent': BROWSER_USER_AGENT,
        Accept: 'application/json',
      };
      if (env.cftcApiKeyId && env.cftcApiKeySecret) {
        const encoded = Buffer.from(`${env.cftcApiKeyId}:${env.cftcApiKeySecret}`).toString('base64');
        headers.Authorization = `Basic ${encoded}`;
      }
      if (env.cftcApiKey) headers['X-App-Token'] = env.cftcApiKey;

      const baseUrl = `https://publicreporting.cftc.gov/resource/${dataset}.json`;
      const latestParams = new URLSearchParams();
      latestParams.set('$select', 'report_date_as_yyyy_mm_dd');
      latestParams.set('$order', 'report_date_as_yyyy_mm_dd DESC');
      latestParams.set('$limit', '1');
      const latestRaw = await fetchJson(fetchImpl, `${baseUrl}?${latestParams.toString()}`, {
        headers,
        signal: ctx.signal,
      });
      const latestList = Array.isArray(latestRaw) ? latestRaw : [];
      const latestRow = isRecord(latestList[0]) ? latestList[0] : {};
      const rawDate = typeof latestRow.report_date_as_yyyy_mm_dd === 'string' ? latestRow.report_date_as_yyyy_mm_dd : '';
      const reportDate = rawDate.slice(0, 10);
      if (!reportDate) throw JobError.upstream('CFTC 최신 보고일자를 찾지 못했어요');

      const params = new URLSearchParams();
      const conditions = [`report_date_as_yyyy_mm_dd = '${reportDate}T00:00:00.000'`];
      if (commodity) {
        const escaped = commodity.toUpperCase().replace(/'/g, "''");
        conditions.push(`upper(commodity_name) like '%${escaped}%'`);
      }
      params.set('$where', conditions.join(' AND '));
      params.set('$order', 'commodity_name ASC');
      params.set('$limit', String(limit));
      const raw = await fetchJson(fetchImpl, `${baseUrl}?${params.toString()}`, {
        headers,
        signal: ctx.signal,
      });
      const rawRows = Array.isArray(raw) ? raw : [];

      const rows = rawRows
        .filter((row): row is Record<string, unknown> => isRecord(row))
        .map((row) => {
          const base: Record<string, unknown> = {
            market: typeof row.contract_market_name === 'string' ? row.contract_market_name : undefined,
            commodity: typeof row.commodity_name === 'string' ? row.commodity_name : undefined,
            commodityCode:
              typeof row.cftc_commodity_code === 'string' ? row.cftc_commodity_code.trim() : undefined,
            openInterest: toNum(row.open_interest_all),
          };
          const cleaned = compact<number | string>(Object.entries(base) as Array<[string, number | string | undefined]>);
          const extras: Record<string, number | undefined> =
            reportType === 'disaggregated'
              ? {
                  producerLong: toNum(row.prod_merc_positions_long),
                  producerShort: toNum(row.prod_merc_positions_short),
                  swapLong: toNum(row.swap_positions_long_all),
                  swapShort: toNum(row.swap__positions_short_all),
                  managedMoneyLong: toNum(row.m_money_positions_long_all),
                  managedMoneyShort: toNum(row.m_money_positions_short_all),
                  managedMoneySpread: toNum(row.m_money_positions_spread),
                  otherReportableLong: toNum(row.other_rept_positions_long),
                  otherReportableShort: toNum(row.other_rept_positions_short),
                  totalReportableLong: toNum(row.tot_rept_positions_long_all),
                  totalReportableShort: toNum(row.tot_rept_positions_short),
                  nonReportableLong: toNum(row.nonrept_positions_long_all),
                  nonReportableShort: toNum(row.nonrept_positions_short_all),
                }
              : {
                  nonCommercialLong: toNum(row.noncomm_positions_long_all),
                  nonCommercialShort: toNum(row.noncomm_positions_short_all),
                  commercialLong: toNum(row.comm_positions_long_all),
                  commercialShort: toNum(row.comm_positions_short_all),
                  totalReportableLong: toNum(row.tot_rept_positions_long_all),
                  totalReportableShort: toNum(row.tot_rept_positions_short),
                  nonReportableLong: toNum(row.nonrept_positions_long_all),
                  nonReportableShort: toNum(row.nonrept_positions_short_all),
                };
          return { ...cleaned, ...compact<number>(Object.entries(extras) as Array<[string, number | undefined]>) };
        });

      return { reportType, reportDate, rows };
    },
  };

  const congressBills: JobDefinition = {
    id: 'macro.congressBills',
    name: '미국 의회 법안',
    description:
      'Congress.gov 최신 법안 목록을 가져옵니다. 서버 env CONGRESS_API_KEY가 필요합니다.',
    version: 1,
    inputSchema: objSchema({
      limit: { type: 'integer', description: '가져올 개수 (기본 20, 최대 250)' },
      offset: { type: 'integer', description: '건너뛸 개수 (기본 0)' },
      fromDateTime: strProp('수정 시각 하한 ISO (예: 2024-01-01T00:00:00Z, 날짜만 넣어도 됨)'),
      toDateTime: strProp('수정 시각 상한 ISO (예: 2024-12-31T23:59:59Z, 날짜만 넣으면 그날 끝으로 계산)'),
    }),
    outputSchema: objSchema({
      bills: {
        type: 'array',
        description: '[{number, congress, title, latestAction, latestActionDate, originChamber, updatedAt, url}]',
      },
      total: { type: 'integer', description: '전체 법안 수 (응답 pagination 기준)' },
    }),
    flow: flowSteps(
      'Congress.gov 조회',
      'api.congress.gov/v3/bill',
      '서버 env의 Congress 키로 최신 법안 목록을 가져와 제목·최근 조치로 정리합니다.'
    ),
    async run(input, ctx) {
      if (!env.congressApiKey) {
        throw JobError.configMissing('CONGRESS_API_KEY is required for macro.congressBills (HF Space Secrets에 CONGRESS_API_KEY를 설정하세요)');
      }
      const limit = Math.min(250, Math.max(1, optInteger(input, 'limit') ?? 20));
      const offset = Math.max(0, optInteger(input, 'offset') ?? 0);
      const params = new URLSearchParams({
        api_key: env.congressApiKey,
        format: 'json',
        limit: String(limit),
        offset: String(offset),
      });
      const fromDateTime = optString(input, 'fromDateTime');
      const toDateTime = optString(input, 'toDateTime');
      if (fromDateTime) {
        params.set('fromDateTime', normalizeCongressDateTime(fromDateTime, 'fromDateTime', false));
      }
      if (toDateTime) {
        params.set('toDateTime', normalizeCongressDateTime(toDateTime, 'toDateTime', true));
      }
      const raw = await fetchJson(fetchImpl, `https://api.congress.gov/v3/bill?${params.toString()}`, {
        headers: { Accept: 'application/json' },
        signal: ctx.signal,
      });
      const record = isRecord(raw) ? raw : {};
      const billsRaw = Array.isArray(record.bills) ? record.bills : [];
      const pagination = isRecord(record.pagination) ? record.pagination : {};
      const bills = billsRaw
        .filter((b): b is Record<string, unknown> => isRecord(b))
        .map((b) => {
          const latestAction = isRecord(b.latestAction) ? b.latestAction : {};
          return compact<string | number>([
            ['number', typeof b.number === 'string' ? b.number : undefined],
            ['congress', typeof b.congress === 'number' ? b.congress : undefined],
            ['title', typeof b.title === 'string' ? b.title : undefined],
            ['latestAction', typeof latestAction.text === 'string' ? latestAction.text : undefined],
            [
              'latestActionDate',
              typeof latestAction.actionDate === 'string' ? latestAction.actionDate : undefined,
            ],
            ['originChamber', typeof b.originChamber === 'string' ? b.originChamber : undefined],
            ['introducedDate', typeof b.introducedDate === 'string' ? b.introducedDate : undefined],
            ['updatedAt', typeof b.updateDate === 'string' ? b.updateDate : undefined],
            ['url', typeof b.url === 'string' ? b.url : undefined],
          ]);
        });
      return {
        bills,
        ...(typeof pagination.total === 'number' ? { total: pagination.total } : {}),
      };
    },
  };

  return [
    quote,
    historical,
    financials,
    filings,
    news,
    fredSeries,
    eiaSeries,
    blsSeries,
    cftcCot,
    congressBills,
  ];
}
