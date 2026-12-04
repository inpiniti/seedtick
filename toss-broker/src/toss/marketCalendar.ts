// toss/marketCalendar.ts - 미국 증시 달력 파싱·서머타임·소수점 거래창 판별

import type { MarketSessionBlock, UsSessionDetails } from '../types.ts';

function formatDateInTimeZone(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);

  const year = parts.find((p) => p.type === 'year')?.value ?? '1970';
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  const day = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${year}-${month}-${day}`;
}

export function getUsDateFromDt(date: Date = new Date()): string {
  return formatDateInTimeZone(date, 'America/New_York');
}

export function toKstHm(ts: string): string {
  if (!ts) return '';
  if (!ts.includes('T')) return ts.slice(0, 5);
  const parsed = new Date(ts);
  if (Number.isNaN(parsed.getTime())) return ts.slice(0, 5);
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Seoul',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(parsed);
  const hour = parts.find((p) => p.type === 'hour')?.value ?? '00';
  const minute = parts.find((p) => p.type === 'minute')?.value ?? '00';
  return `${hour}:${minute}`;
}

function hmToMinutes(hm: string): number {
  const [hRaw, mRaw] = hm.split(':');
  const h = Number.parseInt(hRaw ?? '0', 10);
  const m = Number.parseInt(mRaw ?? '0', 10);
  return h * 60 + m;
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function parseSessionDetails(cal: unknown): UsSessionDetails | null {
  const root = asRecord(cal);
  if (Object.keys(root).length === 0) return null;

  const res = asRecord(root.result ?? root);
  const day = asRecord(res.today ?? res);
  const date = typeof day.date === 'string' && day.date ? day.date : getUsDateFromDt();

  const parseBlock = (key: string): MarketSessionBlock | null => {
    const blk = asRecord(day[key]);
    const start = typeof blk.startTime === 'string' ? blk.startTime : '';
    const end = typeof blk.endTime === 'string' ? blk.endTime : '';
    if (!start || !end) return null;
    return {
      start,
      end,
      startHmKst: toKstHm(start),
      endHmKst: toKstHm(end),
    };
  };

  const dayMarket = parseBlock('dayMarket');
  const preMarket = parseBlock('preMarket');
  const regularMarket = parseBlock('regularMarket');
  const afterMarket = parseBlock('afterMarket');

  const blocks = [preMarket, regularMarket, afterMarket].filter(
    (blk): blk is MarketSessionBlock => blk !== null
  );
  if (blocks.length === 0) return null;

  const starts = blocks.map((b) => b.startHmKst);
  const ends = blocks.map((b) => b.endHmKst);
  const eveningStarts = starts.filter((hm) => hmToMinutes(hm) >= 12 * 60);
  const morningEnds = ends.filter((hm) => hmToMinutes(hm) < 12 * 60);

  const pickExtreme = (list: string[], pickMin: boolean): string => {
    const sorted = [...list].sort((a, b) => hmToMinutes(a) - hmToMinutes(b));
    return pickMin ? (sorted[0] ?? '') : (sorted[sorted.length - 1] ?? '');
  };

  const overnightStart =
    eveningStarts.length > 0 ? pickExtreme(eveningStarts, true) : pickExtreme(starts, true);
  const overnightEnd =
    morningEnds.length > 0 ? pickExtreme(morningEnds, false) : pickExtreme(ends, false);

  return {
    date,
    dayMarket,
    preMarket,
    regularMarket,
    afterMarket,
    overnightSessionKst: [overnightStart, overnightEnd],
  };
}

export function isInRegularSession(
  details: UsSessionDetails | null,
  now: Date = new Date(),
  openBufferMin = 1,
  closeBufferMin = 1
): boolean {
  if (!details?.regularMarket) return false;
  const startMs = Date.parse(details.regularMarket.start);
  const endMs = Date.parse(details.regularMarket.end);
  if (Number.isNaN(startMs) || Number.isNaN(endMs)) return false;
  const nowMs = now.getTime();
  return nowMs >= startMs + openBufferMin * 60_000 && nowMs <= endMs - closeBufferMin * 60_000;
}

/**
 * 토스 미국 소수점 시장가 주문 허용 창:
 * 정규장 개장 +1분 ~ 정규장 마감 62분 전(마감 1시간 전 종료 제약 + 2분 안전 버퍼).
 */
export function isInFractionalOrderWindow(
  details: UsSessionDetails | null,
  now: Date = new Date()
): boolean {
  return isInRegularSession(details, now, 1, 62);
}
