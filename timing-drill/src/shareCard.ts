import type { DispositionInsight, EquityPoint } from "./analytics";
import { decodeSharedResult, encodeShareResult, type SharedResult } from "./sharePayload";
import type { ChallengeYears, Tier, TimingMode } from "./types";

export interface ShareCardData {
  years: ChallengeYears;
  mode: TimingMode;
  nickname: string;
  tier: Tier;
  isWin: boolean;
  totalReturnPct: number;
  benchmarkReturnPct: number;
  alphaPct: number;
  finalCapitalKrw: number;
  cumulativeDays: number;
  roundsPlayed: number | null;
  equityCurve: EquityPoint[];
  mddPct: number;
  tradesCount: number;
  winRatePct: number;
  rank: number | null;
  totalPlayers: number | null;
  percentile: number | null;
  disposition: DispositionInsight;
  siteUrl: string;
}

/** 카드 하단·공유 링크에 쓰는 서비스 주소. 로컬에서는 접속 주소 대신 배포 주소를 쓴다. */
export const SHARE_SITE_URL = "https://timing-drill.vercel.app";

export const MODE_LABELS: Record<TimingMode, string> = {
  "1s": "1초",
  "3s": "3초",
  "5s": "5초",
  manual: "수동",
};

function roundTo(value: number, digits: number): number {
  if (!Number.isFinite(value)) return 0;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

/** 플레이 결과를 200자 이하의 v2 토큰으로 직렬화한다. */
export function encodeSharePayload(data: ShareCardData): string {
  return encodeShareResult({
    years: data.years,
    mode: data.mode,
    nickname: data.nickname,
    tier: data.tier,
    isWin: data.isWin,
    totalReturnPct: roundTo(data.totalReturnPct, 2),
    benchmarkReturnPct: roundTo(data.benchmarkReturnPct, 2),
    finalCapitalKrw: Math.max(0, Math.round(data.finalCapitalKrw)),
    cumulativeDays: Math.max(0, Math.round(data.cumulativeDays)),
    roundsPlayed: data.roundsPlayed,
    tradesCount: Math.max(0, Math.round(data.tradesCount)),
    winRatePct: Math.max(0, Math.min(100, Math.round(data.winRatePct))),
    avgWinHold: Math.max(0, Math.round(data.disposition.avgWinHold)),
    avgLossHold: Math.max(0, Math.round(data.disposition.avgLossHold)),
    rank: data.rank,
    totalPlayers: data.totalPlayers,
  });
}

/** 공유 토큰 검증·복원. v1 토큰도 함께 지원한다. */
export function decodeSharePayload(token: string): SharedResult | null {
  return decodeSharedResult(token);
}

/** 공유 결과 페이지(`/r`) 링크를 만든다. */
export function buildShareUrl(data: ShareCardData): string {
  return `${SHARE_SITE_URL}/r?d=${encodeSharePayload(data)}`;
}
