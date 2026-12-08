import { MARKET_LABELS } from "./markets";
import type { Bar, DecisionAction, DecisionResult, RoundIdentity } from "./types";

/**
 * 타임라인 리플레이는 서버에 저장하지 않는다. 라운드가 확정될 때 브라우저의
 * localStorage에만 기록하고, 게임 화면과 독립된 리플레이 화면에서 읽어온다.
 */
export const REPLAY_STORAGE_KEY = "timing-drill:v1:replays";

/** 브라우저 저장소 용량을 지키기 위해 최근 라운드만 남긴다. */
export const MAX_REPLAYS = 30;

/** 결정 시점 앞뒤로 함께 보여줄 과거·미래 봉 수. */
const CONTEXT_BARS = 60;
const FUTURE_BARS = 240;

export interface ReplayRecord {
  /** 라운드 ID. 같은 라운드가 두 번 저장되지 않도록 하는 키다. */
  roundId: string;
  savedAt: string;
  result: DecisionResult;
  /** result.reveal_bars 안에서 결정 시점이 있는 위치. */
  decisionIndex: number;
  /** result.reveal_bars 안에서 매도·패스 시점이 있는 위치. */
  exitIndex: number;
}

export interface ReplayLesson {
  title: string;
  detail: string;
  tone: "good" | "miss" | "neutral";
  bestPct: number;
  worstPct: number;
  bestLabel: string;
  worstLabel: string;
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

/** 저장된 값이 깨졌을 때 화면 전체가 죽지 않도록 최소한의 형태만 검사한다. */
export function isReplayRecord(value: unknown): value is ReplayRecord {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  if (
    typeof row.roundId !== "string" ||
    typeof row.savedAt !== "string" ||
    !isFiniteNumber(row.decisionIndex) ||
    !isFiniteNumber(row.exitIndex)
  ) {
    return false;
  }
  const result = row.result;
  if (!result || typeof result !== "object") return false;
  const r = result as Record<string, unknown>;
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
    Array.isArray(r.reveal_bars) &&
    r.reveal_bars.every(isBar)
  );
}

/** 확정된 라운드에서 리플레이에 필요한 최소 봉 구간만 잘라 기록을 만든다. */
export function buildReplayRecord(roundId: string, result: DecisionResult): ReplayRecord | null {
  const identity = result.identity;
  const bars = result.reveal_bars;
  if (!identity || bars.length === 0) return null;

  // 결정 시점 라벨은 봉의 label과 같다. 없으면 매도·패스 시점에서 찾는다.
  let decisionIndex = bars.findIndex((bar) => bar.label === identity.decision_time);
  if (decisionIndex < 0) decisionIndex = 0;
  let exitIndex = bars.findIndex((bar) => bar.time === result.exit_time);
  if (exitIndex < 0) exitIndex = bars.length - 1;

  const from = Math.max(0, decisionIndex - CONTEXT_BARS);
  const to = Math.min(bars.length - 1, Math.max(exitIndex, decisionIndex) + FUTURE_BARS);
  const revealBars = bars.slice(from, to + 1);
  const trimmed: DecisionResult = { ...result, reveal_bars: revealBars, future_bars: [] };

  return {
    roundId,
    savedAt: new Date().toISOString(),
    result: trimmed,
    decisionIndex: decisionIndex - from,
    exitIndex: exitIndex - from,
  };
}

/** 같은 라운드의 중복 저장을 막고 최근 기록만 남긴다. */
export function appendReplay(current: ReplayRecord[], record: ReplayRecord | null): ReplayRecord[] {
  if (!record || current.some((item) => item.roundId === record.roundId)) return current;
  return [record, ...current].slice(0, MAX_REPLAYS);
}

export function signedPct(value: number): string {
  return `${value > 0 ? "+" : ""}${value.toFixed(2)}%`;
}

export function actionLabel(action: DecisionAction): string {
  if (action === "SELL") return "매도";
  if (action === "PASS") return "패스";
  if (action === "AUTO_SELL") return "자동 매도";
  return "자동 패스";
}

/** 봉 시간에 해당하는 날짜·시각 라벨을 찾는다. */
export function labelAt(record: ReplayRecord, time: number | null): string {
  if (time === null) return "—";
  return record.result.reveal_bars.find((bar) => bar.time === time)?.label ?? "—";
}

/** 매도·패스 뒤의 흐름을 보고 "더 들고 있을까 / 일찍 팔았을까"를 정리한다. */
export function lessonOf(record: ReplayRecord): ReplayLesson | null {
  const bars = record.result.reveal_bars;
  const base = record.result.exit_price;
  if (bars.length === 0 || !(base > 0)) return null;
  const exitIndex = Math.max(0, Math.min(bars.length - 1, record.exitIndex));
  if (exitIndex >= bars.length - 1) return null;
  const future = bars.slice(exitIndex + 1);

  let best = future[0];
  let worst = future[0];
  for (const bar of future) {
    if (bar.close > best.close) best = bar;
    if (bar.close < worst.close) worst = bar;
  }
  const bestPct = ((best.close - base) / base) * 100;
  const worstPct = ((worst.close - base) / base) * 100;
  const isPass = record.result.action === "PASS" || record.result.action === "AUTO_PASS";
  const threshold = 3;

  if (bestPct >= threshold) {
    return {
      title: isPass ? "기다렸다면 더 큰 수익이었어요" : "조금 더 들고 있을 걸었어요",
      detail: `결정 뒤 ${best.label}에 최고 ${signedPct(bestPct)}까지 올랐어요.`,
      tone: "miss",
      bestPct,
      worstPct,
      bestLabel: best.label,
      worstLabel: worst.label,
    };
  }
  if (worstPct <= -threshold) {
    return {
      title: isPass ? "안 산 선택이 잘 맞았어요" : "일찍 판 선택이 잘 맞았어요",
      detail: `결정 뒤 ${worst.label}에 최저 ${signedPct(worstPct)}까지 떨어졌어요.`,
      tone: "good",
      bestPct,
      worstPct,
      bestLabel: best.label,
      worstLabel: worst.label,
    };
  }
  return {
    title: isPass ? "관망 뒤 큰 흔들림은 없었어요" : "매도 뒤 큰 흔들림은 없었어요",
    detail: `최고 ${signedPct(bestPct)}, 최저 ${signedPct(worstPct)} 범위에서 움직였어요.`,
    tone: "neutral",
    bestPct,
    worstPct,
    bestLabel: best.label,
    worstLabel: worst.label,
  };
}
