import type { JobCatalogEntry, SchemaProp } from './types';

// React에 의존하지 않는 순수 변환 로직.
// 배포 검증(CI)이 웹 의존성을 설치하기 전에 루트 bun test를 돌리므로,
// 이 모듈은 react를 import하지 않아야 한다 (테스트가 여기서 직접 import한다).

/**
 * 폼 문자열 값들을 잡 입력 객체로 변환한다.
 * 빈 선택값은 보내지 않고(서버 기본값 사용), 필수 누락과 JSON 오류는 메시지를 던진다.
 */
export function buildJobInput(
  entry: Pick<JobCatalogEntry, 'inputSchema'>,
  values: Record<string, string>
): Record<string, unknown> {
  const props = entry.inputSchema.properties ?? {};
  const required = new Set(entry.inputSchema.required ?? []);
  const out: Record<string, unknown> = {};
  const missing: string[] = [];

  for (const [name, prop] of Object.entries(props) as Array<[string, SchemaProp]>) {
    const raw = values[name] ?? '';
    const trimmed = raw.trim();
    if (trimmed === '') {
      if (required.has(name)) missing.push(name);
      continue;
    }
    if (prop.type === 'boolean') {
      out[name] = trimmed === 'true';
    } else if (prop.type === 'integer') {
      const parsed = Number(trimmed);
      if (!Number.isInteger(parsed)) throw new Error(`${name}은(는) 정수여야 해요`);
      out[name] = parsed;
    } else if (prop.type === 'number') {
      const parsed = Number(trimmed);
      if (!Number.isFinite(parsed)) throw new Error(`${name}은(는) 숫자여야 해요`);
      out[name] = parsed;
    } else if (prop.type === 'array') {
      let parsed: unknown;
      try {
        parsed = JSON.parse(trimmed) as unknown;
      } catch {
        throw new Error(`${name}은(는) JSON 배열로 입력해 주세요`);
      }
      if (!Array.isArray(parsed)) throw new Error(`${name}은(는) JSON 배열로 입력해 주세요`);
      out[name] = parsed;
    } else if (prop.type === 'object') {
      let parsed: unknown;
      try {
        parsed = JSON.parse(trimmed) as unknown;
      } catch {
        throw new Error(`${name}은(는) JSON 객체로 입력해 주세요`);
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error(`${name}은(는) JSON 객체로 입력해 주세요`);
      }
      out[name] = parsed;
    } else {
      out[name] = raw;
    }
  }

  if (missing.length > 0) {
    throw new Error(`필수 필드를 입력해 주세요: ${missing.join(', ')}`);
  }
  return out;
}

const EXAMPLE_FRAME_JSON = JSON.stringify([
  {
    timestamp: 0,
    dataUrl:
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=',
  },
]);

/** 필드 하나에 대한 테스트 예시값. 예시가 없으면 빈 문자열(미지정)을 돌려준다. */
export function exampleValueForField(jobId: string, name: string, prop: SchemaProp): string {
  const lower = name.toLowerCase();
  if (prop.enum && prop.enum.length > 0) {
    if (lower === 'range' && prop.enum.includes('1y')) return '1y';
    return prop.enum[0] ?? '';
  }
  if (prop.type === 'boolean') return '';
  if (prop.type === 'integer') {
    if (lower === 'fdcid') return '454004';
    if (lower.includes('year')) {
      const year = new Date().getUTCFullYear();
      return lower.startsWith('end') ? String(year) : String(year - 1);
    }
    let value = lower === 'limit' ? 20 : lower === 'offset' ? 0 : 1;
    if (typeof prop.maximum === 'number') value = Math.min(value, prop.maximum);
    if (typeof prop.minimum === 'number') value = Math.max(value, prop.minimum);
    return String(value);
  }
  if (prop.type === 'number') {
    if (lower === 'videoduration') return '10';
    if (lower === 'temperature') return '0.7';
    return '1';
  }
  if (prop.type === 'array') {
    if (lower === 'frames') return EXAMPLE_FRAME_JSON;
    if (lower === 'seriesids') return '["LNS14000000"]';
    if (lower === 'fdcids') return '[454004, 2715733]';
    if (lower === 'segments') return '[{"id":"seg-1","originalText":"아기가 웃는 모습"}]';
    return '';
  }
  if (prop.type === 'object') return '';

  // string
  if (lower === 'symbol' || lower === 'ticker') return 'AAPL';
  if (lower === 'seriesid') {
    if (jobId.includes('eia')) return 'PET.RWTC.D';
    if (jobId.includes('bls')) return 'LNS14000000';
    return 'DGS10';
  }
  if (lower === 'text' || lower === 'input') return '안녕하세요. 테스트 문장입니다.';
  if (lower === 'prompt') return '안녕하세요라고 한국어로 인사해 주세요';
  if (lower === 'system') return '친절하고 정확하게 답해 주세요';
  if (lower === 'message') return '안녕하세요';
  if (lower === 'commodity') return 'GOLD';
  if (lower === 'commoditydesc') return 'CORN';
  if (lower === 'statisticcatdesc') return 'YIELD';
  if (lower === 'statename') return 'IOWA';
  if (lower === 'sectordesc') return 'CROPS';
  if (lower === 'aggleveldesc') return 'STATE';
  if (lower === 'currency') return 'BTC';
  if (lower === 'instrumentname') return 'BTC-PERPETUAL';
  if (lower === 'query') return jobId.startsWith('fdc.') ? 'apple' : 'revenue';
  if (lower === 'flowref') return 'EXR';
  if (lower === 'key') return jobId.includes('sdmx') ? 'D.USD.EUR.SP00.A' : '';
  if (lower === 'form') return '10-K';
  if (lower === 'videoname') return 'test.mp4';
  if (lower === 'language' || lower === 'locale') return 'ko';
  if (lower.includes('date') || lower.includes('time')) {
    const isEnd = lower.startsWith('to') || lower.includes('end');
    const date = isEnd ? '2024-12-31' : '2024-01-01';
    // DateTime 필드(Congress fromDateTime 등)는 날짜만 넣으면 업스트림이 400을 낸다.
    if (lower.includes('datetime')) return `${date}T${isEnd ? '23:59:59' : '00:00:00'}Z`;
    return date;
  }
  if (lower.startsWith('from') || lower.startsWith('start')) return '2024-01-01';
  return '';
}

/** 테스트 폼에 미리 채울 예시값 묶음. 빈 예시는 포함하지 않는다. */
export function buildExampleValues(
  entry: Pick<JobCatalogEntry, 'id' | 'inputSchema'>
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, prop] of Object.entries(entry.inputSchema.properties ?? {}) as Array<
    [string, SchemaProp]
  >) {
    const example = exampleValueForField(entry.id, name, prop);
    if (example !== '') out[name] = example;
  }
  return out;
}

/** 캘린더 피커를 붙일 문자열 필드인지(이름/설명 기준). */
export function isDateFieldName(name: string, description?: string): boolean {
  const lower = name.toLowerCase();
  if (lower.includes('date') || lower.includes('time')) return true;
  if (lower === 'from' || lower === 'to' || lower === 'start' || lower === 'end') return true;
  return /YYYY-MM-DD/.test(description ?? '');
}

/** 입력값 앞부분의 YYYY-MM-DD를 로컬 날짜로 파싱한다. 잘못된 날짜면 undefined. */
export function parseDateInputValue(value: string): Date | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value.trim());
  if (!match) return undefined;
  const [, y, m, d] = match;
  const date = new Date(Number(y), Number(m) - 1, Number(d));
  if (date.getFullYear() !== Number(y) || date.getMonth() !== Number(m) - 1 || date.getDate() !== Number(d)) {
    return undefined;
  }
  return date;
}

/** 로컬 날짜를 YYYY-MM-DD로 포맷한다(타임존 밀림 방지). */
export function formatDateInputValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** 캘린더에서 고른 날짜를 필드 값으로 만든다. DateTime 필드는 시작/종료 시각을 채운다. */
export function pickedDateFieldValue(date: Date, dateTime: boolean, endOfDay: boolean): string {
  const day = formatDateInputValue(date);
  if (!dateTime) return day;
  return `${day}T${endOfDay ? '23:59:59' : '00:00:00'}Z`;
}

export interface FieldOption {
  value: string;
  label: string;
}

const FRED_OPTIONS: FieldOption[] = [
  { value: 'DGS10', label: 'DGS10 — 미국채 10년 금리 (일별)' },
  { value: 'DGS2', label: 'DGS2 — 미국채 2년 금리 (일별)' },
  { value: 'DGS3MO', label: 'DGS3MO — 미국채 3개월 금리 (일별)' },
  { value: 'DGS30', label: 'DGS30 — 미국채 30년 금리 (일별)' },
  { value: 'FEDFUNDS', label: 'FEDFUNDS — 연방기금금리 (월별)' },
  { value: 'UNRATE', label: 'UNRATE — 실업률 (월별)' },
  { value: 'CPIAUCSL', label: 'CPIAUCSL — 소비자물가지수 (월별)' },
  { value: 'PCEPI', label: 'PCEPI — 개인소비지출 물가지수 (월별)' },
  { value: 'GDP', label: 'GDP — 국내총생산 (분기별)' },
  { value: 'PAYEMS', label: 'PAYEMS — 비농업 고용자수 (월별)' },
  { value: 'INDPRO', label: 'INDPRO — 산업생산지수 (월별)' },
  { value: 'VIXCLS', label: 'VIXCLS — VIX 공포지수 (일별)' },
  { value: 'SP500', label: 'SP500 — S&P500 지수 (일별)' },
  { value: 'T10Y2Y', label: 'T10Y2Y — 10년-2년 금리차 (일별)' },
  { value: 'MORTGAGE30US', label: 'MORTGAGE30US — 30년 고정 모기지 금리 (주별)' },
  { value: 'UMCSENT', label: 'UMCSENT — 소비자심리지수 (월별)' },
  { value: 'DEXUSEU', label: 'DEXUSEU — 달러/유로 환율 (일별)' },
  { value: 'GOLDAMGBD228NLBM', label: 'GOLDAMGBD228NLBM — 금 가격 LBMA (일별)' },
  { value: 'DFF', label: 'DFF — 연방기금금리 유효금리 (일별)' },
  { value: 'DGS5', label: 'DGS5 — 미국채 5년 금리 (일별)' },
  { value: 'DGS20', label: 'DGS20 — 미국채 20년 금리 (일별)' },
  { value: 'TB3MS', label: 'TB3MS — 미국채 3개월 금리 (월별)' },
  { value: 'T10YIE', label: 'T10YIE — 10년 기대인플레이션 (일별)' },
  { value: 'CPILFESL', label: 'CPILFESL — 핵심 소비자물가 (월별)' },
  { value: 'DEXUSUK', label: 'DEXUSUK — 달러/파운드 환율 (일별)' },
  { value: 'WALCL', label: 'WALCL — 연준 총자산 (주별)' },
  { value: 'BAMLH0A0HYM2', label: 'BAMLH0A0HYM2 — 하이일드 신용스프레드 (일별)' },
  { value: 'HOUST', label: 'HOUST — 주택착공 (월별)' },
  { value: 'M2SL', label: 'M2SL — M2 통화량 (월별)' },
  { value: 'PSAVERT', label: 'PSAVERT — 개인저축률 (월별)' },
];

const EIA_OPTIONS: FieldOption[] = [
  { value: 'PET.RWTC.D', label: 'PET.RWTC.D — WTI 원유 스폿 (일별)' },
  { value: 'PET.RWTC.W', label: 'PET.RWTC.W — WTI 원유 스폿 (주별)' },
  { value: 'PET.RWTC.M', label: 'PET.RWTC.M — WTI 원유 스폿 (월별)' },
  { value: 'PET.RWTC.A', label: 'PET.RWTC.A — WTI 원유 스폿 (연간)' },
  { value: 'PET.RBRTE.D', label: 'PET.RBRTE.D — 브렌트유 스폿 (일별)' },
  { value: 'PET.RBRTE.W', label: 'PET.RBRTE.W — 브렌트유 스폿 (주별)' },
  { value: 'PET.RBRTE.M', label: 'PET.RBRTE.M — 브렌트유 스폿 (월별)' },
  { value: 'NG.NGIMUSA2.D', label: 'NG.NGIMUSA2.D — 헨리허브 천연가스 스폿 (일별)' },
  { value: 'NG.NGIMUSA2.W', label: 'NG.NGIMUSA2.W — 헨리허브 천연가스 스폿 (주별)' },
  { value: 'NG.NGIMUSA2.M', label: 'NG.NGIMUSA2.M — 헨리허브 천연가스 스폿 (월별)' },
];

const BLS_OPTIONS: FieldOption[] = [
  { value: 'LNS14000000', label: 'LNS14000000 — 실업률 (계절조정)' },
  { value: 'LNS11300000', label: 'LNS11300000 — 노동력 참가율 (계절조정)' },
  { value: 'LNS12000000', label: 'LNS12000000 — 취업자 수 (계절조정)' },
  { value: 'CUSR0000SA0', label: 'CUSR0000SA0 — 소비자물가지수 CPI-U (계절조정)' },
  { value: 'CUUR0000SA0', label: 'CUUR0000SA0 — 소비자물가지수 CPI-U (비계절조정)' },
  { value: 'CES0000000001', label: 'CES0000000001 — 비농업 취업자 수 (계절조정)' },
  { value: 'LNS13000000', label: 'LNS13000000 — 실업자 수 (계절조정)' },
  { value: 'LNS11000000', label: 'LNS11000000 — 노동력 수 (계절조정)' },
];

const SYMBOL_OPTIONS: FieldOption[] = [
  { value: 'AAPL', label: 'AAPL — Apple' },
  { value: 'MSFT', label: 'MSFT — Microsoft' },
  { value: 'NVDA', label: 'NVDA — NVIDIA' },
  { value: 'AMZN', label: 'AMZN — Amazon' },
  { value: 'GOOGL', label: 'GOOGL — Alphabet' },
  { value: 'META', label: 'META — Meta' },
  { value: 'TSLA', label: 'TSLA — Tesla' },
  { value: 'AVGO', label: 'AVGO — Broadcom' },
  { value: 'LLY', label: 'LLY — Eli Lilly' },
  { value: 'JPM', label: 'JPM — JPMorgan Chase' },
  { value: 'V', label: 'V — Visa' },
  { value: 'UNH', label: 'UNH — UnitedHealth' },
  { value: 'XOM', label: 'XOM — Exxon Mobil' },
  { value: 'MA', label: 'MA — Mastercard' },
  { value: 'HD', label: 'HD — Home Depot' },
  { value: 'PG', label: 'PG — Procter & Gamble' },
  { value: 'COST', label: 'COST — Costco' },
  { value: 'WMT', label: 'WMT — Walmart' },
  { value: 'SPY', label: 'SPY — S&P500 ETF' },
  { value: 'QQQ', label: 'QQQ — Nasdaq100 ETF' },
  { value: 'DIA', label: 'DIA — Dow ETF' },
  { value: 'IWM', label: 'IWM — Russell2000 ETF' },
  { value: '^GSPC', label: '^GSPC — S&P500 지수' },
  { value: '^IXIC', label: '^IXIC — Nasdaq종합지수' },
  { value: '^DJI', label: '^DJI — 다우지수' },
  { value: 'BTC-USD', label: 'BTC-USD — 비트코인' },
];

const FORM_OPTIONS: FieldOption[] = [
  { value: '10-K', label: '10-K — 연례보고서' },
  { value: '10-K/A', label: '10-K/A — 연례보고서 정정' },
  { value: '10-Q', label: '10-Q — 분기보고서' },
  { value: '8-K', label: '8-K — 임시보고서(중요 사건)' },
  { value: '8-K/A', label: '8-K/A — 임시보고서 정정' },
  { value: '4', label: '4 — 내부자 거래 보고' },
  { value: 'S-1', label: 'S-1 — IPO 등록서' },
  { value: 'DEF 14A', label: 'DEF 14A — 주주총회 위임장' },
  { value: 'SC 13D', label: 'SC 13D — 대량보유 보고(적극)' },
  { value: 'SC 13G', label: 'SC 13G — 대량보유 보고(소극)' },
  { value: '13F-HR', label: '13F-HR — 기관 보유 보고' },
  { value: '13F-NT', label: '13F-NT — 13F 위임 보고' },
  { value: '20-F', label: '20-F — 외국회사 연례보고서' },
  { value: '40-F', label: '40-F — 캐나다 기업 연례보고서' },
  { value: '6-K', label: '6-K — 외국회사 임시보고서' },
  { value: 'S-3', label: 'S-3 — 간이 등록서' },
  { value: 'F-1', label: 'F-1 — 외국회사 IPO 등록서' },
  { value: '424B2', label: '424B2 — 모집 설명서' },
];

// CFTC COT 상품명 부분 문자열 (서버가 대문자 부분 일치로 거른다).
const COMMODITY_OPTIONS: FieldOption[] = [
  { value: 'GOLD', label: 'GOLD — 금' },
  { value: 'SILVER', label: 'SILVER — 은' },
  { value: 'COPPER', label: 'COPPER — 구리' },
  { value: 'ALUMINUM', label: 'ALUMINUM — 알루미늄' },
  { value: 'PLATINUM', label: 'PLATINUM — 백금' },
  { value: 'PALLADIUM', label: 'PALLADIUM — 팔라듐' },
  { value: 'CRUDE OIL', label: 'CRUDE OIL — WTI 원유' },
  { value: 'BRENT', label: 'BRENT — 브렌트유' },
  { value: 'NATURAL GAS', label: 'NATURAL GAS — 천연가스' },
  { value: 'HEATING OIL', label: 'HEATING OIL — 난방유' },
  { value: 'RBOB GASOLINE', label: 'RBOB GASOLINE — 휘발유' },
  { value: 'CORN', label: 'CORN — 옥수수' },
  { value: 'WHEAT', label: 'WHEAT — 밀' },
  { value: 'SOYBEANS', label: 'SOYBEANS — 대두' },
  { value: 'SOYBEAN OIL', label: 'SOYBEAN OIL — 대두유' },
  { value: 'SOYBEAN MEAL', label: 'SOYBEAN MEAL — 대두박' },
  { value: 'LIVE CATTLE', label: 'LIVE CATTLE — 생우' },
  { value: 'LEAN HOGS', label: 'LEAN HOGS — 돼지' },
  { value: 'COFFEE', label: 'COFFEE — 커피' },
  { value: 'SUGAR', label: 'SUGAR — 설탕' },
  { value: 'COCOA', label: 'COCOA — 코코아' },
  { value: 'COTTON', label: 'COTTON — 목화' },
  { value: 'EURO FX', label: 'EURO FX — 유로' },
  { value: 'JAPANESE YEN', label: 'JAPANESE YEN — 엔' },
  { value: 'BRITISH POUND', label: 'BRITISH POUND — 파운드' },
  { value: 'BITCOIN', label: 'BITCOIN — 비트코인' },
];

/**
 * 필드에 제안할 선택지 목록. 문자열 필드는 datalist(직접 입력도 가능),
 * 배열 필드는 단일 선택 드롭다운으로 쓴다. enum 필드는 스키마 enum을 쓰므로 제외한다.
 */
export function fieldOptionsFor(
  jobId: string,
  name: string,
  prop: SchemaProp
): FieldOption[] | undefined {
  if (prop.enum && prop.enum.length > 0) return undefined;
  if (jobId === 'macro.fredSeries' && name === 'seriesId') return FRED_OPTIONS;
  if (jobId === 'macro.eiaSeries' && name === 'seriesId') return EIA_OPTIONS;
  if (jobId === 'macro.blsSeries' && (name === 'seriesId' || name === 'seriesIds')) return BLS_OPTIONS;
  if (jobId.startsWith('stock.') && name === 'symbol') return SYMBOL_OPTIONS;
  if (jobId === 'stock.filings' && name === 'form') return FORM_OPTIONS;
  if (jobId === 'macro.cftcCot' && name === 'commodity') return COMMODITY_OPTIONS;
  return undefined;
}
