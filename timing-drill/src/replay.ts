import { MARKET_LABELS } from "./markets";
import type { Bar, DecisionResult, RoundIdentity } from "./types";

/**
 * 지난 플레이 기록은 서버에 저장하지 않는다. 라운드가 확정될 때 브라우저의
 * localStorage에만 기록하고, 결과처럼 전체 차트를 다시 보여줄 때 읽어온다.
 *
 * 봉은 객체 배열이 아니라 튜플 배열로 저장한다. 객체 키("time", "label" 등)가
 * 봉마다 반복돼 저장 공간의 절반 가까이를 차지하는데, 튜플로 바꾸면 같은
 * 기록을 약 절반 크기로 담을 수 있다. 차트에 넘길 때만 객체로 되돌린다.
 */
export const REPLAY_STORAGE_KEY = "timing-drill:v3:records";
/** v3로 옮기기 전 객체 봉 형식. 첫 저장 성공 후 정리한다. */
export const LEGACY_REPLAY_STORAGE_KEY = "timing-drill:v2:records";

/**
 * 기록 개수와 무게(직렬화 글자 수)를 함께 제한한다. 봉이 적은 기록은 많이
 * 남고, 10년치 일봉처럼 긴 기록은 저장 공간 안에서 적게 남는다.
 * 크기 상한은 iOS Safari의 로컬스토리지 한도(약 2.6M자)보다 낮게 둬서
 * 다른 키와 함께 있어도 한도를 넘지 않게 한다.
 */
export const MAX_REPLAYS = 50;
export const MAX_REPLAY_CHARS = 2_400_000;

/** [time, label, open, high, low, close, volume] */
export type BarTuple = [number, string, number, number, number, number, number];

export interface ReplayRecord {
  /** 라운드 ID. 같은 라운드가 두 번 저장되지 않도록 하는 키다. */
  roundId: string;
  savedAt: string;
  /** reveal_bars는 비워 둔다. 봉은 bars에 튜플로 담는다. */
  result: DecisionResult;
  bars: BarTuple[];
  /** bars 안에서 결정 시점이 있는 위치. */
  decisionIndex: number;
  /** bars 안에서 매도·패스 시점이 있는 위치. */
  exitIndex: number;
}

/** v2 저장 형식. 봉이 Bar 객체 배열로 들어 있다. */
interface LegacyReplayRecord {
  roundId: string;
  savedAt: string;
  result: DecisionResult;
  decisionIndex: number;
  exitIndex: number;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isNullableNumber(value: unknown): value is number | null {
  return value === null || isFiniteNumber(value);
}

function isBar(value: unknown): value is Bar {
  if (!value || typeof value !== "object") return false;
  const bar = value as Record<string, unknown>;
  return (
    isFiniteNumber(bar.time) &&
    typeof bar.label === "string" &&
    isFiniteNumber(bar.open) &&
    isFiniteNumber(bar.high) &&
    isFiniteNumber(bar.low) &&
    isFiniteNumber(bar.close) &&
    isFiniteNumber(bar.volume)
  );
}

function isBarTuple(value: unknown): value is BarTuple {
  return (
    Array.isArray(value) &&
    value.length === 7 &&
    isFiniteNumber(value[0]) &&
    typeof value[1] === "string" &&
    isFiniteNumber(value[2]) &&
    isFiniteNumber(value[3]) &&
    isFiniteNumber(value[4]) &&
    isFiniteNumber(value[5]) &&
    isFiniteNumber(value[6])
  );
}

function isIdentity(value: unknown): value is RoundIdentity {
  if (!value || typeof value !== "object") return false;
  const identity = value as Record<string, unknown>;
  return (
    typeof identity.symbol === "string" &&
    typeof identity.name === "string" &&
    typeof identity.decision_time === "string" &&
    typeof identity.market === "string" &&
    Object.prototype.hasOwnProperty.call(MARKET_LABELS, identity.market)
  );
}

function isResultShape(value: unknown): value is DecisionResult {
  if (!value || typeof value !== "object") return false;
  const r = value as Record<string, unknown>;
  return (
    (r.action === "SELL" || r.action === "PASS" || r.action === "AUTO_SELL" || r.action === "AUTO_PASS") &&
    isIdentity(r.identity) &&
    isNullableNumber(r.entry_price) &&
    isNullableNumber(r.entry_time) &&
    isFiniteNumber(r.exit_price) &&
    isFiniteNumber(r.exit_time) &&
    isFiniteNumber(r.pnl_pct) &&
    isFiniteNumber(r.pnl_krw) &&
    isFiniteNumber(r.holding_bars) &&
    isFiniteNumber(r.game_days) &&
    Array.isArray(r.reveal_bars)
  );
}

function isRecordHead(value: unknown): value is { roundId: string; savedAt: string; decisionIndex: number; exitIndex: number } {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  return (
    typeof row.roundId === "string" &&
    typeof row.savedAt === "string" &&
    isFiniteNumber(row.decisionIndex) &&
    isFiniteNumber(row.exitIndex)
  );
}

/** 저장된 값이 깨졌을 때 화면 전체가 죽지 않도록 최소한의 형태만 검사한다. */
export function isReplayRecord(value: unknown): value is ReplayRecord {
  if (!isRecordHead(value)) return false;
  const row = value as Record<string, unknown>;
  return (
    isResultShape(row.result) &&
    Array.isArray(row.bars) &&
    row.bars.every(isBarTuple)
  );
}

function isLegacyReplayRecord(value: unknown): value is LegacyReplayRecord {
  if (!isRecordHead(value)) return false;
  const row = value as Record<string, unknown>;
  return (
    isResultShape(row.result) &&
    row.result.reveal_bars.every(isBar)
  );
}

function toBarTuple(bar: Bar): BarTuple {
  return [bar.time, bar.label, bar.open, bar.high, bar.low, bar.close, bar.volume];
}

/** 선택한 기록의 봉만 객체로 되돌린다. 목록 화면은 봉을 쓰지 않는다. */
export function decodeReplayBars(record: ReplayRecord): Bar[] {
  return record.bars.map(([time, label, open, high, low, close, volume]) => ({
    time,
    label,
    open,
    high,
    low,
    close,
    volume,
  }));
}

function fromLegacy(legacy: LegacyReplayRecord): ReplayRecord {
  return {
    roundId: legacy.roundId,
    savedAt: legacy.savedAt,
    result: { ...legacy.result, future_bars: [], reveal_bars: [] },
    bars: legacy.result.reveal_bars.map(toBarTuple),
    decisionIndex: legacy.decisionIndex,
    exitIndex: legacy.exitIndex,
  };
}

function recordChars(record: ReplayRecord): number {
  return JSON.stringify(record).length;
}

/** 최신 기록부터 담고 개수·크기 상한을 넘는 오래된 기록을 덜어낸다. */
export function trimReplays(records: ReplayRecord[]): ReplayRecord[] {
  const kept: ReplayRecord[] = [];
  let total = 0;
  for (const record of records.slice(0, MAX_REPLAYS)) {
    const size = recordChars(record);
    if (kept.length > 0 && total + size > MAX_REPLAY_CHARS) break;
    kept.push(record);
    total += size;
  }
  return kept;
}

/** 깨진 기록이 하나 섞여 있어도 나머지 기록은 살린다. */
function parseRecords<T>(
  raw: string | null,
  isValid: (value: unknown) => value is T,
): T[] | null {
  if (raw === null) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isValid) : null;
  } catch {
    return null;
  }
}

/**
 * v3를 먼저 읽고, 없으면 v2 기록을 튜플 형식으로 옮겨 읽는다.
 * v2 키는 v3 저장에 성공하면 지우므로, 옮기는 도중 문제가 생겨도 기존 기록이 남는다.
 */
export function loadReplayRecords(): ReplayRecord[] {
  try {
    const current = parseRecords(
      window.localStorage.getItem(REPLAY_STORAGE_KEY),
      isReplayRecord,
    );
    if (current && current.length > 0) return trimReplays(current);
    const legacy = parseRecords(
      window.localStorage.getItem(LEGACY_REPLAY_STORAGE_KEY),
      isLegacyReplayRecord,
    );
    if (legacy && legacy.length > 0) return trimReplays(legacy.map(fromLegacy));
    return current ?? [];
  } catch {
    return [];
  }
}

/**
 * 기록을 저장한다. 공간이 부족하면 메모리 속 기록은 건드리지 않고
 * 저장본만 오래된 것부터 덜어 다시 쓴다. 그래야 저장 실패가 세션의
 * 기록 목록까지 지워 버리는 일이 없다. 저장에 성공하면 구 기록 키를
 * 정리하되, 기록이 비어 있을 때는 지우지 않는다(복구 여지 유지).
 */
export function persistReplayRecords(records: ReplayRecord[]): void {
  let candidate = trimReplays(records);
  for (let attempt = 0; attempt < 8; attempt += 1) {
    try {
      window.localStorage.setItem(REPLAY_STORAGE_KEY, JSON.stringify(candidate));
    } catch {
      if (candidate.length <= 1) return;
      candidate = candidate.slice(0, Math.max(1, Math.floor(candidate.length * 0.75)));
      continue;
    }
    try {
      if (candidate.length > 0) {
        window.localStorage.removeItem(LEGACY_REPLAY_STORAGE_KEY);
      }
    } catch {
      // 구 키 정리는 부수 작업이다. 실패해도 저장은 된 것으로 친다.
    }
    return;
  }
}

/** 결과 화면과 같은 전체 흐름을 다시 볼 수 있도록 봉을 자르지 않고 기록한다. */
export function buildReplayRecord(roundId: string, result: DecisionResult): ReplayRecord | null {
  const identity = result.identity;
  if (!identity || result.reveal_bars.length === 0) return null;

  // 결정 시점 라벨은 봉의 label과 같다. 없으면 매도·패스 시점에서 찾는다.
  let decisionIndex = result.reveal_bars.findIndex((bar) => bar.label === identity.decision_time);
  if (decisionIndex < 0) decisionIndex = 0;
  let exitIndex = result.reveal_bars.findIndex((bar) => bar.time === result.exit_time);
  if (exitIndex < 0) exitIndex = result.reveal_bars.length - 1;

  // future_bars는 reveal_bars의 일부라 중복 저장하지 않는다.
  const stored: DecisionResult = { ...result, future_bars: [], reveal_bars: [] };
  return {
    roundId,
    savedAt: new Date().toISOString(),
    result: stored,
    bars: result.reveal_bars.map(toBarTuple),
    decisionIndex,
    exitIndex,
  };
}

/** 같은 라운드의 중복 저장을 막고 최근 기록만 남긴다. */
export function appendReplay(current: ReplayRecord[], record: ReplayRecord | null): ReplayRecord[] {
  if (!record || current.some((item) => item.roundId === record.roundId)) return current;
  return trimReplays([record, ...current]);
}

/** 봉 시간에 해당하는 날짜·시각 라벨을 찾는다. */
export function labelAt(record: ReplayRecord, time: number | null): string {
  if (time === null) return "—";
  return record.bars.find((bar) => bar[0] === time)?.[1] ?? "—";
}
