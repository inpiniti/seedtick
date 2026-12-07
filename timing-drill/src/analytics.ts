import type { DecisionAction, RoundSummary } from "./types";

export interface EquityPoint {
  day: number;
  capital: number;
  returnPct: number;
}

export interface DispositionInsight {
  winTrades: number;
  lossTrades: number;
  avgWinHold: number;
  avgLossHold: number;
  ratio: number | null;
  message: string;
  tag: string;
}

export interface ChallengeAnalytics {
  equityCurve: EquityPoint[];
  mddPct: number;
  disposition: DispositionInsight;
}

function isTrade(action: DecisionAction): boolean {
  return action === "SELL" || action === "AUTO_SELL";
}

function averageHold(rows: RoundSummary[]): number {
  if (rows.length === 0) return 0;
  return rows.reduce((sum, row) => sum + row.holdingBars, 0) / rows.length;
}

function dispositionOf(rows: RoundSummary[]): DispositionInsight {
  const wins = rows.filter((row) => row.pnlPct > 0);
  const losses = rows.filter((row) => row.pnlPct <= 0);
  const avgWinHold = averageHold(wins);
  const avgLossHold = averageHold(losses);
  const ratio = losses.length > 0 ? avgLossHold / Math.max(avgWinHold, 0.5) : null;
  const winDays = Math.round(avgWinHold);
  const lossDays = Math.round(avgLossHold);

  let message: string;
  let tag: string;
  if (rows.length === 0) {
    message = "매수 없이 관망으로 완주했어요.";
    tag = "#신중한_관망가";
  } else if (wins.length === 0) {
    message = `익절 거래가 없었어요. 손절은 평균 ${lossDays}일 버텼어요.`;
    tag = "#버티기_수행자";
  } else if (losses.length === 0) {
    message = "손절 없이 모든 거래를 수익으로 마쳤어요.";
    tag = "#무패_스나이퍼";
  } else if (ratio !== null && ratio >= 1.5) {
    message = "수익은 빨리 챙기고, 손실은 오래 버티는 편이에요.";
    tag = "#손실_존버주의";
  } else if (ratio !== null && ratio <= 0.7) {
    message = "손실은 짧게 끊고, 수익은 길게 가져가는 편이에요.";
    tag = "#칼손절_추세추종";
  } else {
    message = "익절과 손절의 보유 호흡이 균형 잡혀 있어요.";
    tag = "#밸런스_트레이더";
  }

  return { winTrades: wins.length, lossTrades: losses.length, avgWinHold, avgLossHold, ratio, message, tag };
}

/** 라운드 기록에서 자산 곡선·최대 낙폭·처분 효과를 한 번에 계산한다. */
export function buildAnalytics(history: RoundSummary[], initialCapital: number): ChallengeAnalytics {
  const sorted = [...history].sort((a, b) => a.cumulativeDaysAfter - b.cumulativeDaysAfter);
  const equityCurve: EquityPoint[] = [
    { day: 0, capital: initialCapital, returnPct: 0 },
    ...sorted.map((row) => ({
      day: row.cumulativeDaysAfter,
      capital: row.capitalAfter,
      returnPct:
        initialCapital > 0 ? ((row.capitalAfter - initialCapital) / initialCapital) * 100 : 0,
    })),
  ];

  let peak = equityCurve[0].capital;
  let mddPct = 0;
  for (const point of equityCurve) {
    if (point.capital > peak) peak = point.capital;
    if (peak > 0) mddPct = Math.max(mddPct, ((peak - point.capital) / peak) * 100);
  }

  return {
    equityCurve,
    mddPct,
    disposition: dispositionOf(sorted.filter((row) => isTrade(row.action))),
  };
}
