import { Buffer } from 'node:buffer';
import { strFromU8, unzipSync } from 'fflate';
import type { ApiGatewayEnv } from '../../config/env.ts';
import { JobError } from '../errors.ts';
import type { JobDefinition, JobFlowStep } from '../types.ts';
import {
  optArray,
  optBoolean,
  optEnum,
  optInteger,
  optString,
  optStringArray,
  reqString,
} from '../validation.ts';

// OpenBB V5 프로바이더 잡. OpenBB 자체는 데이터를 호스팅하지 않고 공개/제3자 API에 연결하므로,
// 여기서는 각 프로바이더가 실제로 호출하는 업스트림 공개 API를 직접 호출해 같은 데이터를 제공한다.
// (Cboe 지연 시세, Deribit 공개 시장 데이터, ECB/OECD SDMX, Kenneth French 팩터, SEC FTS 등)

const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const SEC_USER_AGENT = 'Seedtick Research Hub research@seedtick.local';
const CBOE_HEADERS = {
  'User-Agent': BROWSER_USER_AGENT,
  Referer: 'https://www.cboe.com/',
  Accept: 'application/json',
};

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
const intProp = (description: string): Record<string, unknown> => ({ type: 'integer', description });
const boolProp = (description: string): Record<string, unknown> => ({ type: 'boolean', description });

function flowSteps(
  sourceLabel: string,
  sourceSublabel: string,
  sourceDescription: string
): JobFlowStep[] {
  return [
    {
      id: 'input',
      label: '요청 입력',
      sublabel: 'POST /jobs/{id}/execute',
      kind: 'client',
      description: '프로바이더별 파라미터(심볼/시리즈/기간 등)를 넘깁니다.',
    },
    {
      id: 'prepare',
      label: '요청 준비',
      sublabel: '업스트림 경로 구성',
      kind: 'process',
      description: '프로바이더 공개 API 경로와 쿼리를 구성합니다.',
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
      description: '프로바이더 응답을 공통 필드로 정리합니다.',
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
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function toNum(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value !== 'string') return undefined;
  const cleaned = value.trim().replace(/,/g, '');
  if (!cleaned || cleaned === '-' || cleaned === '--') return undefined;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function compact<T>(entries: Array<[string, T | undefined]>): Record<string, T> {
  const out: Record<string, T> = {};
  for (const [key, value] of entries) {
    if (value !== undefined) out[key] = value;
  }
  return out;
}

async function fetchJson(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit
): Promise<unknown> {
  const response = await fetchImpl(url, init);
  const text = await response.text();
  let json: unknown;
  try {
    json = text ? (JSON.parse(text) as unknown) : undefined;
  } catch {
    json = undefined;
  }
  if (response.status < 200 || response.status >= 300) {
    throw JobError.upstream(`GET ${new URL(url).hostname} failed (${response.status})`, response.status, {
      body: typeof json === 'object' && json !== null ? json : text.slice(0, 500),
    });
  }
  return json;
}

function dateOnly(value: string, field: string): string {
  const trimmed = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    throw JobError.invalid(`${field} must be YYYY-MM-DD`);
  }
  return trimmed;
}

const CFTC_DATASETS = {
  disaggregated: '72hh-3qpy',
  financial: '6dca-aqww',
} as const;

export function createOpenbbJobs(
  env: ApiGatewayEnv,
  fetchImpl: typeof fetch
): JobDefinition[] {
  const cboeHistorical: JobDefinition = {
    id: 'cboe.historical',
    name: 'Cboe 주식·지수 히스토리',
    description:
      'Cboe 지연 시세 차트의 일별 OHLCV를 가져옵니다. 주식은 티커(AAPL), 지수는 언더스코어 포함 심볼(_SPX, _VIX)을 넣습니다.',
    version: 1,
    inputSchema: objSchema({
      symbol: strProp('심볼 (예: AAPL, _SPX, _VIX)'),
      from: strProp('시작일 YYYY-MM-DD (선택)'),
      to: strProp('종료일 YYYY-MM-DD (선택)'),
      limit: intProp('최근 N개 행만 반환 (기본 500, 최대 5000)'),
    }),
    outputSchema: objSchema({
      symbol: strProp('심볼'),
      timestamp: strProp('업스트림 응답 시각'),
      bars: {
        type: 'array',
        description: '[{date, open, high, low, close, volume}] 날짜 오름차순',
      },
    }),
    flow: flowSteps('Cboe 지연 시세', 'cdn.cboe.com delayed_quotes', 'Cboe 지연 차트 API에서 일별 OHLCV를 가져옵니다.'),
    async run(input, ctx) {
      const symbol = reqString(input, 'symbol').trim().toUpperCase();
      const from = optString(input, 'from');
      const to = optString(input, 'to');
      const fromDate = from ? dateOnly(from, 'from') : undefined;
      const toDate = to ? dateOnly(to, 'to') : undefined;
      const limit = Math.min(5000, Math.max(1, optInteger(input, 'limit') ?? 500));
      const raw = await fetchJson(
        fetchImpl,
        `https://cdn.cboe.com/api/global/delayed_quotes/charts/historical/${encodeURIComponent(symbol)}.json`,
        { headers: CBOE_HEADERS, signal: ctx.signal }
      );
      const record = isRecord(raw) ? raw : {};
      const data = Array.isArray(record.data) ? record.data : [];
      let bars = data
        .filter((b): b is Record<string, unknown> => isRecord(b))
        .map((b) =>
          compact<string | number>([
            ['date', typeof b.date === 'string' ? b.date : undefined],
            ['open', toNum(b.open)],
            ['high', toNum(b.high)],
            ['low', toNum(b.low)],
            ['close', toNum(b.close)],
            ['volume', toNum(b.volume)],
          ])
        )
        .filter((b) => b.date !== undefined)
        .sort((a, b) => String(a.date).localeCompare(String(b.date)));
      if (fromDate) bars = bars.filter((b) => String(b.date) >= fromDate);
      if (toDate) bars = bars.filter((b) => String(b.date) <= toDate);
      if (bars.length > limit) bars = bars.slice(-limit);
      return {
        symbol,
        ...(typeof record.timestamp === 'string' ? { timestamp: record.timestamp } : {}),
        bars,
      };
    },
  };

  const cboeOptionsChains: JobDefinition = {
    id: 'cboe.optionsChains',
    name: 'Cboe 옵션체인',
    description:
      'Cboe 지연 옵션 시세(전 종목/지수)를 가져옵니다. 지수는 언더스코어 포함 심볼(_SPX), 주식은 티커(AAPL)를 넣습니다.',
    version: 1,
    inputSchema: objSchema({
      symbol: strProp('언더라잉 심볼 (예: _SPX, AAPL)'),
      limit: intProp('반환할 옵션 수 (기본 200, 최대 2000)'),
    }),
    outputSchema: objSchema({
      symbol: strProp('심볼'),
      timestamp: strProp('업스트림 응답 시각'),
      options: {
        type: 'array',
        description: '[{option, bid, ask, iv, delta, gamma, theta, vega, rho, openInterest, volume, lastTradePrice}]',
      },
    }),
    flow: flowSteps('Cboe 지연 옵션', 'cdn.cboe.com delayed_quotes/options', 'Cboe 지연 옵션 API에서 옵션체인 스냅샷을 가져옵니다.'),
    async run(input, ctx) {
      const symbol = reqString(input, 'symbol').trim().toUpperCase();
      const limit = Math.min(2000, Math.max(1, optInteger(input, 'limit') ?? 200));
      const raw = await fetchJson(
        fetchImpl,
        `https://cdn.cboe.com/api/global/delayed_quotes/options/${encodeURIComponent(symbol)}.json`,
        { headers: CBOE_HEADERS, signal: ctx.signal }
      );
      const record = isRecord(raw) ? raw : {};
      const data = isRecord(record.data) ? record.data : {};
      const list = Array.isArray(data.options) ? data.options : [];
      const options = list
        .filter((o): o is Record<string, unknown> => isRecord(o))
        .slice(0, limit)
        .map((o) =>
          compact<string | number>([
            ['option', typeof o.option === 'string' ? o.option : undefined],
            ['bid', toNum(o.bid)],
            ['ask', toNum(o.ask)],
            ['bidSize', toNum(o.bid_size)],
            ['askSize', toNum(o.ask_size)],
            ['iv', toNum(o.iv)],
            ['openInterest', toNum(o.open_interest)],
            ['volume', toNum(o.volume)],
            ['delta', toNum(o.delta)],
            ['gamma', toNum(o.gamma)],
            ['vega', toNum(o.vega)],
            ['theta', toNum(o.theta)],
            ['rho', toNum(o.rho)],
            ['theo', toNum(o.theo)],
            ['lastTradePrice', toNum(o.last_trade_price)],
            ['lastTradeTime', typeof o.last_trade_time === 'string' ? o.last_trade_time : undefined],
          ])
        );
      return {
        symbol,
        ...(typeof record.timestamp === 'string' ? { timestamp: record.timestamp } : {}),
        options,
      };
    },
  };

  async function deribitCall(
    method: string,
    params: Record<string, string>,
    signal?: AbortSignal
  ): Promise<unknown> {
    const url = `https://www.deribit.com/api/v2/public/${method}?${new URLSearchParams(params).toString()}`;
    const raw = await fetchJson(fetchImpl, url, {
      headers: { Accept: 'application/json' },
      signal,
    });
    const record = isRecord(raw) ? raw : {};
    if (isRecord(record.error)) {
      throw JobError.upstream(
        `Deribit ${method} failed: ${String(record.error.message ?? 'unknown error')}`
      );
    }
    return record.result;
  }

  const deribitInstruments: JobDefinition = {
    id: 'deribit.instruments',
    name: 'Deribit 거래 상품',
    description: 'Deribit 공개 API의 거래 상품 목록(선물/옵션/현물)을 가져옵니다. 인증이 필요 없습니다.',
    version: 1,
    inputSchema: objSchema({
      currency: strProp('통화 (기본 BTC)'),
      kind: { type: 'string', enum: ['future', 'option', 'spot', 'future_combo'], description: '종류 (기본 future)' },
      expired: boolProp('만료 상품 포함 여부 (기본 false)'),
    }),
    outputSchema: objSchema({
      currency: strProp('통화'),
      kind: strProp('종류'),
      instruments: {
        type: 'array',
        description: '[{instrumentName, kind, optionType, strike, expirationTimestamp, settlementPeriod, tickSize, contractSize}]',
      },
    }),
    flow: flowSteps('Deribit 공개 API', 'deribit.com/api/v2/public', 'Deribit 공개 instruments API를 호출합니다.'),
    async run(input, ctx) {
      const currency = (optString(input, 'currency') ?? 'BTC').trim().toUpperCase();
      const kind = optEnum(input, 'kind', ['future', 'option', 'spot', 'future_combo'] as const) ?? 'future';
      const expired = optBoolean(input, 'expired') ?? false;
      const result = await deribitCall(
        'get_instruments',
        { currency, kind, expired: String(expired) },
        ctx.signal
      );
      const list = Array.isArray(result) ? result : [];
      const instruments = list
        .filter((i): i is Record<string, unknown> => isRecord(i))
        .map((i) =>
          compact<string | number | boolean>([
            ['instrumentName', typeof i.instrument_name === 'string' ? i.instrument_name : undefined],
            ['kind', typeof i.kind === 'string' ? i.kind : undefined],
            ['optionType', typeof i.option_type === 'string' ? i.option_type : undefined],
            ['strike', toNum(i.strike)],
            ['expirationTimestamp', toNum(i.expiration_timestamp)],
            ['settlementPeriod', typeof i.settlement_period === 'string' ? i.settlement_period : undefined],
            ['tickSize', toNum(i.tick_size)],
            ['contractSize', toNum(i.contract_size)],
            ['isActive', typeof i.is_active === 'boolean' ? i.is_active : undefined],
          ])
        );
      return { currency, kind, instruments };
    },
  };

  const deribitMarketData: JobDefinition = {
    id: 'deribit.marketData',
    name: 'Deribit 시장 데이터',
    description:
      'Deribit 공개 시장 데이터(ticker, 주문장, 최근 거래, 북 요약)를 조회합니다. method에 따라 필요한 파라미터가 다릅니다.',
    version: 1,
    inputSchema: objSchema({
      method: { type: 'string', enum: ['ticker', 'order_book', 'trades', 'book_summary'], description: '조회 방식' },
      instrumentName: strProp('상품명 (ticker/order_book/trades 필수, 예: BTC-PERPETUAL)'),
      currency: strProp('통화 (book_summary 필수, 기본 BTC)'),
      kind: { type: 'string', enum: ['future', 'option'], description: '종류 (book_summary용, 기본 option)' },
      depth: intProp('주문장 깊이 (기본 10, 최대 50)'),
      count: intProp('거래 건수/요약 반환 수 (기본 20, 최대 100)'),
    }, ['method']),
    outputSchema: objSchema({
      method: strProp('조회 방식'),
      result: { type: 'object', description: '방식별 정규화 결과' },
    }),
    flow: flowSteps('Deribit 공개 API', 'deribit.com/api/v2/public', 'Deribit 공개 시장 데이터 API를 호출합니다.'),
    async run(input, ctx) {
      const method = optEnum(input, 'method', ['ticker', 'order_book', 'trades', 'book_summary'] as const);
      if (!method) throw JobError.invalid('method must be one of: ticker, order_book, trades, book_summary');

      if (method === 'book_summary') {
        const currency = (optString(input, 'currency') ?? 'BTC').trim().toUpperCase();
        const kind = optEnum(input, 'kind', ['future', 'option'] as const) ?? 'option';
        const count = Math.min(200, Math.max(1, optInteger(input, 'count') ?? 20));
        const result = await deribitCall('get_book_summary_by_currency', { currency, kind }, ctx.signal);
        const list = Array.isArray(result) ? result : [];
        const summaries = list
          .filter((s): s is Record<string, unknown> => isRecord(s))
          .slice(0, count)
          .map((s) =>
            compact<string | number>([
              ['instrumentName', typeof s.instrument_name === 'string' ? s.instrument_name : undefined],
              ['bidPrice', toNum(s.bid_price)],
              ['askPrice', toNum(s.ask_price)],
              ['last', toNum(s.last)],
              ['mark', toNum(s.mark)],
              ['markIv', toNum(s.mark_iv)],
              ['bidIv', toNum(s.bid_iv)],
              ['askIv', toNum(s.ask_iv)],
              ['underlyingPrice', toNum(s.underlying_price)],
              ['openInterest', toNum(s.open_interest)],
              ['volume', toNum(s.volume)],
              ['high', toNum(s.high)],
              ['low', toNum(s.low)],
            ])
          );
        return { method, result: { currency, kind, summaries } };
      }

      const instrumentName = reqString(input, 'instrumentName').trim().toUpperCase();
      if (method === 'ticker') {
        const result = await deribitCall('ticker', { instrument_name: instrumentName }, ctx.signal);
        const t = isRecord(result) ? result : {};
        return {
          method,
          result: compact<string | number>([
            ['instrumentName', typeof t.instrument_name === 'string' ? t.instrument_name : instrumentName],
            ['lastPrice', toNum(t.last_price)],
            ['markPrice', toNum(t.mark_price)],
            ['indexPrice', toNum(t.index_price)],
            ['underlyingPrice', toNum(t.underlying_price)],
            ['bidPrice', toNum(t.best_bid_price)],
            ['askPrice', toNum(t.best_ask_price)],
            ['bidAmount', toNum(t.best_bid_amount)],
            ['askAmount', toNum(t.best_ask_amount)],
            ['openInterest', toNum(t.open_interest)],
            ['volume', toNum(t.volume)],
            ['high', toNum(t.high)],
            ['low', toNum(t.low)],
            ['timestamp', toNum(t.timestamp)],
          ]),
        };
      }
      if (method === 'order_book') {
        const depth = Math.min(50, Math.max(1, optInteger(input, 'depth') ?? 10));
        const result = await deribitCall(
          'get_order_book',
          { instrument_name: instrumentName, depth: String(depth) },
          ctx.signal
        );
        const book = isRecord(result) ? result : {};
        const side = (v: unknown) =>
          (Array.isArray(v) ? v : [])
            .filter((r): r is unknown[] => Array.isArray(r))
            .slice(0, depth)
            .map((r) => ({ price: toNum(r[0]), amount: toNum(r[1]) }));
        return {
          method,
          result: { instrumentName, timestamp: toNum(book.timestamp), bids: side(book.bids), asks: side(book.asks) },
        };
      }
      const count = Math.min(100, Math.max(1, optInteger(input, 'count') ?? 20));
      const result = await deribitCall(
        'get_last_trades_by_instrument',
        { instrument_name: instrumentName, count: String(count) },
        ctx.signal
      );
      const payload = isRecord(result) ? result : {};
      const tradesRaw = Array.isArray(payload.trades) ? payload.trades : [];
      const trades = tradesRaw
        .filter((t): t is Record<string, unknown> => isRecord(t))
        .map((t) => {
          const ts = toNum(t.timestamp);
          return compact<string | number>([
            ['timestamp', ts !== undefined ? new Date(ts).toISOString() : undefined],
            ['price', toNum(t.price)],
            ['amount', toNum(t.amount)],
            ['direction', typeof t.direction === 'string' ? t.direction : undefined],
            ['tickDirection', typeof t.tick_direction === 'string' ? t.tick_direction : undefined],
          ]);
        });
      return { method, result: { instrumentName, trades, hasMore: payload.has_more === true } };
    },
  };

  const deribitVolatilityIndex: JobDefinition = {
    id: 'deribit.volatilityIndex',
    name: 'Deribit 변동성 지수',
    description: 'Deribit 변동성 지수(DVOL 등) 히스토리를 가져옵니다. 인증이 필요 없습니다.',
    version: 1,
    inputSchema: objSchema({
      currency: strProp('통화 (기본 BTC)'),
      resolution: { type: 'string', enum: ['3600', '7200', '43200', '86400'], description: '해상도 초 단위 (기본 3600)' },
      startDate: strProp('시작일 ISO (기본 7일 전)'),
      endDate: strProp('종료일 ISO (기본 지금)'),
    }),
    outputSchema: objSchema({
      currency: strProp('통화'),
      resolution: intProp('해상도(초)'),
      rows: { type: 'array', description: '[{timestamp, open, high, low, close}]' },
    }),
    flow: flowSteps('Deribit 공개 API', 'deribit.com/api/v2/public', 'Deribit 변동성 지수 API를 호출합니다.'),
    async run(input, ctx) {
      const currency = (optString(input, 'currency') ?? 'BTC').trim().toUpperCase();
      const resolutionRaw =
        typeof input.resolution === 'number' ? String(input.resolution) : optString(input, 'resolution');
      const RESOLUTIONS = ['3600', '7200', '43200', '86400'] as const;
      if (resolutionRaw !== undefined && !(RESOLUTIONS as readonly string[]).includes(resolutionRaw)) {
        throw JobError.invalid('resolution must be one of: 3600, 7200, 43200, 86400');
      }
      const resolution: string = resolutionRaw ?? '3600';
      const endMs = optString(input, 'endDate') ? Date.parse(optString(input, 'endDate') as string) : Date.now();
      const startMs = optString(input, 'startDate')
        ? Date.parse(optString(input, 'startDate') as string)
        : endMs - 7 * 24 * 3600 * 1000;
      if (Number.isNaN(startMs) || Number.isNaN(endMs)) {
        throw JobError.invalid('startDate/endDate must be ISO date strings');
      }
      const result = await deribitCall(
        'get_volatility_index_data',
        {
          currency,
          start_timestamp: String(startMs),
          end_timestamp: String(endMs),
          resolution,
        },
        ctx.signal
      );
      const payload = isRecord(result) ? result : {};
      const rowsRaw = Array.isArray(payload.data) ? payload.data : [];
      const rows = rowsRaw
        .filter((r): r is unknown[] => Array.isArray(r))
        .map((r) => ({
          timestamp: new Date(Number(r[0])).toISOString(),
          open: toNum(r[1]),
          high: toNum(r[2]),
          low: toNum(r[3]),
          close: toNum(r[4]),
        }));
      return { currency, resolution: Number(resolution), rows };
    },
  };

  const sdmxData: JobDefinition = {
    id: 'macro.sdmxData',
    name: 'SDMX 데이터 (ECB)',
    description:
      'ECB SDMX 공개 API에서 데이터플로우의 시계열을 가져옵니다. flowRef와 키는 ECB 데이터플로우 정의를 따릅니다 (예: EXR, D.USD.EUR.SP00.A). OECD는 엔드포인트 패턴이 검증되지 않아 제외했습니다.',
    version: 1,
    inputSchema: objSchema({
      source: { type: 'string', enum: ['ecb'], description: '출처 (기본 ecb)' },
      flowRef: strProp('데이터플로우 참조 (예: EXR)'),
      key: strProp('시계열 키 (기본 전체)'),
      startPeriod: strProp('시작 기간 (예: 2024-01-01)'),
      endPeriod: strProp('종료 기간'),
      limit: intProp('반환 행 수 (기본 500)'),
    }, ['flowRef']),
    outputSchema: objSchema({
      source: strProp('출처'),
      flowRef: strProp('데이터플로우'),
      key: strProp('시계열 키'),
      series: { type: 'array', description: '[{period, value, dimensions}]' },
    }),
    flow: flowSteps('ECB SDMX API', 'data-api.ecb.europa.eu', 'ECB SDMX JSON API를 호출해 관측치를 펼칩니다.'),
    async run(input, ctx) {
      const source = optEnum(input, 'source', ['ecb'] as const) ?? 'ecb';
      const flowRef = reqString(input, 'flowRef');
      const key = optString(input, 'key') ?? (flowRef === 'EXR' ? 'D.USD.EUR.SP00.A' : '.');
      const limit = Math.min(5000, Math.max(1, optInteger(input, 'limit') ?? 500));
      const base =
        source === 'ecb'
          ? 'https://data-api.ecb.europa.eu/service/data'
          : 'https://sdmx.oecd.org/public/rest/data';
      const params = new URLSearchParams({ format: 'jsondata' });
      const startPeriod = optString(input, 'startPeriod');
      const endPeriod = optString(input, 'endPeriod');
      if (startPeriod) params.set('startPeriod', startPeriod);
      if (endPeriod) params.set('endPeriod', endPeriod);
      // SDMX 참조의 콤마/골뱅이/점 구분자는 유지하고 각 세그먼트만 인코딩한다.
      const encodeSdmxPath = (value: string) =>
        value
          .split(/([,:@.])/)
          .map((part) => (/^[,:@.]$/.test(part) ? part : encodeURIComponent(part)))
          .join('');
      const url = `${base}/${encodeSdmxPath(flowRef)}/${encodeSdmxPath(key)}?${params.toString()}`;
      const raw = await fetchJson(fetchImpl, url, {
        headers: { Accept: 'application/vnd.sdmx.data+json' },
        signal: ctx.signal,
      });
      const record = isRecord(raw) ? raw : {};
      const structure = isRecord(record.structure) ? record.structure : {};
      const dimsWrap = isRecord(structure.dimensions) ? structure.dimensions : {};
      const seriesDims = (Array.isArray(dimsWrap.series) ? dimsWrap.series : []) as Array<{
        id?: unknown;
        values?: Array<{ id?: unknown }>;
      }>;
      // ECB는 시간 차원을 dimensions.observation으로 준다.
      const timeRaw = dimsWrap.time ?? dimsWrap.observation;
      const timeValues: unknown[] = Array.isArray(timeRaw)
        ? ((timeRaw[0] as { values?: unknown[] } | undefined)?.values ?? [])
        : isRecord(timeRaw)
          ? Array.isArray(timeRaw.values)
            ? (timeRaw.values as unknown[])
            : isRecord(timeRaw.index)
              ? Object.values(timeRaw.index)
              : []
          : [];
      const dataSets = Array.isArray(record.dataSets) ? record.dataSets : [];
      const first = isRecord(dataSets[0]) ? dataSets[0] : {};
      const seriesObj = isRecord(first.series) ? first.series : {};
      const rows: Array<Record<string, unknown>> = [];
      for (const [seriesKey, seriesVal] of Object.entries(seriesObj)) {
        if (!isRecord(seriesVal) || !isRecord(seriesVal.observations)) continue;
        const indices = seriesKey.split(':').map((s) => Number(s));
        const dimensions: Record<string, string> = {};
        seriesDims.forEach((dim, i) => {
          const dimId = typeof dim.id === 'string' ? dim.id : `dim${i}`;
          const valId = dim.values?.[indices[i]]?.id;
          if (typeof valId === 'string') dimensions[dimId] = valId;
        });
        for (const [timeIdx, obs] of Object.entries(seriesVal.observations)) {
          const timeVal = timeValues[Number(timeIdx)];
          const period =
            typeof timeVal === 'string'
              ? timeVal
              : isRecord(timeVal) && typeof timeVal.id === 'string'
                ? timeVal.id
                : timeIdx;
          rows.push({ period, value: Array.isArray(obs) ? toNum(obs[0]) : undefined, dimensions });
        }
      }
      return { source, flowRef, key, series: rows.slice(0, limit) };
    },
  };

  const famafrenchFactors: JobDefinition = {
    id: 'famafrench.factors',
    name: 'Fama-French 팩터',
    description:
      'Kenneth French Data Library의 Fama-French 팩터(Mkt-RF, SMB, HML, RMW, CMA, RF)를 가져옵니다.',
    version: 1,
    inputSchema: objSchema({
      frequency: { type: 'string', enum: ['daily', 'monthly'], description: '주기 (기본 daily)' },
      startDate: strProp('시작일 YYYY-MM-DD (선택)'),
      endDate: strProp('종료일 YYYY-MM-DD (선택)'),
      limit: intProp('행 개수 제한 (시작/종료일 지정 시 처음 N개, 아니면 마지막 N개 · 기본 500)'),
    }),
    outputSchema: objSchema({
      frequency: strProp('주기'),
      rows: {
        type: 'array',
        description: '[{date, marketRiskPremium, smb, hml, rmw, cma, momentum, riskFreeRate}] 퍼센트 단위',
      },
    }),
    flow: flowSteps('Kenneth French Library', 'mba.tuck.dartmouth.edu CSV', '팩터 CSV(zip)를 받아 파싱합니다.'),
    async run(input, ctx) {
      const frequency = optEnum(input, 'frequency', ['daily', 'monthly'] as const) ?? 'daily';
      const startDate = optString(input, 'startDate');
      const endDate = optString(input, 'endDate');
      const limit = Math.min(20000, Math.max(1, optInteger(input, 'limit') ?? 500));
      // 공식 경로는 ken.french(점) 아래이고, 월간 파일명에는 _monthly가 없다.
      const zipName =
        frequency === 'daily'
          ? 'F-F_Research_Data_Factors_daily_CSV.zip'
          : 'F-F_Research_Data_Factors_CSV.zip';
      const url = `https://mba.tuck.dartmouth.edu/pages/faculty/ken.french/ftp/${zipName}`;
      const response = await fetchImpl(url, {
        headers: {
          'User-Agent': BROWSER_USER_AGENT,
          Referer: 'https://mba.tuck.dartmouth.edu/pages/faculty/ken.french/data_library.html',
        },
        signal: ctx.signal,
      });
      if (response.status < 200 || response.status >= 300) {
        throw JobError.upstream(`GET mba.tuck.dartmouth.edu failed (${response.status})`, response.status);
      }
      const files = unzipSync(new Uint8Array(await response.arrayBuffer()));
      const fileName =
        Object.keys(files).find((n) => n.toLowerCase().includes('factors')) ?? Object.keys(files)[0];
      if (!fileName) throw JobError.upstream('Fama-French CSV 파일을 찾지 못했어요');
      const text = strFromU8(files[fileName]);
      const lines = text.split(/\r?\n/);
      const headerIdx = lines.findIndex((l) => l.includes('Mkt-RF'));
      if (headerIdx < 0) throw JobError.upstream('Fama-French CSV 형식을 해석하지 못했어요');
      const headers = lines[headerIdx].split(',').map((h) => h.trim());
      const keyMap: Record<string, string> = {
        'Mkt-RF': 'marketRiskPremium',
        SMB: 'smb',
        HML: 'hml',
        RMW: 'rmw',
        CMA: 'cma',
        Mom: 'momentum',
        RF: 'riskFreeRate',
      };
      const rows: Array<Record<string, unknown>> = [];
      for (let i = headerIdx + 1; i < lines.length; i++) {
        const line = lines[i].trim();
        if (!line) break;
        const cells = line.split(',').map((c) => c.trim());
        const rawDate = cells[0] ?? '';
        let date: string | undefined;
        if (/^\d{8}$/.test(rawDate)) {
          date = `${rawDate.slice(0, 4)}-${rawDate.slice(4, 6)}-${rawDate.slice(6, 8)}`;
        } else if (/^\d{6}$/.test(rawDate)) {
          date = `${rawDate.slice(0, 4)}-${rawDate.slice(4, 6)}`;
        } else {
          continue;
        }
        const row: Record<string, unknown> = { date };
        // 헤더 행이 날짜 열 이름 없이 팩터명으로 시작하면 데이터 행보다 한 칸 앞에 있다.
        const offset = headers[0] && keyMap[headers[0]] ? 1 : 0;
        headers.forEach((h, idx) => {
          const mapped = keyMap[h];
          if (!mapped) return;
          const v = toNum(cells[idx + offset]);
          if (v !== undefined) row[mapped] = v;
        });
        rows.push(row);
      }
      let filtered = rows;
      // 월간 행의 날짜는 YYYY-MM 형식이므로 YYYY-MM-DD 경계와 비교할 때 01일을 붙인다.
      const dateKey = (value: unknown): string => {
        const s = String(value);
        return s.length === 7 ? `${s}-01` : s;
      };
      if (startDate) filtered = filtered.filter((r) => dateKey(r.date) >= dateOnly(startDate, 'startDate'));
      if (endDate) filtered = filtered.filter((r) => dateKey(r.date) <= dateOnly(endDate, 'endDate'));
      // 시작/종료일을 직접 지정했으면 처음부터 N개, 아니면 최신 N개를 돌려준다.
      filtered = startDate || endDate ? filtered.slice(0, limit) : filtered.slice(-limit);
      return { frequency, rows: filtered };
    },
  };

  const fredSearch: JobDefinition = {
    id: 'macro.fredSearch',
    name: 'FRED 시리즈 검색',
    description: 'FRED 시리즈를 키워드로 검색해 시리즈 ID·제목·단위·주기를 찾습니다. 서버 env FRED_API_KEY가 필요합니다.',
    version: 1,
    inputSchema: objSchema({
      query: strProp('검색어 (예: unemployment)'),
      limit: intProp('개수 (기본 20, 최대 100)'),
      offset: intProp('건너뛸 개수 (기본 0)'),
    }, ['query']),
    outputSchema: objSchema({
      series: {
        type: 'array',
        description: '[{seriesId, title, units, frequency, observationStart, lastUpdated, popularity}]',
      },
      total: intProp('검색 결과 수'),
    }),
    flow: flowSteps('FRED API', 'api.stlouisfed.org/fred/series/search', 'FRED 시리즈 검색 API를 호출합니다.'),
    async run(input, ctx) {
      if (!env.fredApiKey) {
        throw JobError.configMissing('FRED_API_KEY is required for macro.fredSearch (HF Space Secrets에 FRED_API_KEY를 설정하세요)');
      }
      const query = reqString(input, 'query');
      const limit = Math.min(100, Math.max(1, optInteger(input, 'limit') ?? 20));
      const offset = Math.max(0, optInteger(input, 'offset') ?? 0);
      const params = new URLSearchParams({
        api_key: env.fredApiKey,
        search_text: query,
        order_by: 'popularity',
        sort_order: 'desc',
        limit: String(limit),
        offset: String(offset),
        file_type: 'json',
      });
      const raw = await fetchJson(
        fetchImpl,
        `https://api.stlouisfed.org/fred/series/search?${params.toString()}`,
        { headers: { Accept: 'application/json' }, signal: ctx.signal }
      );
      const record = isRecord(raw) ? raw : {};
      const list = Array.isArray(record.seriess) ? record.seriess : [];
      const series = list
        .filter((s): s is Record<string, unknown> => isRecord(s))
        .map((s) =>
          compact<string | number>([
            ['seriesId', typeof s.id === 'string' ? s.id : undefined],
            ['title', typeof s.title === 'string' ? s.title : undefined],
            ['units', typeof s.units === 'string' ? s.units : undefined],
            ['frequency', typeof s.frequency === 'string' ? s.frequency : undefined],
            ['observationStart', typeof s.observation_start === 'string' ? s.observation_start : undefined],
            ['lastUpdated', typeof s.last_updated === 'string' ? s.last_updated : undefined],
            ['popularity', toNum(s.popularity)],
          ])
        );
      return {
        series,
        ...(typeof record.count === 'number' ? { total: record.count } : {}),
      };
    },
  };

  const eiaRoutes: JobDefinition = {
    id: 'macro.eiaRoutes',
    name: 'EIA v2 카테고리 경로',
    description: 'EIA API v2의 카테고리(route) 목록을 가져옵니다. 서버 env EIA_API_KEY가 필요합니다.',
    version: 1,
    inputSchema: objSchema({}),
    outputSchema: objSchema({
      routes: { type: 'array', description: 'EIA v2 route 목록 (원본 객체)' },
    }),
    flow: flowSteps('EIA API v2', 'api.eia.gov/v2', 'EIA v2 루트 경로 목록을 호출합니다.'),
    async run(_input, ctx) {
      if (!env.eiaApiKey) {
        throw JobError.configMissing('EIA_API_KEY is required for macro.eiaRoutes (HF Space Secrets에 EIA_API_KEY를 설정하세요)');
      }
      const params = new URLSearchParams({ api_key: env.eiaApiKey });
      const raw = await fetchJson(fetchImpl, `https://api.eia.gov/v2/?${params.toString()}`, {
        headers: { Accept: 'application/json' },
        signal: ctx.signal,
      });
      const record = isRecord(raw) ? raw : {};
      return { routes: Array.isArray(record.routes) ? record.routes : [] };
    },
  };

  const cftcCotHistory: JobDefinition = {
    id: 'macro.cftcCotHistory',
    name: 'CFTC COT 히스토리',
    description:
      'CFTC 최신 보고서가 아닌 기간을 지정해 COT 포지션을 조회합니다. disaggregated/financial 보고서와 상품 부분 문자열 필터를 지원합니다.',
    version: 1,
    inputSchema: objSchema({
      reportType: { type: 'string', enum: ['disaggregated', 'financial'], description: '보고서 종류 (기본 disaggregated)' },
      commodity: strProp('상품명 부분 문자열 (선택)'),
      startDate: strProp('시작일 YYYY-MM-DD (기본 종료 180일 전)'),
      endDate: strProp('종료일 YYYY-MM-DD (기본 오늘)'),
      limit: intProp('가져올 행 수 (기본 500, 최대 5000)'),
    }),
    outputSchema: objSchema({
      reportType: strProp('보고서 종류'),
      rows: {
        type: 'array',
        description: '[{reportDate, market, commodity, openInterest, ...포지션}] 보고일 내림차순',
      },
    }),
    flow: flowSteps('CFTC 공개보고 조회', 'publicreporting.cftc.gov/resource/{dataset}', '기간 조건으로 COT 행을 조회합니다.'),
    async run(input, ctx) {
      const reportType = optEnum(input, 'reportType', ['disaggregated', 'financial'] as const) ?? 'disaggregated';
      const commodity = optString(input, 'commodity')?.trim();
      const limit = Math.min(5000, Math.max(1, optInteger(input, 'limit') ?? 500));
      const endDateRaw = optString(input, 'endDate') ?? new Date().toISOString().slice(0, 10);
      const endDate = dateOnly(endDateRaw, 'endDate');
      const startDefault = new Date(`${endDate}T00:00:00Z`);
      startDefault.setUTCDate(startDefault.getUTCDate() - 180);
      const startDate = optString(input, 'startDate')
        ? dateOnly(optString(input, 'startDate') as string, 'startDate')
        : startDefault.toISOString().slice(0, 10);

      const headers: Record<string, string> = {
        'User-Agent': BROWSER_USER_AGENT,
        Accept: 'application/json',
      };
      if (env.cftcApiKeyId && env.cftcApiKeySecret) {
        const encoded = Buffer.from(`${env.cftcApiKeyId}:${env.cftcApiKeySecret}`).toString('base64');
        headers.Authorization = `Basic ${encoded}`;
      }
      if (env.cftcApiKey) headers['X-App-Token'] = env.cftcApiKey;

      const conditions = [
        `report_date_as_yyyy_mm_dd >= '${startDate}T00:00:00.000'`,
        `report_date_as_yyyy_mm_dd <= '${endDate}T00:00:00.000'`,
      ];
      if (commodity) {
        const escaped = commodity.toUpperCase().replace(/'/g, "''");
        conditions.push(`upper(commodity_name) like '%${escaped}%'`);
      }
      const params = new URLSearchParams();
      params.set('$where', conditions.join(' AND '));
      params.set('$order', 'report_date_as_yyyy_mm_dd DESC, commodity_name ASC');
      params.set('$limit', String(limit));
      const raw = await fetchJson(
        fetchImpl,
        `https://publicreporting.cftc.gov/resource/${CFTC_DATASETS[reportType]}.json?${params.toString()}`,
        { headers, signal: ctx.signal }
      );
      const rawRows = Array.isArray(raw) ? raw : [];
      const rows = rawRows
        .filter((row): row is Record<string, unknown> => isRecord(row))
        .map((row) => {
          const reportDate =
            typeof row.report_date_as_yyyy_mm_dd === 'string'
              ? row.report_date_as_yyyy_mm_dd.slice(0, 10)
              : undefined;
          const base: Record<string, unknown> = {
            reportDate,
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
      return { reportType, rows };
    },
  };

  const secFullTextSearch: JobDefinition = {
    id: 'sec.fullTextSearch',
    name: 'SEC 전체문서 검색',
    description:
      'SEC EDGAR 전체문서 검색(FTS)으로 공시 본문에서 키워드를 찾습니다. 양식·기간 필터와 페이지네이션을 지원합니다.',
    version: 1,
    inputSchema: objSchema({
      query: strProp('검색어 (본문 키워드, 따옴표 구문검색 가능)'),
      forms: { type: 'array', items: { type: 'string' }, description: '양식 필터 목록 (예: ["10-K","8-K"])' },
      startDate: strProp('제출 시작일 YYYY-MM-DD (종료일과 함께)'),
      endDate: strProp('제출 종료일 YYYY-MM-DD'),
      limit: intProp('개수 (기본 10, 최대 100)'),
      offset: intProp('건너뛸 개수 (기본 0)'),
    }, ['query']),
    outputSchema: objSchema({
      total: intProp('검색 결과 수'),
      hits: {
        type: 'array',
        description: '[{form, fileDate, accessionNumber, displayNames, periodEnding, url}]',
      },
    }),
    flow: flowSteps('SEC EDGAR FTS', 'efts.sec.gov/LATEST/search-index', 'EDGAR 전체문서 검색 API를 호출합니다.'),
    async run(input, ctx) {
      const query = reqString(input, 'query');
      const limit = Math.min(100, Math.max(1, optInteger(input, 'limit') ?? 10));
      const offset = Math.max(0, optInteger(input, 'offset') ?? 0);
      const forms = optStringArray(input, 'forms');
      const startDate = optString(input, 'startDate');
      const endDate = optString(input, 'endDate');
      const params = new URLSearchParams({ q: query, from: String(offset), size: String(limit) });
      if (startDate && endDate) {
        params.set('dateRange', 'custom');
        params.set('startdt', dateOnly(startDate, 'startDate'));
        params.set('enddt', dateOnly(endDate, 'endDate'));
      } else {
        params.set('dateRange', 'all');
      }
      if (forms && forms.length > 0) params.set('forms', forms.join(','));
      const searchUrl = `https://efts.sec.gov/LATEST/search-index?${params.toString()}`;
      // SEC FTS는 같은 요청에도 간헐적으로 500을 반환하므로 5xx만 짧게 재시도한다.
      let raw: unknown;
      for (let attempt = 1; ; attempt++) {
        try {
          raw = await fetchJson(fetchImpl, searchUrl, {
            headers: { 'User-Agent': SEC_USER_AGENT, Accept: 'application/json' },
            signal: ctx.signal,
          });
          break;
        } catch (err) {
          if (ctx.signal?.aborted) throw err;
          const status =
            err instanceof JobError && isRecord(err.details) ? err.details.upstreamStatus : undefined;
          if (attempt >= 3 || typeof status !== 'number' || status < 500) throw err;
          await new Promise((resolve) => setTimeout(resolve, 250 * attempt));
        }
      }
      const record = isRecord(raw) ? raw : {};
      const hitsWrap = isRecord(record.hits) ? record.hits : {};
      const totalVal = hitsWrap.total;
      const total = isRecord(totalVal) && typeof totalVal.value === 'number' ? totalVal.value : undefined;
      const hitList = Array.isArray(hitsWrap.hits) ? hitsWrap.hits : [];
      const hits = hitList
        .filter((h): h is Record<string, unknown> => isRecord(h))
        .map((h) => {
          const src = isRecord(h._source) ? h._source : {};
          const ciks = Array.isArray(src.ciks) ? src.ciks : [];
          const cik = typeof ciks[0] === 'string' || typeof ciks[0] === 'number' ? String(ciks[0]) : undefined;
          const adsh = typeof src.adsh === 'string' ? src.adsh : undefined;
          const names = Array.isArray(src.display_names)
            ? src.display_names.filter((n): n is string => typeof n === 'string')
            : [];
          return compact<string>([
            ['form', typeof src.form === 'string' ? src.form : undefined],
            ['fileDate', typeof src.file_date === 'string' ? src.file_date : undefined],
            ['accessionNumber', adsh],
            ['displayNames', names.length > 0 ? names.join(', ') : undefined],
            ['periodEnding', typeof src.period_ending === 'string' ? src.period_ending : undefined],
            [
              'url',
              cik && adsh
                ? `https://www.sec.gov/Archives/edgar/data/${cik.replace(/^0+/, '')}/${adsh.replace(/-/g, '')}/${adsh}-index.html`
                : undefined,
            ],
          ]);
        });
      // 업스트림이 size를 무시하는 경우가 있어 클라이언트에서도 자른다.
      return { ...(total !== undefined ? { total } : {}), hits: hits.slice(0, limit) };
    },
  };

  const congressMembers: JobDefinition = {
    id: 'congress.members',
    name: '미국 의원 목록',
    description: 'Congress.gov API의 현역/역대 의원 목록을 가져옵니다. 서버 env CONGRESS_API_KEY가 필요합니다.',
    version: 1,
    inputSchema: objSchema({
      limit: intProp('개수 (기본 20, 최대 250)'),
      offset: intProp('건너뛸 개수 (기본 0)'),
    }),
    outputSchema: objSchema({
      members: {
        type: 'array',
        description: '[{bioguideId, name, party, state, district, imageUrl, url}]',
      },
      total: intProp('전체 의원 수'),
    }),
    flow: flowSteps('Congress.gov API', 'api.congress.gov/v3/member', 'Congress 의원 목록 API를 호출합니다.'),
    async run(input, ctx) {
      if (!env.congressApiKey) {
        throw JobError.configMissing('CONGRESS_API_KEY is required for congress.members (HF Space Secrets에 CONGRESS_API_KEY를 설정하세요)');
      }
      const limit = Math.min(250, Math.max(1, optInteger(input, 'limit') ?? 20));
      const offset = Math.max(0, optInteger(input, 'offset') ?? 0);
      const params = new URLSearchParams({
        api_key: env.congressApiKey,
        format: 'json',
        limit: String(limit),
        offset: String(offset),
      });
      const raw = await fetchJson(fetchImpl, `https://api.congress.gov/v3/member?${params.toString()}`, {
        headers: { Accept: 'application/json' },
        signal: ctx.signal,
      });
      const record = isRecord(raw) ? raw : {};
      const list = Array.isArray(record.members) ? record.members : [];
      const members = list
        .filter((m): m is Record<string, unknown> => isRecord(m))
        .map((m) => {
          const depiction = isRecord(m.depiction) ? m.depiction : {};
          return compact<string | number>([
            ['bioguideId', typeof m.bioguideId === 'string' ? m.bioguideId : undefined],
            ['name', typeof m.name === 'string' ? m.name : undefined],
            ['party', typeof m.partyName === 'string' ? m.partyName : typeof m.party === 'string' ? m.party : undefined],
            ['state', typeof m.state === 'string' ? m.state : undefined],
            ['district', toNum(m.district)],
            ['imageUrl', typeof depiction.imageUrl === 'string' ? depiction.imageUrl : undefined],
            ['url', typeof m.url === 'string' ? m.url : undefined],
          ]);
        });
      const pagination = isRecord(record.pagination) ? record.pagination : {};
      return {
        members,
        ...(typeof pagination.total === 'number' ? { total: pagination.total } : {}),
      };
    },
  };

  const congressCommittees: JobDefinition = {
    id: 'congress.committees',
    name: '미국 위원회 목록',
    description: 'Congress.gov API의 위원회 목록을 가져옵니다. 서버 env CONGRESS_API_KEY가 필요합니다.',
    version: 1,
    inputSchema: objSchema({
      limit: intProp('개수 (기본 20, 최대 250)'),
      offset: intProp('건너뛸 개수 (기본 0)'),
    }),
    outputSchema: objSchema({
      committees: {
        type: 'array',
        description: '[{systemCode, name, chamber, type, url}]',
      },
      total: intProp('전체 위원회 수'),
    }),
    flow: flowSteps('Congress.gov API', 'api.congress.gov/v3/committee', 'Congress 위원회 목록 API를 호출합니다.'),
    async run(input, ctx) {
      if (!env.congressApiKey) {
        throw JobError.configMissing('CONGRESS_API_KEY is required for congress.committees (HF Space Secrets에 CONGRESS_API_KEY를 설정하세요)');
      }
      const limit = Math.min(250, Math.max(1, optInteger(input, 'limit') ?? 20));
      const offset = Math.max(0, optInteger(input, 'offset') ?? 0);
      const params = new URLSearchParams({
        api_key: env.congressApiKey,
        format: 'json',
        limit: String(limit),
        offset: String(offset),
      });
      const raw = await fetchJson(fetchImpl, `https://api.congress.gov/v3/committee?${params.toString()}`, {
        headers: { Accept: 'application/json' },
        signal: ctx.signal,
      });
      const record = isRecord(raw) ? raw : {};
      const list = Array.isArray(record.committees) ? record.committees : [];
      const committees = list
        .filter((c): c is Record<string, unknown> => isRecord(c))
        .map((c) =>
          compact<string>([
            ['systemCode', typeof c.systemCode === 'string' ? c.systemCode : undefined],
            ['name', typeof c.name === 'string' ? c.name : undefined],
            ['chamber', typeof c.chamber === 'string' ? c.chamber : undefined],
            ['type', typeof c.committeeTypeCode === 'string' ? c.committeeTypeCode : undefined],
            ['url', typeof c.url === 'string' ? c.url : undefined],
          ])
        );
      const pagination = isRecord(record.pagination) ? record.pagination : {};
      return {
        committees,
        ...(typeof pagination.total === 'number' ? { total: pagination.total } : {}),
      };
    },
  };

  const treasuryFiscalData: JobDefinition = {
    id: 'treasury.fiscalData',
    name: '미국 재무 FiscalData',
    description:
      '미 재무부 FiscalData API의 공개 데이터셋(국가부채, 평균금리)을 조회합니다. 키가 필요 없습니다.',
    version: 1,
    inputSchema: objSchema({
      endpoint: { type: 'string', enum: ['debt_to_penny', 'avg_interest_rates'], description: '데이터셋' },
      startDate: strProp('기준일 하한 YYYY-MM-DD (선택)'),
      endDate: strProp('기준일 상한 YYYY-MM-DD (선택)'),
      limit: intProp('개수 (기본 100, 최대 500)'),
    }, ['endpoint']),
    outputSchema: objSchema({
      endpoint: strProp('엔드포인트'),
      rows: { type: 'array', description: 'FiscalData 원본 행' },
    }),
    flow: flowSteps('FiscalData API', 'api.fiscaldata.treasury.gov', '미 재무부 FiscalData 공개 API를 호출합니다.'),
    async run(input, ctx) {
      const endpoint = optEnum(input, 'endpoint', ['debt_to_penny', 'avg_interest_rates'] as const);
      if (!endpoint) throw JobError.invalid('endpoint must be one of: debt_to_penny, avg_interest_rates');
      const limit = Math.min(500, Math.max(1, optInteger(input, 'limit') ?? 100));
      const params = new URLSearchParams({
        'page[size]': String(limit),
        'page[number]': '1',
        sort: '-record_date',
      });
      const filters: string[] = [];
      const startDate = optString(input, 'startDate');
      const endDate = optString(input, 'endDate');
      if (startDate) filters.push(`record_date:gte:${dateOnly(startDate, 'startDate')}`);
      if (endDate) filters.push(`record_date:lte:${dateOnly(endDate, 'endDate')}`);
      if (filters.length > 0) params.set('filter', filters.join(','));
      const raw = await fetchJson(
        fetchImpl,
        `https://api.fiscaldata.treasury.gov/services/api/fiscal_service/v2/accounting/od/${endpoint}?${params.toString()}`,
        { headers: { Accept: 'application/json' }, signal: ctx.signal }
      );
      const record = isRecord(raw) ? raw : {};
      return { endpoint, rows: Array.isArray(record.data) ? record.data : [] };
    },
  };

  const usdaQuickStats: JobDefinition = {
    id: 'usda.quickStats',
    name: 'USDA QuickStats',
    description:
      'USDA NASS QuickStats API로 농업 통계를 조회합니다. 서버 env USDA_API_KEY가 필요합니다.',
    version: 1,
    inputSchema: objSchema({
      commodityDesc: strProp('품목 설명 (예: CORN)'),
      statisticCatDesc: strProp('통계 분류 (예: YIELD, PRODUCTION)'),
      stateName: strProp('주 이름 (예: IOWA)'),
      sectorDesc: strProp('섹터 (기본 CROPS)'),
      aggLevelDesc: strProp('집계 수준 (예: STATE, NATIONAL)'),
      startYear: intProp('시작 연도 (year 미지정 시)'),
      endYear: intProp('종료 연도 (year 미지정 시)'),
      year: intProp('단일 연도 (주면 시작/종료 연도보다 우선)'),
      limit: intProp('반환 행 수 (기본 100, 최대 500)'),
    }),
    outputSchema: objSchema({
      rows: {
        type: 'array',
        description: '[{year, commodity_desc, statisticcat_desc, unit_desc, state_name, agg_level_desc, value}]',
      },
    }),
    flow: flowSteps('USDA QuickStats', 'quickstats.nass.usda.gov/api', 'QuickStats API를 호출합니다.'),
    async run(input, ctx) {
      if (!env.usdaApiKey) {
        throw JobError.configMissing('USDA_API_KEY is required for usda.quickStats (HF Space Secrets에 USDA_API_KEY를 설정하세요)');
      }
      const limit = Math.min(500, Math.max(1, optInteger(input, 'limit') ?? 100));
      const params = new URLSearchParams({
        key: env.usdaApiKey,
        source_desc: 'SURVEY',
        sector_desc: optString(input, 'sectorDesc') ?? 'CROPS',
        format: 'JSON',
      });
      const put = (param: string, value: string | undefined) => {
        if (value) params.set(param, value);
      };
      put('commodity_desc', optString(input, 'commodityDesc'));
      put('statisticcat_desc', optString(input, 'statisticCatDesc'));
      put('state_name', optString(input, 'stateName'));
      put('agg_level_desc', optString(input, 'aggLevelDesc'));
      const year = optInteger(input, 'year');
      if (year !== undefined) {
        // 단일 연도를 주면 기간 필터보다 우선한다 (셋 다 채운 폼 예시와 충돌하지 않게).
        params.set('year', String(year));
      } else {
        const startYear = optInteger(input, 'startYear');
        if (startYear !== undefined) params.set('year__GE', String(startYear));
        const endYear = optInteger(input, 'endYear');
        if (endYear !== undefined) params.set('year__LE', String(endYear));
      }
      let raw: unknown;
      try {
        raw = await fetchJson(
          fetchImpl,
          `https://quickstats.nass.usda.gov/api/api_GET/?${params.toString()}`,
          { headers: { Accept: 'application/json' }, signal: ctx.signal }
        );
      } catch (err) {
        const status =
          err instanceof JobError && isRecord(err.details) ? err.details.upstreamStatus : undefined;
        // 키가 설정돼 있어도 값이 무효면 업스트림이 401을 준다. 설정 오류로 드러낸다.
        if (status === 401) {
          throw JobError.configMissing(
            'USDA_API_KEY가 QuickStats에서 거부됐어요(401). QuickStats(NASS) 발급 키인지 확인하세요. FoodData Central 키는 fdc.foods에서만 쓸 수 있어요'
          );
        }
        throw err;
      }
      const record = isRecord(raw) ? raw : {};
      const list = Array.isArray(record.data) ? record.data : [];
      const pick = ['year', 'commodity_desc', 'statisticcat_desc', 'unit_desc', 'state_name', 'agg_level_desc', 'sector_desc', 'group_desc', 'value'];
      const rows = list
        .filter((r): r is Record<string, unknown> => isRecord(r))
        .slice(0, limit)
        .map((r) => {
          const out: Record<string, unknown> = {};
          for (const k of pick) {
            if (r[k] !== undefined) out[k] = r[k];
          }
          return out;
        });
      return { rows };
    },
  };

  const fdcFoods: JobDefinition = {
    id: 'fdc.foods',
    name: 'USDA FoodData Central 식품',
    description:
      'USDA FoodData Central(FDC) API로 식품을 검색·조회합니다. fdc.nal.usda.gov에서 발급받은 키가 필요하며(FDC_API_KEY, 없으면 USDA_API_KEY 폴백) 농업 통계용 QuickStats 키와는 별개입니다.',
    version: 1,
    inputSchema: objSchema({
      operation: {
        type: 'string',
        enum: ['search', 'list', 'get', 'multiple'],
        description: '조회 방식 (기본 search)',
      },
      query: strProp('검색어 (search용, 예: apple)'),
      fdcId: intProp('식품 ID (get용)'),
      fdcIds: {
        type: 'array',
        items: { type: 'integer' },
        description: '식품 ID 목록 (multiple용)',
      },
      dataType: strProp('데이터 타입 필터 (예: Branded, Survey) (선택)'),
      pageSize: intProp('페이지당 개수 (기본 10, 최대 200)'),
      pageNumber: intProp('페이지 번호 (기본 1)'),
      sortBy: strProp('정렬 기준 (dataType, description 등) (선택)'),
      sortOrder: { type: 'string', enum: ['asc', 'desc'], description: '정렬 방향 (선택)' },
      format: { type: 'string', enum: ['abridged', 'full'], description: '응답 형식 (기본 abridged)' },
    }),
    outputSchema: objSchema({
      operation: strProp('조회 방식'),
      totalHits: intProp('검색 결과 수 (search)'),
      totalPages: intProp('전체 페이지 수 (search)'),
      currentPage: intProp('현재 페이지 (search)'),
      foods: { type: 'array', description: '식품 목록 (search/list/multiple)' },
      food: { type: 'object', description: '식품 단건 (get)' },
    }),
    flow: flowSteps('USDA FoodData Central', 'api.nal.usda.gov/fdc/v1', 'FDC API를 호출해 식품 검색·조회 결과를 반환합니다.'),
    async run(input, ctx) {
      const apiKey = env.fdcApiKey ?? env.usdaApiKey;
      if (!apiKey) {
        throw JobError.configMissing(
          'FDC_API_KEY is required for fdc.foods (HF Space Secrets에 FDC_API_KEY를 설정하세요. fdc.nal.usda.gov 발급 키만 해당해요)'
        );
      }
      const operation = optEnum(input, 'operation', ['search', 'list', 'get', 'multiple'] as const) ?? 'search';
      const pageSize = Math.min(200, Math.max(1, optInteger(input, 'pageSize') ?? 10));
      const pageNumber = Math.max(1, optInteger(input, 'pageNumber') ?? 1);
      const format = optEnum(input, 'format', ['abridged', 'full'] as const);
      const params = new URLSearchParams({ api_key: apiKey });
      const put = (param: string, value: string | undefined) => {
        if (value) params.set(param, value);
      };

      let path: string;
      if (operation === 'search') {
        const query = optString(input, 'query')?.trim();
        if (!query) throw JobError.invalid('검색어(query)가 필요해요');
        path = '/foods/search';
        params.set('query', query);
        params.set('pageSize', String(pageSize));
        params.set('pageNumber', String(pageNumber));
        put('dataType', optString(input, 'dataType'));
        put('sortBy', optString(input, 'sortBy'));
        put('sortOrder', optEnum(input, 'sortOrder', ['asc', 'desc'] as const));
      } else if (operation === 'list') {
        path = '/foods/list';
        params.set('pageSize', String(pageSize));
        params.set('pageNumber', String(pageNumber));
        put('dataType', optString(input, 'dataType'));
        put('format', format);
      } else if (operation === 'get') {
        const fdcId = optInteger(input, 'fdcId');
        if (fdcId === undefined || fdcId < 1) throw JobError.invalid('식품 ID(fdcId)가 필요해요');
        path = `/food/${fdcId}`;
        params.set('format', format ?? 'abridged');
      } else {
        const rawIds = optArray(input, 'fdcIds');
        const ids = (rawIds ?? []).map((v) =>
          typeof v === 'number' ? v : typeof v === 'string' && /^\d+$/.test(v.trim()) ? Number(v.trim()) : Number.NaN
        );
        if (ids.length === 0 || ids.some((id) => !Number.isInteger(id) || id < 1)) {
          throw JobError.invalid('식품 ID 목록(fdcIds)이 필요해요');
        }
        path = '/foods';
        params.set('fdcIds', ids.join(','));
        params.set('format', format ?? 'abridged');
      }

      let raw: unknown;
      try {
        raw = await fetchJson(fetchImpl, `https://api.nal.usda.gov/fdc/v1${path}?${params.toString()}`, {
          headers: { Accept: 'application/json' },
          signal: ctx.signal,
        });
      } catch (err) {
        const status =
          err instanceof JobError && isRecord(err.details) ? err.details.upstreamStatus : undefined;
        // FDC는 잘못된 키에 403 API_KEY_INVALID를 반환한다. 설정 오류로 드러낸다.
        if (status === 403) {
          throw JobError.configMissing(
            'FDC_API_KEY가 거부됐어요(403). fdc.nal.usda.gov에서 발급받은 키인지 확인하세요. QuickStats 키는 쓸 수 없어요'
          );
        }
        throw err;
      }

      if (operation === 'get') {
        if (!isRecord(raw)) throw JobError.upstream('FDC 응답 형식을 해석하지 못했어요');
        return { operation, food: raw };
      }
      if (operation === 'search') {
        const record = isRecord(raw) ? raw : {};
        return {
          operation,
          ...compact<number>([
            ['totalHits', toNum(record.totalHits)],
            ['totalPages', toNum(record.totalPages)],
            ['currentPage', toNum(record.currentPage)],
          ]),
          foods: Array.isArray(record.foods) ? record.foods : [],
        };
      }
      if (!Array.isArray(raw)) throw JobError.upstream('FDC 응답 형식을 해석하지 못했어요');
      return { operation, foods: raw };
    },
  };

  return [
    cboeHistorical,
    cboeOptionsChains,
    deribitInstruments,
    deribitMarketData,
    deribitVolatilityIndex,
    sdmxData,
    famafrenchFactors,
    fredSearch,
    eiaRoutes,
    cftcCotHistory,
    secFullTextSearch,
    congressMembers,
    congressCommittees,
    treasuryFiscalData,
    usdaQuickStats,
    fdcFoods,
  ];
}
